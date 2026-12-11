import Foundation

enum IMAPError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

/// Guarantees that a CheckedContinuation is resumed at most once.
/// URLSessionStreamTask may invoke a read/write completion handler more than once
/// (for example once with data and again with NSURLErrorCancelled after the task is
/// invalidated). Resuming a continuation twice traps with
/// "SWIFT TASK CONTINUATION MISUSE" and crashes the process.
final class SingleResumeGuard: @unchecked Sendable {
    private let lock = NSLock()
    private var resumed = false

    func claim() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if resumed { return false }
        resumed = true
        return true
    }
}

private final class BufferedStreamReader {
    private let task: URLSessionStreamTask
    private var buffer = Data()

    init(task: URLSessionStreamTask) {
        self.task = task
    }

    func readChunk(timeout: TimeInterval = 25) async throws -> Data {
        let guardOnce = SingleResumeGuard()
        return try await withCheckedThrowingContinuation { continuation in
            task.readData(ofMinLength: 1, maxLength: 65536, timeout: timeout) { data, atEOF, error in
                guard guardOnce.claim() else { return }
                if let error = error {
                    continuation.resume(throwing: error)
                    return
                }
                if let data = data, !data.isEmpty {
                    continuation.resume(returning: data)
                    return
                }
                if atEOF {
                    continuation.resume(throwing: IMAPError.message("服务器已关闭连接"))
                    return
                }
                continuation.resume(returning: Data())
            }
        }
    }

    func readLine(timeout: TimeInterval = 25) async throws -> String {
        while true {
            if let newlineRange = buffer.range(of: Data([0x0A])) {
                let lineData = buffer[..<newlineRange.lowerBound]
                buffer.removeSubrange(..<newlineRange.upperBound)
                var text = String(data: lineData, encoding: .utf8)
                    ?? String(data: lineData, encoding: .isoLatin1)
                    ?? ""
                if text.hasSuffix("\r") {
                    text.removeLast()
                }
                return text
            }
            let chunk = try await readChunk(timeout: timeout)
            if chunk.isEmpty {
                throw IMAPError.message("读取服务器响应超时")
            }
            buffer.append(chunk)
        }
    }

    func readExact(bytes count: Int, timeout: TimeInterval = 45) async throws -> Data {
        while buffer.count < count {
            let chunk = try await readChunk(timeout: timeout)
            if chunk.isEmpty {
                throw IMAPError.message("读取邮件正文超时")
            }
            buffer.append(chunk)
        }
        let result = Data(buffer.prefix(count))
        buffer.removeFirst(count)
        return result
    }

    func write(_ text: String, timeout: TimeInterval = 20) async throws {
        guard let data = text.data(using: .utf8) else { return }
        let guardOnce = SingleResumeGuard()
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.write(data, timeout: timeout) { error in
                guard guardOnce.claim() else { return }
                if let error = error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }
}

final class IMAPSessionConnection {
    private let session: URLSession
    private let task: URLSessionStreamTask
    private let stream: BufferedStreamReader
    private var tagCounter = 0
    private(set) var capabilities: Set<String> = []
    private(set) var usedStartTLS = false

    /// - Parameter useTLS: implicit TLS (usually port 993). When false the connection
    ///   is upgraded with STARTTLS before any credentials are sent; servers that do not
    ///   support STARTTLS are rejected instead of falling back to cleartext LOGIN.
    init(host: String, port: Int, useTLS: Bool) async throws {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 120
        self.session = URLSession(configuration: config)
        self.task = session.streamTask(withHostName: host, port: port)
        self.stream = BufferedStreamReader(task: task)
        if useTLS {
            task.startSecureConnection()
        }
        task.resume()

        let greeting = try await stream.readLine(timeout: 20)
        guard greeting.hasPrefix("* OK") || greeting.hasPrefix("* PREAUTH") else {
            throw IMAPError.message("服务器未按 IMAP 协议响应：" + String(greeting.prefix(120)))
        }
        if !useTLS {
            try await upgradeWithStartTLS()
        }
        await loadCapabilities()
    }

