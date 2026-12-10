import Foundation

enum MIMEParser {
    struct ParsedEmail {
        var messageId: String
        var inReplyTo: String?
        var fromName: String
        var fromAddress: String
        var toAddresses: String
        var ccAddresses: String
        var subject: String
        var dateISO: String
        var textBody: String
        var htmlBody: String
        var snippet: String
        var attachments: [MailAttachment]
    }

    static func parse(rawData: Data, fallbackUID: Int, folder: String = "") -> ParsedEmail {
        let rawText = String(data: rawData, encoding: .utf8)
            ?? String(data: rawData, encoding: .isoLatin1)
            ?? ""

        let normalized = rawText.replacingOccurrences(of: "\r\n", with: "\n")
        let separatorRange = normalized.range(of: "\n\n")
        let headerSection = separatorRange.map { String(normalized[..<$0.lowerBound]) } ?? normalized
        let bodySection = separatorRange.map { String(normalized[$0.upperBound...]) } ?? ""

        let headers = parseHeaders(headerSection)
        let rawFrom = decodeRFC2047(headers["from"] ?? "")
        let parsedFrom = parseSingleAddress(rawFrom)
        let subject = decodeRFC2047(headers["subject"] ?? "")
        let toAddresses = decodeRFC2047(headers["to"] ?? "")
        let ccAddresses = decodeRFC2047(headers["cc"] ?? "")
        let messageId = (headers["message-id"] ?? "")
            .trimmingCharacters(in: CharacterSet(charactersIn: " <>\t\n"))
        let inReplyTo = headers["in-reply-to"]?
            .trimmingCharacters(in: CharacterSet(charactersIn: " <>\t\n"))
        let dateISO = parseDateISO(headers["date"] ?? "")

        let contentType = headers["content-type"] ?? "text/plain; charset=utf-8"
        let transferEncoding = (headers["content-transfer-encoding"] ?? "").lowercased().trimmingCharacters(in: .whitespaces)

        var textParts: [String] = []
        var htmlParts: [String] = []
        var attachments: [MailAttachment] = []
        extractBodyParts(
            body: bodySection,
            contentType: contentType,
            transferEncoding: transferEncoding,
            disposition: headers["content-disposition"],
            textParts: &textParts,
            htmlParts: &htmlParts,
            attachments: &attachments
        )

        let htmlBody = htmlParts.joined(separator: "\n")
        var textBody = textParts.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if textBody.isEmpty && !htmlBody.isEmpty {
            textBody = htmlToPlainText(htmlBody)
        }
        let snippetSource = !textBody.isEmpty ? textBody : htmlToPlainText(htmlBody)
        let snippet = String(
            snippetSource
                .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .prefix(180)
        )

        return ParsedEmail(
            messageId: messageId.isEmpty ? Self.fallbackMessageId(folder: folder, uid: fallbackUID) : messageId,
            inReplyTo: (inReplyTo?.isEmpty == false) ? inReplyTo : nil,
            fromName: parsedFrom.name,
            fromAddress: parsedFrom.address,
            toAddresses: toAddresses,
            ccAddresses: ccAddresses,
            subject: subject.isEmpty ? "(无主题)" : subject,
            dateISO: dateISO,
            textBody: textBody,
            htmlBody: htmlBody,
            snippet: snippet,
            attachments: attachments
        )
    }

    /// Deterministic stand-in for messages that carry no Message-ID header.
    /// Swift's String.hashValue is seeded per process, so using it here made iCloud
    /// sync keys (and therefore AI triage merging) unstable across launches.
    static func fallbackMessageId(folder: String, uid: Int) -> String {
        let safeFolder = folder.isEmpty ? "mail" : folder.lowercased()
        return "<uid-" + safeFolder + "-" + String(uid) + "@miaomail.local>"
    }

