import Foundation
import SwiftUI

enum MailProviderId: String, Codable, CaseIterable, Identifiable {
    case qq
    case netease163 = "163"
    case netease126 = "126"
    case gmail
    case outlook
    case icloud
    case tencentExmail = "tencent-exmail"
    case aliyun
    case custom

    var id: String { rawValue }
}

enum SyncStatus: String, Codable {
    case idle
    case syncing
    case partial
    case error
}

struct Account: Identifiable, Codable, Equatable, Hashable {
    var id: String
    var name: String
    var email: String
    var provider: MailProviderId
    var imapHost: String
    var imapPort: Int
    var imapSecure: Bool
    var smtpHost: String
    var smtpPort: Int
    var smtpSecure: Bool
    var username: String
    var hasPassword: Bool
    var createdAt: String
    var updatedAt: String
    var deletedAt: String?
    var lastSyncAt: String?
    var syncStatus: SyncStatus
    var lastError: String?

    var isDemo: Bool { imapHost == "imap.demo.local" }
    var displayName: String { name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? email : name }
}

struct AccountInput {
    var id: String?
    var name: String
    var email: String
    var provider: MailProviderId
    var imapHost: String
    var imapPort: Int
    var imapSecure: Bool
    var smtpHost: String
    var smtpPort: Int
    var smtpSecure: Bool
    var username: String
    var password: String
}

enum AiCategory: String, Codable, CaseIterable, Identifiable {
    case important
    case work
    case personal
    case finance
    case notification
    case newsletter
    case other

    var id: String { rawValue }

    var label: String {
        switch self {
        case .important: return "重要"
        case .work: return "工作"
        case .personal: return "个人"
        case .finance: return "账单财务"
        case .notification: return "通知验证"
        case .newsletter: return "订阅推广"
        case .other: return "其他"
        }
    }

    var systemImage: String {
        switch self {
        case .important: return "exclamationmark.circle.fill"
        case .work: return "briefcase.fill"
        case .personal: return "person.fill"
        case .finance: return "creditcard.fill"
        case .notification: return "bell.badge.fill"
        case .newsletter: return "newspaper.fill"
        case .other: return "tag.fill"
        }
    }

    var color: Color {
        switch self {
        case .important: return .red
        case .work: return .blue
        case .personal: return .green
        case .finance: return .orange
        case .notification: return .purple
        case .newsletter: return .teal
        case .other: return .secondary
        }
    }
}

enum AiPriority: String, Codable, CaseIterable {
    case high
    case medium
    case low

    var label: String {
        switch self {
        case .high: return "高优先级"
        case .medium: return "中优先级"
        case .low: return "低优先级"
        }
    }

    var color: Color {
        switch self {
        case .high: return .red
        case .medium: return .orange
        case .low: return .secondary
        }
    }
}

struct MailAttachment: Codable, Equatable, Hashable, Identifiable {
    var name: String
    var mimeType: String
    var sizeBytes: Int

    var id: String { name + "|" + mimeType + "|" + String(sizeBytes) }

    var displaySize: String {
        if sizeBytes >= 1_048_576 { return String(format: "%.1f MB", Double(sizeBytes) / 1_048_576) }
        if sizeBytes >= 1_024 { return String(format: "%.0f KB", Double(sizeBytes) / 1_024) }
        return "\(sizeBytes) B"
    }
}

struct EmailMessage: Identifiable, Codable, Equatable, Hashable {
    var id: String
    var accountId: String
    var folder: String
    var uid: Int
    var uidValidity: String?
    var messageId: String
    var inReplyTo: String?
    var fromName: String
    var fromAddress: String
    var toAddresses: String
    var ccAddresses: String
    var subject: String
    var snippet: String
    var textBody: String
    var htmlBody: String
    /// nil (rather than []) so that payloads written by older builds still decode.
    var attachments: [MailAttachment]? = nil
    var date: String
    var isRead: Bool
    var isStarred: Bool
    var isArchived: Bool
    var isDeleted: Bool
    var spamReason: String?
    var aiCategory: AiCategory?
    var aiPriority: AiPriority?
    var aiSummary: String?
    var aiActionItems: [String]
    var aiNeedsReply: Bool
    var aiProcessedAt: String?
    var triageUpdatedAt: String?

    var isSpam: Bool {
        if let reason = spamReason, !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return true
        }
        return folder == "Junk"
    }

    var senderDisplay: String {
        let trimmed = fromName.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? (fromAddress.isEmpty ? "(未知发件人)" : fromAddress) : trimmed
    }

    var parsedDate: Date {
        DateFormatting.parseISO(date) ?? .distantPast
    }
}

