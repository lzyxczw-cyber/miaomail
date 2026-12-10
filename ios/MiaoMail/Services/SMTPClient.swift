import Foundation

enum SMTPError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self {
        case .message(let text): return text
        }
    }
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
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.write(data, timeout: 20) { error in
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
            let chunk: Data = try await withCheckedThrowingContinuation { continuation in
                task.readData(ofMinLength: 1, maxLength: 8192, timeout: 25) { data, atEOF, error in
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
            throw SMTPError.message("SMTP 服务错误：\(lastLine)")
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
        subject: String,
        body: String,
        inReplyTo: String? = nil
    ) async throws -> String {
        let recipients = parseEmailAddresses(to)
        let ccList = parseEmailAddresses(cc)
        let allRecipients = recipients + ccList
        guard !allRecipients.isEmpty else {
            throw SMTPError.message("请填写至少一个有效收件人邮箱地址")
        }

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

        try await stream.write("MAIL FROM:<\(account.email)>\r\n")
        _ = try await stream.readResponse(expectedPrefix: "250")

        for addr in allRecipients {
            try await stream.write("RCPT TO:<\(addr)>\r\n")
            _ = try await stream.readResponse(expectedPrefix: "250")
        }

        try await stream.write("DATA\r\n")
        _ = try await stream.readResponse(expectedPrefix: "354")

        let messageId = "<\(UUID().uuidString)@miaomail.ios>"
        let mimePayload = buildMimeMessage(
            fromName: account.displayName,
            fromEmail: account.email,
            to: to,
            cc: cc,
            subject: subject,
            body: body,
            messageId: messageId,
            inReplyTo: inReplyTo
        )
        try await stream.write(mimePayload + "\r\n.\r\n")
        _ = try await stream.readResponse(expectedPrefix: "250")

        try? await stream.write("QUIT\r\n")
        return messageId
    }

    private static func parseEmailAddresses(_ raw: String) -> [String] {
        raw.split(separator: ",")
            .map { segment in
                let trimmed = segment.trimmingCharacters(in: .whitespacesAndNewlines)
                if let start = trimmed.lastIndex(of: "<"), let end = trimmed.lastIndex(of: ">"), start < end {
                    return String(trimmed[trimmed.index(after: start)..<end]).trimmingCharacters(in: .whitespaces)
                }
                return trimmed
            }
            .filter { $0.contains("@") }
    }

    private static func encodeHeaderUTF8(_ value: String) -> String {
        let base64 = Data(value.utf8).base64EncodedString()
        return "=?UTF-8?B?\(base64)?="
    }

    private static func buildMimeMessage(
        fromName: String,
        fromEmail: String,
        to: String,
        cc: String,
        subject: String,
        body: String,
        messageId: String,
        inReplyTo: String?
    ) -> String {
        let dateFormatter = DateFormatter()
        dateFormatter.locale = Locale(identifier: "en_US_POSIX")
        dateFormatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss Z"

        var headers: [String] = [
            "From: \(encodeHeaderUTF8(fromName)) <\(fromEmail)>",
            "To: \(to)",
            "Subject: \(encodeHeaderUTF8(subject.isEmpty ? "(无主题)" : subject))",
            "Date: \(dateFormatter.string(from: Date()))",
            "Message-ID: \(messageId)",
            "MIME-Version: 1.0",
            "Content-Type: text/plain; charset=UTF-8",
            "Content-Transfer-Encoding: base64"
        ]
        if !cc.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            headers.insert("Cc: \(cc)", at: 2)
        }
        if let replyTo = inReplyTo, !replyTo.isEmpty {
            headers.append("In-Reply-To: <\(replyTo)>")
            headers.append("References: <\(replyTo)>")
        }

        // Split base64 at 76 chars for strict RFC compliance and dot-stuffing safety
        let b64 = Data(body.utf8).base64EncodedString(options: [.lineLength76Characters, .endLineWithCarriageReturn])
        return headers.joined(separator: "\r\n") + "\r\n\r\n" + b64
    }
}
