import Foundation

struct SyncedReportConfig: Codable {
    var enabled: Bool
    var time: String
}

struct SyncedAiConfig: Codable {
    var provider: AiProviderType
    var baseUrl: String
    var model: String
    var fastModel: String
    var autoTriageOnSync: Bool
    var maxEmailsPerSync: Int
}

struct PreferencesEnvelope: Codable {
    var version: Int
    var updatedAt: String
    var appPreferences: AppPreferences
    var report: SyncedReportConfig?
    var ai: SyncedAiConfig?
}

struct RulesEnvelope: Codable {
    var version: Int
    var rules: [AiRule]
}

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

struct AccountsMetaEnvelope: Codable {
    var version: Int
    var accounts: [SyncedAccountMeta]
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

struct TriageShardEnvelope: Codable {
    var version: Int
    var month: String
    var records: [SyncedTriageRecord]
}

enum ICloudSyncService {
    static let containerId = "iCloud.com.miaomail.ios"

    static func resolveSyncDirectory() -> URL? {
        let root = FileManager.default.url(forUbiquityContainerIdentifier: containerId)
            ?? FileManager.default.url(forUbiquityContainerIdentifier: nil)
        guard let root else { return nil }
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

    private static func coordinatedRead(at url: URL) -> Data? {
        try? FileManager.default.startDownloadingUbiquitousItem(at: url)
        let coordinator = NSFileCoordinator()
        var coordError: NSError?
        var resultData: Data?
        coordinator.coordinate(readingItemAt: url, options: [], error: &coordError) { readURL in
            resultData = try? Data(contentsOf: readURL)
        }
        return resultData ?? (try? Data(contentsOf: url))
    }

    private static func coordinatedWrite(_ data: Data, to url: URL) {
        let coordinator = NSFileCoordinator()
        var coordError: NSError?
        coordinator.coordinate(writingItemAt: url, options: .forReplacing, error: &coordError) { writeURL in
            try? data.write(to: writeURL, options: .atomic)
        }
        if coordError != nil {
            try? data.write(to: url, options: .atomic)
        }
    }

    static func syncBidirectional(
        config: ICloudSyncConfig,
        preferences: inout AppPreferences,
        aiConfig: inout AiConfig,
        rules: inout [AiRule],
        accounts: inout [Account],
        emails: inout [EmailMessage]
    ) throws -> SyncReport {
        guard let dir = resolveSyncDirectory() else {
            throw NSError(
                domain: "ICloudSync",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "未检测到 iCloud Drive 容器（请在真机登录 Apple ID 并开启 iCloud 云盘）"]
            )
        }

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let decoder = JSONDecoder()
        var report = SyncReport()

        if config.syncPreferences {
            let url = dir.appendingPathComponent("preferences.json")
            var remoteReport: SyncedReportConfig?
            var remoteUpdatedAt = ""
            if let data = coordinatedRead(at: url),
               let remote = try? decoder.decode(PreferencesEnvelope.self, from: data) {
                remoteReport = remote.report
                remoteUpdatedAt = remote.updatedAt
                let localTS = preferences.updatedAt ?? ""
                if remote.updatedAt > localTS {
                    preferences = remote.appPreferences
                    preferences.updatedAt = remote.updatedAt
                    if let ai = remote.ai {
                        aiConfig.provider = ai.provider
                        aiConfig.baseUrl = ai.baseUrl
                        aiConfig.model = ai.model
                        aiConfig.fastModel = ai.fastModel
                        aiConfig.autoTriageOnSync = ai.autoTriageOnSync
                        aiConfig.maxEmailsPerSync = ai.maxEmailsPerSync
                    }
                    report.pulledPrefs = true
                }
            }

            let nextUpdated = preferences.updatedAt ?? DateFormatting.nowISO()
            if remoteUpdatedAt.isEmpty || nextUpdated > remoteUpdatedAt {
                preferences.updatedAt = nextUpdated
                let envelope = PreferencesEnvelope(
                    version: 1,
                    updatedAt: nextUpdated,
                    appPreferences: preferences,
                    report: remoteReport,
                    ai: SyncedAiConfig(
                        provider: aiConfig.provider,
                        baseUrl: aiConfig.baseUrl,
                        model: aiConfig.model,
                        fastModel: aiConfig.fastModel,
                        autoTriageOnSync: aiConfig.autoTriageOnSync,
                        maxEmailsPerSync: aiConfig.maxEmailsPerSync
                    )
                )
                if let encoded = try? encoder.encode(envelope) {
                    coordinatedWrite(encoded, to: url)
                }
            }
        }

        if config.syncRules {
            let url = dir.appendingPathComponent("rules.json")
            var mergedById = Dictionary(uniqueKeysWithValues: rules.map { ($0.id, $0) })
            var remoteRules: [AiRule] = []
            if let data = coordinatedRead(at: url),
               let envelope = try? decoder.decode(RulesEnvelope.self, from: data) {
                remoteRules = envelope.rules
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
            if let encoded = try? encoder.encode(RulesEnvelope(version: 1, rules: rules)) {
                coordinatedWrite(encoded, to: url)
            }
        }

        if config.syncAccountsMeta {
            let url = dir.appendingPathComponent("accounts-meta.json")
            var remoteList: [SyncedAccountMeta] = []
            if let data = coordinatedRead(at: url),
               let envelope = try? decoder.decode(AccountsMetaEnvelope.self, from: data) {
                remoteList = envelope.accounts
            }

            // Propagate deletions from other devices instead of re-adding the account.
            for remote in remoteList where remote.deletedAt != nil {
                if let idx = accounts.firstIndex(where: {
                    !$0.isDemo
                        && $0.deletedAt == nil
                        && $0.email.lowercased() == remote.email.lowercased()
                }) {
                    accounts[idx].deletedAt = remote.deletedAt
                    accounts[idx].updatedAt = remote.updatedAt
                    report.pulledAccounts += 1
                }
            }

            for remote in remoteList where remote.deletedAt == nil {
                if !accounts.contains(where: { $0.email.lowercased() == remote.email.lowercased() && !$0.isDemo }) {
                    // (tombstones count as present, so a deleted account is not resurrected)
                    accounts.append(
                        Account(
                            id: UUID().uuidString,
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
            if let encoded = try? encoder.encode(AccountsMetaEnvelope(version: 1, accounts: outMeta)) {
                coordinatedWrite(encoded, to: url)
            }
        }

        if config.syncTriage {
            let shards = recentMonthKeys(months: 6)
            for monthKey in shards {
                let url = dir.appendingPathComponent("triage-\(monthKey).json")
                var remoteByMsgId: [String: SyncedTriageRecord] = [:]
                if let data = coordinatedRead(at: url),
                   let envelope = try? decoder.decode(TriageShardEnvelope.self, from: data) {
                    for item in envelope.records {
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
                   let encoded = try? encoder.encode(
                    TriageShardEnvelope(version: 1, month: monthKey, records: Array(remoteByMsgId.values))
                   ) {
                    coordinatedWrite(encoded, to: url)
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