    deinit {
        task.cancel()
        session.invalidateAndCancel()
    }

    func close() async {
        _ = try? await sendCommand("LOGOUT", timeout: 8)
        task.closeRead()
        task.closeWrite()
        session.finishTasksAndInvalidate()
    }

    private func nextTag() -> String {
        tagCounter += 1
        return String(format: "A%04d", tagCounter)
    }

    private static func quote(_ raw: String) -> String {
        let escaped = raw
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        return "\"" + escaped + "\""
    }

    struct CommandResponse {
        var taggedLine: String
        var lines: [String]
        var literals: [Data]
    }

    @discardableResult
    func sendCommand(_ command: String, timeout: TimeInterval = 30) async throws -> CommandResponse {
        let tag = nextTag()
        try await stream.write(tag + " " + command + "\r\n", timeout: timeout)

        var lines: [String] = []
        var literals: [Data] = []

        while true {
            var line = try await stream.readLine(timeout: timeout)
            while let literalCount = extractTrailingLiteralCount(from: line) {
                lines.append(line)
                let literalData = try await stream.readExact(bytes: literalCount, timeout: max(timeout, 45))
                literals.append(literalData)
                line = try await stream.readLine(timeout: timeout)
            }
            lines.append(line)

            if line.hasPrefix(tag + " ") {
                let statusPart = line.dropFirst(tag.count + 1)
                if statusPart.uppercased().hasPrefix("OK") {
                    return CommandResponse(taggedLine: line, lines: lines, literals: literals)
                }
                throw IMAPError.message(String(statusPart))
            }
        }
    }

    private func extractTrailingLiteralCount(from line: String) -> Int? {
        guard line.hasSuffix("}"), let openBrace = line.lastIndex(of: "{") else {
            return nil
        }
        let inner = line[line.index(after: openBrace)..<line.index(before: line.endIndex)]
        let digits = inner.hasSuffix("+") ? inner.dropLast() : inner
        return Int(digits)
    }

    /// Upgrades a plaintext connection with STARTTLS. Throws instead of sending credentials in the clear.
    private func upgradeWithStartTLS() async throws {
        let tag = nextTag()
        try await stream.write(tag + " STARTTLS\r\n", timeout: 20)
        let line = try await stream.readLine(timeout: 20)
        let status = line.dropFirst(min(tag.count, line.count)).trimmingCharacters(in: .whitespaces).uppercased()
        guard status.hasPrefix("OK") else {
            throw IMAPError.message("该服务器不支持 STARTTLS 加密，已中止连接以保护账号授权码。请在「高级服务器设置」中开启 IMAP SSL/TLS（通常使用 993 端口）。")
        }
        task.startSecureConnection()
        usedStartTLS = true
        // Force the TLS handshake to complete before anything else is sent.
        _ = try await sendCommand("CAPABILITY", timeout: 20)
    }

    private func loadCapabilities() async {
        if let res = try? await sendCommand("CAPABILITY", timeout: 20) {
            for line in res.lines where line.uppercased().hasPrefix("* CAPABILITY") {
                let items = line.dropFirst("* CAPABILITY".count)
                    .split(separator: " ")
                    .map { String($0).uppercased() }
                capabilities.formUnion(items)
            }
        }
    }

    var supportsMove: Bool { capabilities.contains("MOVE") }

    func login(username: String, password: String) async throws {
        let user = username.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await sendCommand("LOGIN " + Self.quote(user) + " " + Self.quote(password))
        } catch {
            throw IMAPError.message("邮箱认证失败（登录账号：" + user + "），请检查账号和授权码：" + error.localizedDescription)
        }
    }

    func sendIMAPId() async {
        _ = try? await sendCommand(
            "ID (\"name\" \"MiaoMail\" \"version\" \"0.5.2\" \"vendor\" \"MiaoMail\" \"support-email\" \"support@miaomail.app\")"
        )
    }

