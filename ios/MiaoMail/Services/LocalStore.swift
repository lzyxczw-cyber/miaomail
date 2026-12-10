import Foundation

final class LocalStore {
    private let baseDir: URL
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder

    init() {
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        self.baseDir = appSupport.appendingPathComponent("MiaoMail", isDirectory: true)
        try? FileManager.default.createDirectory(at: baseDir, withIntermediateDirectories: true)

        self.encoder = JSONEncoder()
        self.encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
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

    private func save<T: Encodable>(_ value: T, to name: String) {
        let url = fileURL(name)
        guard let data = try? encoder.encode(value) else { return }
        try? data.write(to: url, options: .atomic)
    }

    func loadAccounts() -> [Account] {
        load("accounts.json", defaultValue: [])
    }

    func saveAccounts(_ accounts: [Account]) {
        save(accounts, to: "accounts.json")
    }

    func loadEmails() -> [EmailMessage] {
        load("emails.json", defaultValue: [])
    }

    func saveEmails(_ emails: [EmailMessage]) {
        save(emails, to: "emails.json")
    }

    func loadRules() -> [AiRule] {
        load("rules.json", defaultValue: [])
    }

    func saveRules(_ rules: [AiRule]) {
        save(rules, to: "rules.json")
    }

    func loadAiConfig() -> AiConfig {
        load("ai-config.json", defaultValue: .default)
    }

    func saveAiConfig(_ config: AiConfig) {
        save(config, to: "ai-config.json")
    }

    func loadPreferences() -> AppPreferences {
        load("preferences.json", defaultValue: .default)
    }

    func savePreferences(_ prefs: AppPreferences) {
        save(prefs, to: "preferences.json")
    }

    func loadICloudConfig() -> ICloudSyncConfig {
        load("icloud-config.json", defaultValue: .default)
    }

    func saveICloudConfig(_ config: ICloudSyncConfig) {
        save(config, to: "icloud-config.json")
    }

    func loadTranslations() -> [String: EmailTranslationResult] {
        load("translations.json", defaultValue: [:])
    }

    func saveTranslations(_ map: [String: EmailTranslationResult]) {
        save(map, to: "translations.json")
    }

    func loadCompletedActionKeys() -> Set<String> {
        let items: [String] = load("completed-actions.json", defaultValue: [])
        return Set(items)
    }

    func saveCompletedActionKeys(_ keys: Set<String>) {
        save(Array(keys).sorted(), to: "completed-actions.json")
    }

    static func translationKey(emailId: String, targetLang: TranslateTargetLang) -> String {
        "\(emailId)|\(targetLang.rawValue)"
    }
}
