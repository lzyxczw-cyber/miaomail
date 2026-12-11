import Foundation

final class LocalStore {
    private let baseDir: URL
    private let attachmentsDir: URL
    private let encoder: JSONEncoder
    private let compactEncoder: JSONEncoder
    private let decoder: JSONDecoder
    private let ioQueue = DispatchQueue(label: "com.miaomail.localstore", qos: .utility)
    private var pendingEmailSave: DispatchWorkItem?

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        self.baseDir = appSupport.appendingPathComponent("MiaoMail", isDirectory: true)
        self.attachmentsDir = self.baseDir.appendingPathComponent("ComposeAttachments", isDirectory: true)
        try? FileManager.default.createDirectory(at: baseDir, withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: attachmentsDir, withIntermediateDirectories: true)

        self.encoder = JSONEncoder()
        self.encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        self.compactEncoder = JSONEncoder()
        self.decoder = JSONDecoder()
    }

    private func fileURL(_ name: String) -> URL {
        baseDir.appendingPathComponent(name)
    }

    private func load<T: Decodable>(_ name: String, defaultValue: T) -> T {
        let url = fileURL(name)
        guard let data = try? Data(contentsOf: url) else { return defaultValue }
        if let decoded = try? decoder.decode(T.self, from: data) {
            return decoded
        }
        // Never let an unreadable file be silently replaced by an empty one on the next
        // save: keep a copy next to it so the data can still be recovered.
        let stamp = Int(Date().timeIntervalSince1970)
        let backup = baseDir.appendingPathComponent(name + ".corrupt-" + String(stamp))
        try? FileManager.default.copyItem(at: url, to: backup)
        return defaultValue
    }

    private func saveAsync<T: Encodable>(_ value: T, to name: String, compact: Bool = false) {
        let url = fileURL(name)
        let enc = compact ? compactEncoder : encoder
        ioQueue.async {
            guard let data = try? enc.encode(value) else { return }
            try? data.write(to: url, options: .atomic)
        }
    }

    func loadAccounts() -> [Account] {
        load("accounts.json", defaultValue: [])
    }

    func saveAccounts(_ accounts: [Account]) {
        saveAsync(accounts, to: "accounts.json")
    }

    func loadEmails() -> [EmailMessage] {
        load("emails.json", defaultValue: [])
    }

    func saveEmails(_ emails: [EmailMessage]) {
        let url = fileURL("emails.json")
        let enc = compactEncoder
        ioQueue.async { [weak self] in
            guard let self else { return }
            self.pendingEmailSave?.cancel()
            let item = DispatchWorkItem {
                guard let data = try? enc.encode(emails) else { return }
                try? data.write(to: url, options: .atomic)
            }
            self.pendingEmailSave = item
            self.ioQueue.asyncAfter(deadline: .now() + 0.25, execute: item)
        }
    }

    func loadRules() -> [AiRule] {
        load("rules.json", defaultValue: [])
    }

    func saveRules(_ rules: [AiRule]) {
        saveAsync(rules, to: "rules.json")
    }

    func loadAiConfig() -> AiConfig {
        load("ai-config.json", defaultValue: .default)
    }

    func saveAiConfig(_ config: AiConfig) {
        saveAsync(config, to: "ai-config.json")
    }

    func loadPreferences() -> AppPreferences {
        load("preferences.json", defaultValue: .default)
    }

    func savePreferences(_ prefs: AppPreferences) {
        saveAsync(prefs, to: "preferences.json")
    }

    func loadICloudConfig() -> ICloudSyncConfig {
        load("icloud-config.json", defaultValue: .default)
    }

    func saveICloudConfig(_ config: ICloudSyncConfig) {
        saveAsync(config, to: "icloud-config.json")
    }

    func loadTranslations() -> [String: EmailTranslationResult] {
        load("translations.json", defaultValue: [:])
    }

    func saveTranslations(_ map: [String: EmailTranslationResult]) {
        saveAsync(map, to: "translations.json", compact: true)
    }

    func loadCompletedActionKeys() -> Set<String> {
        let items: [String] = load("completed-actions.json", defaultValue: [])
        return Set(items)
    }

    func saveCompletedActionKeys(_ keys: Set<String>) {
        saveAsync(Array(keys).sorted(), to: "completed-actions.json")
    }

    func loadDrafts() -> [MailDraft] {
        load("drafts.json", defaultValue: [])
    }

    func saveDrafts(_ drafts: [MailDraft]) {
        saveAsync(drafts, to: "drafts.json")
    }

    func saveComposeAttachment(data: Data, filename: String, mimeType: String) throws -> ComposeAttachment {
        let cleanName = filename
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: ":", with: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let finalName = cleanName.isEmpty ? "attachment.bin" : cleanName
        let id = UUID().uuidString
        let targetURL = attachmentsDir.appendingPathComponent("\(id)_\(finalName)")
        try data.write(to: targetURL, options: .atomic)
        return ComposeAttachment(
            id: id,
            filename: finalName,
            mimeType: mimeType.isEmpty ? "application/octet-stream" : mimeType,
            sizeBytes: data.count,
            localPath: targetURL.path
        )
    }

    func deleteComposeAttachment(at localPath: String) {
        guard !localPath.isEmpty else { return }
        let url = URL(fileURLWithPath: localPath)
        if url.deletingLastPathComponent().standardizedFileURL == attachmentsDir.standardizedFileURL {
            try? FileManager.default.removeItem(at: url)
        }
    }

    static func translationKey(emailId: String, targetLang: TranslateTargetLang) -> String {
        "\(emailId)|\(targetLang.rawValue)"
    }
}
