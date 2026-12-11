import Foundation

enum SMTPError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
}

struct SentMessage {
    var messageId: String
    var rawMessage: String
}

private final class SMTPStream {
    private let session: URLSession
    private let task: URLSessionStreamTask
    private var buffer = Data()

    init(host: String, port: Int, implicitTLS: Bool) {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 25
        config.timeoutIntervalForResource = 60
        self.session = URLSession(configuration: config)
        self.task = session.streamTask(withHostName: host, port: port)
        if implicitTLS {
            task.startSecureConnection()
        }
        task.resume()
    }

    func upgradeToTLS() {
        task.startSecureConnection()
    }

    func close() {
        task.closeRead()
        task.closeWrite()
        session.finishTasksAndInvalidate()
    }

    func write(_ text: String) async throws {
        guard let data = text.data(using: .utf8) else { return }
        let guardOnce = SingleResumeGuard()
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.write(data, timeout: 20) { error in
                guard guardOnce.claim() else { return }
                if let error = error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }

    private func readLine() async throws -> String {
        while true {
            if let newlineRange = buffer.range(of: Data([0x0A])) {
                let lineData = buffer[..<newlineRange.lowerBound]
                buffer.removeSubrange(..<newlineRange.upperBound)
                var text = String(data: lineData, encoding: .utf8)
                    ?? String(data: lineData, encoding: .isoLatin1)
                    ?? ""
                if text.hasSuffix("\r") { text.removeLast() }
                return text
            }
            let guardOnce = SingleResumeGuard()
            let chunk: Data = try await withCheckedThrowingContinuation { continuation in
                task.readData(ofMinLength: 1, maxLength: 8192, timeout: 25) { data, atEOF, error in
                    guard guardOnce.claim() else { return }
                    if let error = error {
                        continuation.resume(throwing: error)
                    } else if let data = data, !data.isEmpty {
                        continuation.resume(returning: data)
                    } else if atEOF {
                        continuation.resume(throwing: SMTPError.message("SMTP 连接被服务器关闭"))
                    } else {
                        continuation.resume(throwing: SMTPError.message("SMTP 读取超时"))
                    }
                }
            }
            buffer.append(chunk)
        }
    }

    func readResponse(expectedPrefix: String) async throws -> String {
        var lastLine = ""
        while true {
            let line = try await readLine()
            lastLine = line
            if line.count >= 4 {
                let idx = line.index(line.startIndex, offsetBy: 3)
                if line[idx] == "-" {
                    continue
                }
            }
            break
        }
        guard lastLine.hasPrefix(expectedPrefix) else {
            throw SMTPError.message("SMTP 服务错误：" + lastLine)
        }
        return lastLine
    }
}

enum SMTPClient {
    static func sendEmail(
        account: Account,
        password: String,
        to: String,
        cc: String = "",
        bcc: String = "",
        subject: String,
        body: String,
        htmlBody: String? = nil,
        attachments: [ComposeAttachment] = [],
        inReplyTo: String? = nil
    ) async throws -> SentMessage {
        let recipients = parseEmailAddresses(to)
        let ccList = parseEmailAddresses(cc)
        let bccList = parseEmailAddresses(bcc)
        let allRecipients = recipients + ccList + bccList
        guard !allRecipients.isEmpty else {
            throw SMTPError.message("请填写至少一个有效收件人邮箱地址")
        }

        let messageId = "<" + UUID().uuidString + "@miaomail.ios>"
        let mimePayload = try buildMimeMessage(
            fromName: account.displayName,
            fromEmail: account.email,
            to: to,
            cc: cc,
            subject: subject,
            body: body,
            htmlBody: htmlBody,
            attachments: attachments,
            messageId: messageId,
            inReplyTo: inReplyTo
        )

        let stream = SMTPStream(
            host: account.smtpHost,
            port: account.smtpPort,
            implicitTLS: account.smtpSecure
        )
        defer { stream.close() }

        _ = try await stream.readResponse(expectedPrefix: "220")
        try await stream.write("EHLO miaomail.local\r\n")
        _ = try await stream.readResponse(expectedPrefix: "250")

        if !account.smtpSecure {
            try await stream.write("STARTTLS\r\n")
            _ = try await stream.readResponse(expectedPrefix: "220")
            stream.upgradeToTLS()
            try await stream.write("EHLO miaomail.local\r\n")
            _ = try await stream.readResponse(expectedPrefix: "250")
        }

        let user = account.username.isEmpty ? account.email : account.username
        try await stream.write("AUTH LOGIN\r\n")
        _ = try await stream.readResponse(expectedPrefix: "334")
        try await stream.write(Data(user.utf8).base64EncodedString() + "\r\n")
        _ = try await stream.readResponse(expectedPrefix: "334")
        try await stream.write(Data(password.utf8).base64EncodedString() + "\r\n")
        _ = try await stream.readResponse(expectedPrefix: "235")

        try await stream.write("MAIL FROM:<" + account.email + ">\r\n")
        _ = try await stream.readResponse(expectedPrefix: "250")

        for addr in allRecipients {
            try await stream.write("RCPT TO:<" + addr + ">\r\n")
            _ = try await stream.readResponse(expectedPrefix: "250")
        }

        try await stream.write("DATA\r\n")
        _ = try await stream.readResponse(expectedPrefix: "354")

        try await stream.write(dotStuffed(mimePayload) + "\r\n.\r\n")
        _ = try await stream.readResponse(expectedPrefix: "250")

        try? await stream.write("QUIT\r\n")
        return SentMessage(messageId: messageId, rawMessage: mimePayload)
    }

