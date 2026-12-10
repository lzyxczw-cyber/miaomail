import Foundation

struct SyncedAccountMeta: Codable {
    var email: String
    var name: String
    var provider: MailProviderId
    var imapHost: String
    var imapPort: Int
    var imapSecure: Bool
    var smtpHost: String
    var smtpPort: Int
    var smtpSecure: Bool
    var username: String
    var updatedAt: String
    var deletedAt: String?
}

struct SyncedTriageRecord: Codable {
    var messageId: String
    var date: String
    var aiCategory: AiCategory?
    var aiPriority: AiPriority?
    var aiSummary: String?
    var aiActionItems: [String]
    var aiNeedsReply: Bool
    var isArchived: Bool
    var spamReason: String?
    var updatedAt: String
}

enum ICloudSyncService {
    static let containerId = "iCloud.com.miaomail.app"

    static func resolveSyncDirectory() -> URL? {
        guard let root = FileManager.default.url(forUbiquityContainerIdentifier: containerId) else {
            return nil
        }
        let dir = root.appendingPathComponent("Documents/MiaoMail", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static var isAvailable: Bool {
        resolveSyncDirectory() != nil
    }

    struct SyncReport {
        var pulledRules: Int = 0
        var pulledAccounts: Int = 0
        var pulledTriage: Int = 0
        var pulledPrefs: Bool = false
    }

    static func syncBidirectional(
        config: ICloudSyncConfig,
        preferences: inout AppPreferences,
        rules: inout [AiRule],
        accounts: inout [Account],
        emails: inout [EmailMessage]
    ) throws -> SyncReport {
        guard let dir = resolveSyncDirectory() else {
            throw NSError(
                domain: "ICloudSync",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "未检测到 iCloud Drive 容器（请在真机登录 iCloud 并开启同步权限）"]
            )
        }

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let decoder = JSONDecoder()
        var report = SyncReport()

        if config.syncPreferences {
            let url = dir.appendingPathComponent("preferences.json")
            if let data = try? Data(contentsOf: url),
               let remote = try? decoder.decode(AppPreferences.self, from: data) {
                let remoteTS = remote.updatedAt ?? ""
                let localTS = preferences.updatedAt ?? ""
                if remoteTS > localTS {
                    preferences = remote
                    report.pulledPrefs = true
                }
            }
            if let encoded = try? encoder.encode(preferences) {
                try? encoded.write(to: url, options: .atomic)
            }
        }

        if config.syncRules {
            let url = dir.appendingPathComponent("rules.json")
            var mergedById = Dictionary(uniqueKeysWithValues: rules.map { ($0.id, $0) })
            if let data = try? Data(contentsOf: url),
               let remoteRules = try? decoder.decode([AiRule].self, from: data) {
                for r in remoteRules {
                    let remoteTS = r.updatedAt ?? r.createdAt
                    if let local = mergedById[r.id] {
                        let localTS = local.updatedAt ?? local.createdAt
                        if remoteTS > localTS {
                            mergedById[r.id] = r
                            report.pulledRules += 1
                        }
                    } else {
                        mergedById[r.id] = r
                        report.pulledRules += 1
                    }
                }
            }
            rules = Array(mergedById.values).sorted { $0.createdAt > $1.createdAt }
            if let encoded = try? encoder.encode(rules) {
                try? encoded.write(to: url, options: .atomic)
            }
        }

        if config.syncAccountsMeta {
            let url = dir.appendingPathComponent("accounts-meta.json")
            var remoteList: [SyncedAccountMeta] = []
            if let data = try? Data(contentsOf: url),
               let decoded = try? decoder.decode([SyncedAccountMeta].self, from: data) {
                remoteList = decoded
            }

            for remote in remoteList where remote.deletedAt == nil {
                if !accounts.contains(where: { $0.email.lowercased() == remote.email.lowercased() && !$0.isDemo }) {
                    let newId = UUID().uuidString
                    accounts.append(
                        Account(
                            id: newId,
                            name: remote.name,
                            email: remote.email,
                            provider: remote.provider,
                            imapHost: remote.imapHost,
                            imapPort: remote.imapPort,
                            imapSecure: remote.imapSecure,
                            smtpHost: remote.smtpHost,
                            smtpPort: remote.smtpPort,
                            smtpSecure: remote.smtpSecure,
                            username: remote.username,
                            hasPassword: false,
                            createdAt: remote.updatedAt,
                            updatedAt: remote.updatedAt,
                            deletedAt: nil,
                            lastSyncAt: nil,
                            syncStatus: .idle,
                            lastError: "来自 iCloud 同步，请补充授权码"
                        )
                    )
                    report.pulledAccounts += 1
                }
            }

            let outMeta = accounts
                .filter { !$0.isDemo }
                .map { acc in
                    SyncedAccountMeta(
                        email: acc.email,
                        name: acc.name,
                        provider: acc.provider,
                        imapHost: acc.imapHost,
                        imapPort: acc.imapPort,
                        imapSecure: acc.imapSecure,
                        smtpHost: acc.smtpHost,
                        smtpPort: acc.smtpPort,
                        smtpSecure: acc.smtpSecure,
                        username: acc.username,
                        updatedAt: acc.updatedAt,
                        deletedAt: acc.deletedAt
                    )
                }
            if let encoded = try? encoder.encode(outMeta) {
                try? encoded.write(to: url, options: .atomic)
            }
        }

        if config.syncTriage {
            let shards = recentMonthKeys(months: 6)
            for monthKey in shards {
                let url = dir.appendingPathComponent("triage-\(monthKey).json")
                var remoteByMsgId: [String: SyncedTriageRecord] = [:]
                if let data = try? Data(contentsOf: url),
                   let list = try? decoder.decode([SyncedTriageRecord].self, from: data) {
                    for item in list {
                        remoteByMsgId[item.messageId] = item
                    }
                }

                for idx in emails.indices {
                    let msgId = emails[idx].messageId
                    guard !msgId.isEmpty, let remote = remoteByMsgId[msgId] else { continue }
                    let localTS = emails[idx].triageUpdatedAt ?? emails[idx].aiProcessedAt ?? ""
                    if remote.updatedAt > localTS {
                        emails[idx].aiCategory = remote.aiCategory
                        emails[idx].aiPriority = remote.aiPriority
                        emails[idx].aiSummary = remote.aiSummary
                        emails[idx].aiActionItems = remote.aiActionItems
                        emails[idx].aiNeedsReply = remote.aiNeedsReply
                        emails[idx].isArchived = remote.isArchived
                        emails[idx].spamReason = remote.spamReason
                        emails[idx].aiProcessedAt = emails[idx].aiProcessedAt ?? remote.updatedAt
                        emails[idx].triageUpdatedAt = remote.updatedAt
                        report.pulledTriage += 1
                    }
                }

                let localShardRecords: [SyncedTriageRecord] = emails.compactMap { email in
                    guard !email.messageId.isEmpty,
                          email.date.hasPrefix(monthKey),
                          let updated = email.triageUpdatedAt ?? email.aiProcessedAt,
                          !updated.isEmpty else {
                        return nil
                    }
                    return SyncedTriageRecord(
                        messageId: email.messageId,
                        date: email.date,
                        aiCategory: email.aiCategory,
                        aiPriority: email.aiPriority,
                        aiSummary: email.aiSummary,
                        aiActionItems: email.aiActionItems,
                        aiNeedsReply: email.aiNeedsReply,
                        isArchived: email.isArchived,
                        spamReason: email.spamReason,
                        updatedAt: updated
                    )
                }

                for rec in localShardRecords {
                    if let existing = remoteByMsgId[rec.messageId], existing.updatedAt >= rec.updatedAt {
                        continue
                    }
                    remoteByMsgId[rec.messageId] = rec
                }

                if !remoteByMsgId.isEmpty,
                   let encoded = try? encoder.encode(Array(remoteByMsgId.values)) {
                    try? encoded.write(to: url, options: .atomic)
                }
            }
        }

        return report
    }

    private static func recentMonthKeys(months: Int) -> [String] {
        let cal = Calendar.current
        let fmt = DateFormatter()
        fmt.dateFormat = "yyyy-MM"
        return (0..<months).compactMap { offset in
            guard let date = cal.date(byAdding: .month, value: -offset, to: Date()) else { return nil }
            return fmt.string(from: date)
        }
    }
}