    func listMailboxes() async throws -> [(appFolder: String, path: String)] {
        let res = try await sendCommand("LIST \"\" \"*\"")
        var map: [String: String] = ["INBOX": "INBOX"]

        for line in res.lines where line.uppercased().hasPrefix("* LIST ") {
            let upper = line.uppercased()
            guard let name = parseMailboxName(fromListLine: line) else { continue }
            let lowerName = name.lowercased()

            if upper.contains("\\SENT") || lowerName == "sent" || lowerName == "sent messages" || name.contains("已发送") {
                if map["Sent"] == nil { map["Sent"] = name }
            } else if upper.contains("\\ARCHIVE") || lowerName == "archive" || lowerName == "all mail" || name.contains("归档") {
                if map["Archive"] == nil { map["Archive"] = name }
            } else if upper.contains("\\JUNK") || upper.contains("\\SPAM") || lowerName == "junk" || lowerName == "spam" || name.contains("垃圾") {
                if map["Junk"] == nil { map["Junk"] = name }
            } else if upper.contains("\\TRASH") || lowerName == "trash" || lowerName == "deleted messages" || name.contains("已删除") || name.contains("废纸篓") {
                if map["Trash"] == nil { map["Trash"] = name }
            }
        }

        let order = ["INBOX", "Sent", "Archive", "Trash", "Junk"]
        return order.compactMap { folder in
            guard let path = map[folder] else { return nil }
            return (folder, path)
        }
    }

    private func parseMailboxName(fromListLine line: String) -> String? {
        guard let closeParen = line.firstIndex(of: ")") else { return nil }
        let rest = line[line.index(after: closeParen)...].trimmingCharacters(in: .whitespaces)
        let components = splitImapQuotedTokens(rest)
        guard let last = components.last, !last.isEmpty else { return nil }
        return last
    }

    private func splitImapQuotedTokens(_ text: String) -> [String] {
        var tokens: [String] = []
        var current = ""
        var inQuotes = false
        var escape = false
        for ch in text {
            if escape {
                current.append(ch)
                escape = false
                continue
            }
            if ch == "\\" && inQuotes {
                escape = true
                continue
            }
            if ch == "\"" {
                inQuotes.toggle()
                continue
            }
            if ch == " " && !inQuotes {
                if !current.isEmpty {
                    tokens.append(current)
                    current = ""
                }
                continue
            }
            current.append(ch)
        }
        if !current.isEmpty {
            tokens.append(current)
        }
        return tokens
    }

    func selectMailbox(_ path: String) async throws -> String? {
        let res = try await sendCommand("SELECT " + Self.quote(path))
        for line in res.lines {
            if let range = line.range(of: "\\[UIDVALIDITY\\s+(\\d+)\\]", options: .regularExpression) {
                let matched = String(line[range])
                let digits = matched.filter { $0.isNumber }
                return digits
            }
        }
        return nil
    }

    func searchUIDs(afterUID highestUID: Int) async throws -> [Int] {
        let query = highestUID > 0 ? "UID SEARCH UID \(highestUID + 1):*" : "UID SEARCH ALL"
        let res = try await sendCommand(query)
        var uids: [Int] = []
        for line in res.lines where line.uppercased().hasPrefix("* SEARCH") {
            let parts = line.dropFirst("* SEARCH".count).split(separator: " ")
            for p in parts {
                if let uid = Int(p), uid > highestUID {
                    uids.append(uid)
                }
            }
        }
        return uids.sorted()
    }