enum AiProviderType: String, Codable, CaseIterable, Identifiable {
    case openaiCompatible = "openai-compatible"
    case anthropic
    case google

    var id: String { rawValue }

    var label: String {
        switch self {
        case .openaiCompatible: return "OpenAI 兼容接口"
        case .anthropic: return "Anthropic Claude"
        case .google: return "Google Gemini"
        }
    }
}

struct AiConfig: Codable, Equatable {
    var provider: AiProviderType
    var baseUrl: String
    var hasApiKey: Bool
    var model: String
    var fastModel: String
    var autoTriageOnSync: Bool
    var maxEmailsPerSync: Int

    static let `default` = AiConfig(
        provider: .openaiCompatible,
        baseUrl: "https://api.deepseek.com/v1",
        hasApiKey: false,
        model: "deepseek-chat",
        fastModel: "deepseek-chat",
        autoTriageOnSync: true,
        maxEmailsPerSync: 15
    )

    var isLocalEndpoint: Bool {
        guard provider == .openaiCompatible else { return false }
        let trimmed = baseUrl.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return trimmed.hasPrefix("http://localhost")
            || trimmed.hasPrefix("http://127.0.0.1")
            || trimmed.hasPrefix("http://[::1]")
    }
}

enum AiRuleAction: String, Codable, CaseIterable, Identifiable {
    case categorize
    case star
    case markRead = "mark_read"
    case archive

    var id: String { rawValue }

    var label: String {
        switch self {
        case .categorize: return "智能归类"
        case .star: return "自动加星"
        case .markRead: return "标为已读"
        case .archive: return "自动归档"
        }
    }
}

struct AiRule: Identifiable, Codable, Equatable {
    var id: String
    var name: String
    var instruction: String
    var action: AiRuleAction
    var targetCategory: AiCategory?
    var enabled: Bool
    var createdAt: String
    var updatedAt: String?
    var deletedAt: String?
}

enum NewMailNotifyMode: String, Codable, CaseIterable, Identifiable {
    case all
    case important
    case off

    var id: String { rawValue }

    var label: String {
        switch self {
        case .all: return "全部新邮件"
        case .important: return "仅重要及高优先级"
        case .off: return "关闭通知"
        }
    }
}

struct AppPreferences: Codable, Equatable {
    var newMailNotify: NewMailNotifyMode
    var dockBadgeEnabled: Bool
    var autoSyncEnabled: Bool
    var syncIntervalMinutes: Int
    var updatedAt: String?

    static let `default` = AppPreferences(
        newMailNotify: .all,
        dockBadgeEnabled: true,
        autoSyncEnabled: true,
        syncIntervalMinutes: 15,
        updatedAt: nil
    )
}

struct ICloudSyncConfig: Codable, Equatable {
    var enabled: Bool
    var syncPreferences: Bool
    var syncRules: Bool
    var syncAccountsMeta: Bool
    var syncTriage: Bool

    static let `default` = ICloudSyncConfig(
        enabled: false,
        syncPreferences: true,
        syncRules: true,
        syncAccountsMeta: true,
        syncTriage: true
    )
}

enum TranslateTargetLang: String, Codable, CaseIterable, Identifiable {
    case zhCN = "zh-CN"
    case en = "en"
    case ja = "ja"
    case ko = "ko"
    case zhTW = "zh-TW"
    case fr = "fr"
    case de = "de"
    case es = "es"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .zhCN: return "简体中文"
        case .en: return "English"
        case .ja: return "日本語"
        case .ko: return "한국어"
        case .zhTW: return "繁體中文"
        case .fr: return "Français"
        case .de: return "Deutsch"
        case .es: return "Español"
        }
    }
}

struct HtmlTranslationSegment: Codable, Equatable, Hashable {
    var id: Int
    var source: String
    var target: String
}

struct HtmlTranslationCache: Codable, Equatable {
    var version: Int
    var htmlHash: String
    var skipped: Int
    var truncated: Bool?
    var translatedSubject: String?
    var segments: [HtmlTranslationSegment]
}

struct EmailTranslationResult: Codable, Equatable {
    var emailId: String
    var targetLang: TranslateTargetLang
    var detectedSourceLang: String?
    var translatedSubject: String
    var translatedBody: String
    var truncated: Bool
    var translatedAt: String
    var html: HtmlTranslationCache? = nil
}