    static func parseEmailAddresses(_ raw: String) -> [String] {
        raw.split(separator: ",")
            .map { segment in
                let trimmed = segment.trimmingCharacters(in: .whitespacesAndNewlines)
                if let start = trimmed.lastIndex(of: "<"), let end = trimmed.lastIndex(of: ">"), start < end {
                    return String(trimmed[trimmed.index(after: start)..<end]).trimmingCharacters(in: .whitespaces)
                }
                return trimmed
            }
            .filter { $0.contains("@") && !$0.contains("\n") && !$0.contains("\r") }
    }

    /// RFC 2047 encoded word for non-ASCII header values.
    private static func encodeHeaderUTF8(_ value: String) -> String {
        guard value.unicodeScalars.contains(where: { $0.value > 127 }) else { return value }
        let base64 = Data(value.utf8).base64EncodedString()
        return "=?UTF-8?B?" + base64 + "?="
    }

    /// Strips CR/LF so that user input cannot inject extra headers.
    private static func singleLine(_ value: String) -> String {
        value.replacingOccurrences(of: "\r", with: " ")
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespaces)
    }

    /// Encodes display names in an address list, e.g. 张三 <a@b.com> -> =?UTF-8?B?...?= <a@b.com>
    private static func encodeAddressList(_ raw: String) -> String {
        let parts = singleLine(raw).split(separator: ",")
        let encoded = parts.map { part -> String in
            let item = part.trimmingCharacters(in: .whitespaces)
            guard let open = item.lastIndex(of: "<"), let close = item.lastIndex(of: ">"), open < close else {
                return item
            }
            let name = item[..<open].trimmingCharacters(in: CharacterSet(charactersIn: " \"'"))
            let addr = item[item.index(after: open)..<close].trimmingCharacters(in: .whitespaces)
            guard !name.isEmpty else { return "<" + addr + ">" }
            return encodeHeaderUTF8(name) + " <" + addr + ">"
        }
        return encoded.joined(separator: ", ")
    }

    /// SMTP terminates the DATA payload with a line containing a single dot,
    /// so any line starting with a dot must be doubled (RFC 5321 4.5.2).
    static func dotStuffed(_ message: String) -> String {
        let lines = message.components(separatedBy: "\r\n")
        return lines.map { $0.hasPrefix(".") ? "." + $0 : $0 }.joined(separator: "\r\n")
    }