    func fetchMessages(
        uids: [Int],
        accountId: String,
        appFolder: String,
        uidValidity: String?
    ) async throws -> [EmailMessage] {
        guard !uids.isEmpty else { return [] }
        let uidList = uids.map(String.init).joined(separator: ",")
        // BODY.PEEK[] never sets \Seen (RFC 3501 6.4.5); RFC822/BODY[] would silently
        // mark every fetched message as read on the server.
        let res = try await sendCommand("UID FETCH \(uidList) (UID FLAGS BODY.PEEK[])", timeout: 60)

        var emails: [EmailMessage] = []
        var literalIdx = 0

        for line in res.lines where line.hasPrefix("* ") && line.uppercased().contains("FETCH") {
            let upper = line.uppercased()
            let uid = extractInt(after: "UID ", in: upper) ?? 0
            let flagsPart = extractFlags(from: upper)
            let isRead = flagsPart.contains("\\SEEN")
            let isStarred = flagsPart.contains("\\FLAGGED")
            let isDeleted = flagsPart.contains("\\DELETED") || appFolder == "Trash"
            let spamReason: String? = appFolder == "Junk" ? "服务器垃圾邮件箱" : nil

            let hasLiteral = line.hasSuffix("}") && line.contains("{")
            guard hasLiteral, literalIdx < res.literals.count else { continue }
            let rawData = res.literals[literalIdx]
            literalIdx += 1
            guard uid > 0 else { continue }

            let parsed = MIMEParser.parse(rawData: rawData, fallbackUID: uid, folder: appFolder)
            let email = EmailMessage(
                id: "\(accountId):\(appFolder):\(uid)",
                accountId: accountId,
                folder: appFolder,
                uid: uid,
                uidValidity: uidValidity,
                messageId: parsed.messageId,
                inReplyTo: parsed.inReplyTo,
                fromName: parsed.fromName,
                fromAddress: parsed.fromAddress,
                toAddresses: parsed.toAddresses,
                ccAddresses: parsed.ccAddresses,
                subject: parsed.subject,
                snippet: parsed.snippet,
                textBody: parsed.textBody,
                htmlBody: parsed.htmlBody,
                attachments: parsed.attachments,
                date: parsed.dateISO,
                isRead: isRead,
                isStarred: isStarred,
                isArchived: false,
                isDeleted: isDeleted,
                spamReason: spamReason,
                aiCategory: nil,
                aiPriority: nil,
                aiSummary: nil,
                aiActionItems: [],
                aiNeedsReply: false,
                aiProcessedAt: nil,
                triageUpdatedAt: nil
            )
            emails.append(email)
        }
        return emails
    }

    /// Extracts only the FLAGS (...) segment so that flags are not inferred from message text.
    private func extractFlags(from upperLine: String) -> String {
        guard let range = upperLine.range(of: "FLAGS (") else { return "" }
        let rest = upperLine[range.upperBound...]
        guard let close = rest.firstIndex(of: ")") else { return String(rest) }
        return String(rest[..<close])
    }

    func updateFlags(uid: Int, add: [String] = [], remove: [String] = []) async throws {
        if !add.isEmpty {
            let flags = add.joined(separator: " ")
            try await sendCommand("UID STORE \(uid) +FLAGS.SILENT (\(flags))")
        }
        if !remove.isEmpty {
            let flags = remove.joined(separator: " ")
            try await sendCommand("UID STORE \(uid) -FLAGS.SILENT (\(flags))")
        }
    }

    /// Moves a message to another mailbox, using MOVE when the server supports it.
    func move(uid: Int, to path: String) async throws {
        if supportsMove {
            try await sendCommand("UID MOVE \(uid) " + Self.quote(path), timeout: 45)
            return
        }
        try await sendCommand("UID COPY \(uid) " + Self.quote(path), timeout: 45)
        try await sendCommand("UID STORE \(uid) +FLAGS.SILENT (\\Deleted)")
        _ = try? await sendCommand("EXPUNGE", timeout: 45)
    }

    /// Appends a raw RFC822 message (used to keep a copy in the server's Sent mailbox).
    func append(rawMessage: String, to path: String) async throws {
        let byteCount = rawMessage.utf8.count
        let tag = nextTag()
        try await stream.write(tag + " APPEND " + Self.quote(path) + " (\\Seen) {\(byteCount)}\r\n", timeout: 30)
        let continuationLine = try await stream.readLine(timeout: 30)
        guard continuationLine.hasPrefix("+") else {
            throw IMAPError.message("服务器拒绝保存副本：" + continuationLine)
        }
        try await stream.write(rawMessage.hasSuffix("\r\n") ? rawMessage : rawMessage + "\r\n", timeout: 45)
        while true {
            let line = try await stream.readLine(timeout: 45)
            if line.hasPrefix(tag + " ") {
                let status = line.dropFirst(tag.count + 1).uppercased()
                if status.hasPrefix("OK") { return }
                throw IMAPError.message("保存已发送副本失败：" + line)
            }
        }
    }

