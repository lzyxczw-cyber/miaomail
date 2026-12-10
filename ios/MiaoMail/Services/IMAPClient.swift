import Foundation

enum IMAPError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

private final class BufferedStreamReader {
    private let task: URLSessionStreamTask
    private var buffer = Data()

    init(task: URLSessionStreamTask) {
        self.task = task
    }

    func readChunk(timeout: TimeInterval = 25) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            task.readData(ofMinLength: 1, maxLength: 65536, timeout: timeout) { data, atEOF, error in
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
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.write(data, timeout: timeout) { error in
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

    init(host: String, port: Int, useTLS: Bool) async throws {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 120
        self.session = URLSession(configuration: config)
        self.task = session.streamTask(withHostName: host, port: port)
        self.stream = BufferedStreamReader(task: task)
        if useTLS {
            task.startSecureConnection()
        }
        task.resume()
        _ = try await stream.readLine(timeout: 20)
    }

    deinit {
        task.cancel()
        session.invalidateAndCancel()
    }

    func close() async {
        _ = try? await sendCommand("LOGOUT")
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
        return "\"\(escaped)\""
    }

    struct CommandResponse {
        var taggedLine: String
        var lines: [String]
        var literals: [Data]
    }

    @discardableResult
    func sendCommand(_ command: String, timeout: TimeInterval = 30) async throws -> CommandResponse {
        let tag = nextTag()
        try await stream.write("\(tag) \(command)\r\n", timeout: timeout)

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

            if line.hasPrefix("\(tag) ") {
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

    func login(username: String, password: String) async throws {
        let user = username.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            try await sendCommand("LOGIN \(Self.quote(user)) \(Self.quote(password))")
        } catch {
            throw IMAPError.message("邮箱认证失败（登录账号：\(user)），请检查账号和授权码：\(error.localizedDescription)")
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
            } else if upper.contains("\\JUNK") || upper.contains("\\SPAM") || lowerName == "junk" || lowerName == "spam" || name.contains("垃圾") {
                if map["Junk"] == nil { map["Junk"] = name }
            } else if upper.contains("\\TRASH") || lowerName == "trash" || lowerName == "deleted messages" || name.contains("已删除") || name.contains("废纸篓") {
                if map["Trash"] == nil { map["Trash"] = name }
            }
        }

        let order = ["INBOX", "Sent", "Trash", "Junk"]
        return order.compactMap { folder in
            guard let path = map[folder] else { return nil }
            return (folder, path)
        }
    }

    private func parseMailboxName(fromListLine line: String) -> String? {
        guard let closeParen = line.firstIndex(of: ")") else { return nil }
        let rest = line[line.index(after: closeParen)...].trimmingCharacters(in: .whitespaces)
        // rest is "<delim>" <mailbox>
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
        let res = try await sendCommand("SELECT \(Self.quote(path))")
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
        let res = try await sendCommand("UID FETCH \(uidList) (UID FLAGS RFC822)", timeout: 60)

        var emails: [EmailMessage] = []
        var literalIdx = 0

        for line in res.lines where line.hasPrefix("* ") && line.uppercased().contains("FETCH") {
            let upper = line.uppercased()
            let uid = extractInt(after: "UID ", in: upper) ?? 0
            let isRead = upper.contains("\\SEEN")
            let isStarred = upper.contains("\\FLAGGED")
            let isDeleted = upper.contains("\\DELETED") || appFolder == "Trash"
            let spamReason: String? = appFolder == "Junk" ? "服务器垃圾邮件箱" : nil

            let hasLiteral = line.hasSuffix("}") && line.contains("{")
            guard hasLiteral, literalIdx < res.literals.count else { continue }
            let rawData = res.literals[literalIdx]
            literalIdx += 1
            guard uid > 0 else { continue }

            let parsed = MIMEParser.parse(rawData: rawData, fallbackUID: uid)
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
        var emails: [EmailMessage]
        var newEmails: [EmailMessage]
        var failedFolders: [String]
        var lastError: String?
    }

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
        var merged = existingEmails
        var newlyFetched: [EmailMessage] = []
        var failedFolders: [String] = []
        var firstError: String?

        for (appFolder, path) in targets {
            do {
                let uidValidity = try await conn.selectMailbox(path)
                let existingHighest = merged
                    .filter { $0.accountId == account.id && $0.folder == appFolder }
                    .map(\.uid)
                    .max() ?? 0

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
                    let existingIDs = Set(merged.map(\.id))
                    for item in fetched where !existingIDs.contains(item.id) {
                        merged.append(item)
                        newlyFetched.append(item)
                    }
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
            emails: merged,
            newEmails: newlyFetched,
            failedFolders: failedFolders,
            lastError: summaryError
        )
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
        _ = try await conn.selectMailbox(email.folder)

        var add: [String] = []
        var remove: [String] = []
        if email.isRead { add.append("\\Seen") } else { remove.append("\\Seen") }
        if email.isStarred { add.append("\\Flagged") } else { remove.append("\\Flagged") }
        try await conn.updateFlags(uid: email.uid, add: add, remove: remove)
    }
}