    private static func buildMimeMessage(
        fromName: String,
        fromEmail: String,
        to: String,
        cc: String,
        subject: String,
        body: String,
        htmlBody: String?,
        attachments: [ComposeAttachment],
        messageId: String,
        inReplyTo: String?
    ) throws -> String {
        let dateFormatter = DateFormatter()
        dateFormatter.locale = Locale(identifier: "en_US_POSIX")
        dateFormatter.timeZone = TimeZone.current
        dateFormatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss Z"

        var headers: [String] = [
            "From: " + encodeHeaderUTF8(singleLine(fromName)) + " <" + fromEmail + ">",
            "To: " + encodeAddressList(to),
            "Subject: " + encodeHeaderUTF8(subject.isEmpty ? "(无主题)" : singleLine(subject)),
            "Date: " + dateFormatter.string(from: Date()),
            "Message-ID: " + messageId,
            "MIME-Version: 1.0"
        ]
        if !cc.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            headers.insert("Cc: " + encodeAddressList(cc), at: 2)
        }
        if let replyTo = inReplyTo, !replyTo.isEmpty {
            let clean = singleLine(replyTo)
            headers.append("In-Reply-To: <" + clean + ">")
            headers.append("References: <" + clean + ">")
        }

        let cleanedHtml = (htmlBody ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let hasHtml = !cleanedHtml.isEmpty

        let bodyEntityHeadersAndContent: (contentTypeHeader: String, payload: String)
        if hasHtml {
            let altBoundary = "----=_MiaoAlt_" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
            let plainB64 = Data(body.utf8).base64EncodedString(options: [.lineLength76Characters])
            let htmlB64 = Data(cleanedHtml.utf8).base64EncodedString(options: [.lineLength76Characters])
            let altPart = [
                "--" + altBoundary,
                "Content-Type: text/plain; charset=UTF-8",
                "Content-Transfer-Encoding: base64",
                "",
                plainB64,
                "--" + altBoundary,
                "Content-Type: text/html; charset=UTF-8",
                "Content-Transfer-Encoding: base64",
                "",
                htmlB64,
                "--" + altBoundary + "--"
            ].joined(separator: "\r\n")
            bodyEntityHeadersAndContent = (
                "Content-Type: multipart/alternative; boundary=\"" + altBoundary + "\"",
                altPart + "\r\n"
            )
        } else {
            let plainB64 = Data(body.utf8).base64EncodedString(options: [.lineLength76Characters])
            bodyEntityHeadersAndContent = (
                "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64",
                plainB64 + "\r\n"
            )
        }

        if attachments.isEmpty {
            headers.append(bodyEntityHeadersAndContent.contentTypeHeader)
            return headers.joined(separator: "\r\n") + "\r\n\r\n" + bodyEntityHeadersAndContent.payload
        }

        let mixedBoundary = "----=_MiaoMixed_" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        headers.append("Content-Type: multipart/mixed; boundary=\"" + mixedBoundary + "\"")

        var mixedParts: [String] = []
        mixedParts.append(
            "--" + mixedBoundary + "\r\n" +
            bodyEntityHeadersAndContent.contentTypeHeader + "\r\n\r\n" +
            bodyEntityHeadersAndContent.payload
        )

        for att in attachments {
            guard let data = try? Data(contentsOf: URL(fileURLWithPath: att.localPath)) else {
                throw SMTPError.message("无法读取附件：\(att.filename)")
            }
            let encodedName = encodeHeaderUTF8(singleLine(att.filename))
            let b64 = data.base64EncodedString(options: [.lineLength76Characters])
            let part = [
                "--" + mixedBoundary,
                "Content-Type: \(att.mimeType); name=\"\(encodedName)\"",
                "Content-Disposition: attachment; filename=\"\(encodedName)\"",
                "Content-Transfer-Encoding: base64",
                "",
                b64,
                ""
            ].joined(separator: "\r\n")
            mixedParts.append(part)
        }

        mixedParts.append("--" + mixedBoundary + "--\r\n")
        return headers.joined(separator: "\r\n") + "\r\n\r\n" + mixedParts.joined(separator: "\r\n")
    }
}