    private func extractInt(after token: String, in source: String) -> Int? {
        guard let range = source.range(of: token) else { return nil }
        let suffix = source[range.upperBound...]
        let digits = suffix.prefix { $0.isNumber }
        return Int(digits)
    }
}

enum IMAPClient {
    static func testConnection(account: AccountInput) async throws {
        let conn = try await IMAPSessionConnection(
            host: account.imapHost,
            port: account.imapPort,
            useTLS: account.imapSecure
        )
        defer { Task { await conn.close() } }
        try await conn.login(
            username: account.username.isEmpty ? account.email : account.username,
            password: account.password
        )
        await conn.sendIMAPId()
        _ = try await conn.selectMailbox("INBOX")
    }

    struct SyncOutcome {
        var newEmails: [EmailMessage]
        var failedFolders: [String]
        var resetFolders: [String]
        var detectedFolders: [String: String]
        var lastError: String?
    }

    /// Fetches new mail only. The caller merges the result into its own copy of the
    /// mailbox so that changes made while the network request was in flight are kept.
    static func syncAccount(
        account: Account,
        password: String,
        existingEmails: [EmailMessage],
        maxFetchPerFolder: Int = 30
    ) async throws -> SyncOutcome {
        let conn = try await IMAPSessionConnection(
            host: account.imapHost,
            port: account.imapPort,
            useTLS: account.imapSecure
        )
        defer { Task { await conn.close() } }

        try await conn.login(
            username: account.username.isEmpty ? account.email : account.username,
            password: password
        )
        await conn.sendIMAPId()

        let targets = try await conn.listMailboxes()
        var newlyFetched: [EmailMessage] = []
        var failedFolders: [String] = []
        var resetFolders: [String] = []
        var detected: [String: String] = [:]
        var firstError: String?

        for (appFolder, path) in targets {
            detected[appFolder] = path
            do {
                let uidValidity = try await conn.selectMailbox(path)
                let localFolderEmails = existingEmails.filter { $0.accountId == account.id && $0.folder == appFolder }

                // A changed UIDVALIDITY means every stored UID is meaningless; drop the
                // local copies for this folder and re-fetch from scratch.
                if let stored = localFolderEmails.compactMap({ $0.uidValidity }).first,
                   let current = uidValidity,
                   !stored.isEmpty,
                   stored != current {
                    resetFolders.append(appFolder)
                    let fetched = try await conn.fetchRecent(
                        account: account,
                        folder: appFolder,
                        uidValidity: uidValidity,
                        maxCount: maxFetchPerFolder
                    )
                    newlyFetched.append(contentsOf: fetched)
                    continue
                }

                let existingHighest = localFolderEmails.map(\.uid).max() ?? 0
                let allNewUIDs = try await conn.searchUIDs(afterUID: existingHighest)
                let sliceUIDs = existingHighest == 0 && allNewUIDs.count > maxFetchPerFolder
                    ? Array(allNewUIDs.suffix(maxFetchPerFolder))
                    : allNewUIDs

                if !sliceUIDs.isEmpty {
                    let fetched = try await conn.fetchMessages(
                        uids: sliceUIDs,
                        accountId: account.id,
                        appFolder: appFolder,
                        uidValidity: uidValidity
                    )
                    newlyFetched.append(contentsOf: fetched)
                }
            } catch {
                failedFolders.append(appFolder)
                if firstError == nil {
                    firstError = error.localizedDescription
                }
            }
        }

        let summaryError = failedFolders.isEmpty
            ? nil
            : "\(failedFolders.joined(separator: "、"))同步失败：\(firstError ?? "未知错误")"

        return SyncOutcome(
            newEmails: newlyFetched,
            failedFolders: failedFolders,
            resetFolders: resetFolders,
            detectedFolders: detected,
            lastError: summaryError
        )
    }