struct ComposeAttachment: Identifiable, Codable, Equatable, Hashable {
    var id: String
    var filename: String
    var mimeType: String
    var sizeBytes: Int
    var localPath: String

    var displaySize: String {
        if sizeBytes >= 1_048_576 { return String(format: "%.1f MB", Double(sizeBytes) / 1_048_576) }
        if sizeBytes >= 1_024 { return String(format: "%.0f KB", Double(sizeBytes) / 1_024) }
        return "\(sizeBytes) B"
    }
}

struct MailDraft: Identifiable, Codable, Equatable, Hashable {
    var id: String
    var accountId: String
    var toAddresses: String
    var ccAddresses: String
    var bccAddresses: String
    var subject: String
    var bodyText: String
    var bodyHtml: String
    var inReplyToEmailId: String?
    var createdBy: String
    var attachments: [ComposeAttachment]
    var updatedAt: String
}

enum MailFolderFilter: Hashable, Identifiable {
    case inbox
    case unread
    case starred
    case needsReply
    case archive
    case sent
    case spam
    case trash
    case category(AiCategory)

    var id: String {
        switch self {
        case .inbox: return "inbox"
        case .unread: return "unread"
        case .starred: return "starred"
        case .needsReply: return "needsReply"
        case .archive: return "archive"
        case .sent: return "sent"
        case .spam: return "spam"
        case .trash: return "trash"
        case .category(let cat): return "cat:\(cat.rawValue)"
        }
    }

    var title: String {
        switch self {
        case .inbox: return "收件箱"
        case .unread: return "未读"
        case .starred: return "星标"
        case .needsReply: return "待回复"
        case .archive: return "已归档"
        case .sent: return "已发送"
        case .spam: return "垃圾邮件"
        case .trash: return "回收站"
        case .category(let cat): return cat.label
        }
    }

    var systemImage: String {
        switch self {
        case .inbox: return "tray.fill"
        case .unread: return "envelope.badge.fill"
        case .starred: return "star.fill"
        case .needsReply: return "arrowshape.turn.up.left.fill"
        case .archive: return "archivebox.fill"
        case .sent: return "paperplane.fill"
        case .spam: return "exclamationmark.shield.fill"
        case .trash: return "trash.fill"
        case .category(let cat): return cat.systemImage
        }
    }
}

struct ChatTurn: Identifiable, Equatable {
    var id = UUID()
    var role: Role
    var content: String
    var referencedEmailIds: [String] = []

    enum Role {
        case user
        case assistant
    }
}

enum DateFormatting {
    private static let cacheLock = NSLock()
    private static var parsedCache: [String: Date] = [:]

    private static let isoWithFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let isoStandard: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static let timeShortFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.dateFormat = "HH:mm"
        return f
    }()

    private static let monthDayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.dateFormat = "M/d"
        return f
    }()

    private static let fullDisplayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.dateStyle = .medium
        f.timeStyle = .short
        return f
    }()

    private static let todayHeaderFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.dateFormat = "M月d日 EEEE"
        return f
    }()

    static func nowISO() -> String {
        isoWithFractional.string(from: Date())
    }

    static func isoString(from date: Date) -> String {
        isoWithFractional.string(from: date)
    }

    static var isoParserFractional: ISO8601DateFormatter { isoWithFractional }
    static var isoParserStandard: ISO8601DateFormatter { isoStandard }

    static func parseISO(_ string: String) -> Date? {
        guard !string.isEmpty else { return nil }
        cacheLock.lock()
        if let cached = parsedCache[string] {
            cacheLock.unlock()
            return cached
        }
        cacheLock.unlock()

        guard let parsed = isoWithFractional.date(from: string) ?? isoStandard.date(from: string) else {
            return nil
        }

        cacheLock.lock()
        if parsedCache.count > 2000 {
            parsedCache.removeAll(keepingCapacity: true)
        }
        parsedCache[string] = parsed
        cacheLock.unlock()
        return parsed
    }

    static func todayHeaderString(_ date: Date = Date()) -> String {
        todayHeaderFormatter.string(from: date)
    }

    static func shortRelative(_ iso: String) -> String {
        guard let date = parseISO(iso) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) {
            return timeShortFormatter.string(from: date)
        }
        if cal.isDateInYesterday(date) {
            return "昨天"
        }
        return monthDayFormatter.string(from: date)
    }

    static func fullDisplay(_ iso: String) -> String {
        guard let date = parseISO(iso) else { return iso }
        return fullDisplayFormatter.string(from: date)
    }
}