    static func htmlToPlainText(_ html: String) -> String {
        guard !html.isEmpty else { return "" }
        var text = html
        text = text.replacingOccurrences(
            of: "(?is)<(script|style)[^>]*>.*?</\\1>",
            with: " ",
            options: .regularExpression
        )
        text = text.replacingOccurrences(
            of: "(?i)<br\\s*/?>",
            with: "\n",
            options: .regularExpression
        )
        text = text.replacingOccurrences(
            of: "(?i)</(p|div|li|tr|h[1-6])>",
            with: "\n",
            options: .regularExpression
        )
        text = text.replacingOccurrences(
            of: "<[^>]+>",
            with: "",
            options: .regularExpression
        )
        text = decodeBasicHTMLEntities(text)
        text = text.replacingOccurrences(
            of: "\n{3,}",
            with: "\n\n",
            options: .regularExpression
        )
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func decodeBasicHTMLEntities(_ input: String) -> String {
        input
            .replacingOccurrences(of: "&nbsp;", with: " ")
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "&lt;", with: "<")
            .replacingOccurrences(of: "&gt;", with: ">")
            .replacingOccurrences(of: "&quot;", with: "\"")
            .replacingOccurrences(of: "&#39;", with: "'")
    }

    private static func parseHeaders(_ section: String) -> [String: String] {
        var result: [String: String] = [:]
        var currentKey: String?
        for line in section.components(separatedBy: "\n") {
            if (line.hasPrefix(" ") || line.hasPrefix("\t")), let key = currentKey {
                result[key, default: ""] += " " + line.trimmingCharacters(in: .whitespaces)
                continue
            }
            guard let colon = line.firstIndex(of: ":") else { continue }
            let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces).lowercased()
            let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
            result[key] = value
            currentKey = key
        }
        return result
    }

    private static func extractBodyParts(
        body: String,
        contentType: String,
        transferEncoding: String,
        disposition: String?,
        textParts: inout [String],
        htmlParts: inout [String],
        attachments: inout [MailAttachment]
    ) {
        let lowerCT = contentType.lowercased()
        if lowerCT.contains("multipart/"), let boundary = extractBoundary(from: contentType) {
            let delimiter = "--" + boundary
            let segments = body.components(separatedBy: delimiter)
            for rawSegment in segments.dropFirst() {
                let segment = rawSegment.trimmingCharacters(in: CharacterSet.newlines)
                if segment.hasPrefix("--") || segment.isEmpty { continue }
                guard let split = segment.range(of: "\n\n") else { continue }
                let partHeaders = parseHeaders(String(segment[..<split.lowerBound]))
                let partBody = String(segment[split.upperBound...])
                let partCT = partHeaders["content-type"] ?? "text/plain; charset=utf-8"
                let partEncoding = (partHeaders["content-transfer-encoding"] ?? "").lowercased().trimmingCharacters(in: .whitespaces)
                extractBodyParts(
                    body: partBody,
                    contentType: partCT,
                    transferEncoding: partEncoding,
                    disposition: partHeaders["content-disposition"],
                    textParts: &textParts,
                    htmlParts: &htmlParts,
                    attachments: &attachments
                )
            }
            return
        }

        let charset = extractCharset(from: contentType)
        let lowerDisposition = (disposition ?? "").lowercased()

        // Anything explicitly marked as an attachment (or carrying a filename) is kept
        // out of the body so it cannot pollute the preview, the search index or the AI prompt.
        let filename = attachmentFilename(disposition: disposition, contentType: contentType)
        if lowerDisposition.contains("attachment") || (filename != nil && lowerDisposition != "inline") {
            let decodedData = decodedAttachmentData(body, encoding: transferEncoding)
            attachments.append(
                MailAttachment(
                    name: filename ?? "附件",
                    mimeType: mimeTypeOnly(contentType),
                    sizeBytes: decodedData?.count ?? body.utf8.count
                )
            )
            return
        }

        let decoded = decodeBodyPayload(body, encoding: transferEncoding, charset: charset)
        if lowerCT.contains("text/html") {
            htmlParts.append(decoded)
        } else if lowerCT.contains("text/plain") {
            textParts.append(decoded)
        } else if !lowerCT.contains("application/") && !lowerCT.contains("image/") && !lowerCT.contains("audio/") && !lowerCT.contains("video/") {
            // text/calendar, message/rfc822 and friends: keep out of the body when they
            // look like a machine-readable payload rather than prose.
            if !lowerCT.contains("calendar") && !lowerCT.contains("rfc822") {
                textParts.append(decoded)
            } else {
                attachments.append(
                    MailAttachment(name: filename ?? mimeTypeOnly(contentType), mimeType: mimeTypeOnly(contentType), sizeBytes: body.utf8.count)
                )
            }
        } else {
            attachments.append(
                MailAttachment(name: filename ?? mimeTypeOnly(contentType), mimeType: mimeTypeOnly(contentType), sizeBytes: body.utf8.count)
            )
        }
    }

    private static func mimeTypeOnly(_ contentType: String) -> String {
        let trimmed = contentType.split(separator: ";").first.map(String.init) ?? contentType
        return trimmed.trimmingCharacters(in: .whitespaces)
    }

    private static func attachmentFilename(disposition: String?, contentType: String) -> String? {
        for source in [disposition ?? "", contentType] {
            for key in ["filename=", "name="] {
                guard let range = source.range(of: key, options: .caseInsensitive) else { continue }
                var value = String(source[range.upperBound...])
                value = value.split(separator: ";").first.map(String.init) ?? value
                value = value.trimmingCharacters(in: CharacterSet(charactersIn: "\"' "))
                if !value.isEmpty { return value }
            }
        }
        return nil
    }

    private static func decodedAttachmentData(_ raw: String, encoding: String) -> Data? {
        if encoding.contains("base64") {
            let cleaned = raw.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
            return Data(base64Encoded: cleaned, options: .ignoreUnknownCharacters)
        }
        if encoding.contains("quoted-printable") {
            return decodeQuotedPrintableData(raw)
        }
        return raw.data(using: .utf8)
    }

    private static func extractBoundary(from contentType: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: "boundary=\"?([^\"\\s;]+)\"?", options: .caseInsensitive) else {
            return nil
        }
        let range = NSRange(contentType.startIndex..., in: contentType)
        guard let match = regex.firstMatch(in: contentType, range: range),
              let r = Range(match.range(at: 1), in: contentType) else {
            return nil
        }
        return String(contentType[r])
    }

    private static func extractCharset(from contentType: String) -> String {
        guard let regex = try? NSRegularExpression(pattern: "charset=\"?([^\"\\s;]+)\"?", options: .caseInsensitive) else {
            return "utf-8"
        }
        let range = NSRange(contentType.startIndex..., in: contentType)
        guard let match = regex.firstMatch(in: contentType, range: range),
              let r = Range(match.range(at: 1), in: contentType) else {
            return "utf-8"
        }
        return String(contentType[r]).lowercased()
    }

    private static func stringEncoding(for charset: String) -> String.Encoding {
        let lower = charset.lowercased()
        switch lower {
        case "utf-8", "utf8": return .utf8
        case "iso-8859-1", "latin1", "us-ascii", "ascii": return .isoLatin1
        case "gbk", "gb2312", "gb18030":
            let cfEnc = CFStringConvertIANACharSetNameToEncoding(lower as CFString)
            if cfEnc != kCFStringEncodingInvalidId {
                return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cfEnc))
            }
            return .utf8
        default:
            let cfEnc = CFStringConvertIANACharSetNameToEncoding(lower as CFString)
            if cfEnc != kCFStringEncodingInvalidId {
                return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cfEnc))
            }
            return .utf8
        }
    }

    private static func decodeBodyPayload(_ raw: String, encoding: String, charset: String) -> String {
        let strEncoding = stringEncoding(for: charset)
        if encoding.contains("base64") {
            let cleaned = raw.replacingOccurrences(of: "\\s+", with: "", options: .regularExpression)
            if let data = Data(base64Encoded: cleaned, options: .ignoreUnknownCharacters) {
                return String(data: data, encoding: strEncoding) ?? String(data: data, encoding: .utf8) ?? raw
            }
        } else if encoding.contains("quoted-printable") {
            let data = decodeQuotedPrintableData(raw)
            return String(data: data, encoding: strEncoding) ?? String(data: data, encoding: .utf8) ?? raw
        }
        if let latinData = raw.data(using: .isoLatin1),
           let reDecoded = String(data: latinData, encoding: strEncoding),
           charset != "utf-8" {
            return reDecoded
        }
        return raw
    }

    private static func decodeQuotedPrintableData(_ input: String) -> Data {
        let unfolded = input.replacingOccurrences(of: "=\n", with: "")
        var bytes: [UInt8] = []
        let utf8 = Array(unfolded.utf8)
        var i = 0
        while i < utf8.count {
            if utf8[i] == 0x3D, i + 2 < utf8.count {
                let h1 = utf8[i + 1]
                let h2 = utf8[i + 2]
                let hexStr = String(bytes: [h1, h2], encoding: .ascii) ?? ""
                if let byte = UInt8(hexStr, radix: 16) {
                    bytes.append(byte)
                    i += 3
                    continue
                }
            }
            bytes.append(utf8[i])
            i += 1
        }
        return Data(bytes)
    }

    static func decodeRFC2047(_ raw: String) -> String {
        let collapsed = raw.replacingOccurrences(
            of: "\\?=\\s+=\\?",
            with: "?==?",
            options: .regularExpression
        )
        guard let regex = try? NSRegularExpression(
            pattern: "=\\?([^?]+)\\?(B|Q)\\?([^?]*)\\?=",
            options: .caseInsensitive
        ) else {
            return raw
        }
        let ns = collapsed as NSString
        let matches = regex.matches(in: collapsed, range: NSRange(location: 0, length: ns.length))
        if matches.isEmpty { return raw }

        var output = ""
        var cursor = 0
        for match in matches {
            if match.range.location > cursor {
                output += ns.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
            }
            let charset = ns.substring(with: match.range(at: 1))
            let mode = ns.substring(with: match.range(at: 2)).uppercased()
            let payload = ns.substring(with: match.range(at: 3))
            let strEncoding = stringEncoding(for: charset)

            if mode == "B", let data = Data(base64Encoded: payload) {
                output += String(data: data, encoding: strEncoding) ?? String(data: data, encoding: .utf8) ?? payload
            } else if mode == "Q" {
                let q = payload.replacingOccurrences(of: "_", with: " ")
                let data = decodeQuotedPrintableData(q)
                output += String(data: data, encoding: strEncoding) ?? String(data: data, encoding: .utf8) ?? payload
            } else {
                output += ns.substring(with: match.range)
            }
            cursor = match.range.location + match.range.length
        }
        if cursor < ns.length {
            output += ns.substring(from: cursor)
        }
        return output
    }

    private static func parseSingleAddress(_ raw: String) -> (name: String, address: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let start = trimmed.lastIndex(of: "<"), let end = trimmed.lastIndex(of: ">"), start < end {
            let addr = String(trimmed[trimmed.index(after: start)..<end]).trimmingCharacters(in: .whitespaces)
            let name = String(trimmed[..<start])
                .trimmingCharacters(in: CharacterSet(charactersIn: " \"'\t"))
            return (name, addr)
        }
        return ("", trimmed)
    }

    private static func parseDateISO(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        // No Date header at all: the message just arrived, so "now" is the best guess.
        guard !trimmed.isEmpty else { return DateFormatting.nowISO() }
        var cleaned = trimmed.replacingOccurrences(
            of: "\\s*\\([^)]*\\)\\s*$",
            with: "",
            options: .regularExpression
        )
        // "GMT+0800" / "UTC+8" style zones are not understood by DateFormatter's Z token.
        cleaned = cleaned.replacingOccurrences(
            of: "(?i)\\b(GMT|UTC)\\s*([+-])(\\d{1,2})(?::?(\\d{2}))?",
            with: "$2$3$4",
            options: .regularExpression
        )
        cleaned = cleaned.replacingOccurrences(of: " GMT", with: " +0000")
        cleaned = cleaned.replacingOccurrences(of: " UTC", with: " +0000")

        let isoParsers = [DateFormatting.isoParserFractional, DateFormatting.isoParserStandard]
        for parser in isoParsers {
            if let date = parser.date(from: cleaned) {
                return DateFormatting.isoString(from: date)
            }
        }

        // DateFormatter is lenient about "yyyy", so a two digit year ("5 Dec 23")
        // would be read as year 23. Try both families and reject implausible years.
        let shortFormats = [
            "EEE, d MMM yy HH:mm:ss Z",
            "d MMM yy HH:mm:ss Z",
            "EEE, d MMM yy HH:mm Z",
            "d MMM yy HH:mm Z"
        ]
        let longFormats = [
            "EEE, d MMM yyyy HH:mm:ss Z",
            "d MMM yyyy HH:mm:ss Z",
            "EEE, d MMM yyyy HH:mm Z",
            "d MMM yyyy HH:mm Z",
            "EEE, d MMM yyyy HH:mm:ss zzz",
            "d MMM yyyy HH:mm:ss zzz"
        ]
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        for fmt in shortFormats + longFormats {
            formatter.dateFormat = fmt
            if let date = formatter.date(from: cleaned) {
                let year = Calendar.current.component(.year, from: date)
                if year >= 1970 {
                    return DateFormatting.isoString(from: date)
                }
            }
        }
        // Unknown format: keep it unknown instead of pretending the mail just arrived.
        return ""
    }
}