    /// Pure merge helper (kept separate so it can be exercised without a network).
    static func mergeEmails(
        current: [EmailMessage],
        newEmails: [EmailMessage],
        resetFolders: [String],
        accountId: String
    ) -> [EmailMessage] {
        var next = current
        if !resetFolders.isEmpty {
            let reset = Set(resetFolders)
            next.removeAll { $0.accountId == accountId && reset.contains($0.folder) }
        }
        var knownIds = Set(next.map(\.id))
        for mail in newEmails where !knownIds.contains(mail.id) {
            next.append(mail)
            knownIds.insert(mail.id)
        }
        return next
    }

    static func pushFlags(account: Account, password: String, email: EmailMessage) async throws {
        guard email.uid > 0, !account.isDemo else { return }
        let conn = try await IMAPSessionConnection(
            host: account.imapHost,
            port: account.imapPort,
            useTLS: account.imapSecure
        )
        defer { Task { await conn.close() } }

        try await conn.login(
            username: account.username.isEmpty ? account.email : account.username,
            password: password
        )
        await conn.sendIMAPId()
        let sourcePath: String
        if email.folder == "INBOX" {
            sourcePath = "INBOX"
        } else {
            let boxes = try await conn.listMailboxes()
            sourcePath = boxes.first(where: { $0.appFolder == email.folder })?.path ?? email.folder
        }
        _ = try await conn.selectMailbox(sourcePath)

        var add: [String] = []
        var remove: [String] = []
        if email.isRead { add.append("\\Seen") } else { remove.append("\\Seen") }
        if email.isStarred { add.append("\\Flagged") } else { remove.append("\\Flagged") }
        try await conn.updateFlags(uid: email.uid, add: add, remove: remove)
    }

    /// Moves a message to Trash/Archive on the server. Returns false when the server
    /// has no usable destination folder (the caller then keeps the change local only).
    static func moveMessage(account: Account, password: String, email: EmailMessage, toAppFolder target: String) async throws -> Bool {
        guard email.uid > 0, !account.isDemo else { return false }
        let conn = try await IMAPSessionConnection(
            host: account.imapHost,
            port: account.imapPort,
            useTLS: account.imapSecure
        )
        defer { Task { await conn.close() } }

        try await conn.login(
            username: account.username.isEmpty ? account.email : account.username,
            password: password
        )
        await conn.sendIMAPId()
        let boxes = try await conn.listMailboxes()
        guard let destination = boxes.first(where: { $0.appFolder == target })?.path else {
            return false
        }
        let sourcePath = boxes.first(where: { $0.appFolder == email.folder })?.path ?? email.folder
        _ = try await conn.selectMailbox(sourcePath)
        try await conn.move(uid: email.uid, to: destination)
        return true
    }

    /// Uploads a copy of a sent message to the server's Sent mailbox.
    static func appendToSent(account: Account, password: String, rawMessage: String) async throws {
        guard !account.isDemo else { return }
        let conn = try await IMAPSessionConnection(
            host: account.imapHost,
            port: account.imapPort,
            useTLS: account.imapSecure
        )
        defer { Task { await conn.close() } }

        try await conn.login(
            username: account.username.isEmpty ? account.email : account.username,
            password: password
        )
        await conn.sendIMAPId()
        let boxes = try await conn.listMailboxes()
        guard let sent = boxes.first(where: { $0.appFolder == "Sent" })?.path else { return }
        try await conn.append(rawMessage: rawMessage, to: sent)
    }
}

private extension IMAPSessionConnection {
    /// Full re-fetch used after a UIDVALIDITY change.
    func fetchRecent(account: Account, folder: String, uidValidity: String?, maxCount: Int) async throws -> [EmailMessage] {
        let all = try await searchUIDs(afterUID: 0)
        guard !all.isEmpty else { return [] }
        let slice = all.count > maxCount ? Array(all.suffix(maxCount)) : all
        return try await fetchMessages(
            uids: slice,
            accountId: account.id,
            appFolder: folder,
            uidValidity: uidValidity
        )
    }
}
