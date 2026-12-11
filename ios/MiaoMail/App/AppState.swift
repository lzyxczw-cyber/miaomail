import Foundation
import BackgroundTasks
import SwiftUI
import UserNotifications

enum AppTab: Hashable {
    case today
    case inbox
    case assistant
    case mailboxes
}

struct ActionItemEntry: Identifiable, Hashable {
    var id: String
    var emailId: String
    var sender: String
    var subject: String
    var text: String
    var isCompleted: Bool
}

enum SidebarDestination: Hashable {
    case folder(MailFolderFilter)
    case account(String)
}

@MainActor
final class AppState: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    private let store = LocalStore()

    @Published var accounts: [Account] = []

    /// Accounts shown in the UI. Deleted accounts stay in "accounts" as tombstones so
    /// iCloud sync can propagate the deletion instead of resurrecting them.
    var activeAccounts: [Account] {
        accounts.filter { $0.deletedAt == nil }
    }
    @Published var emails: [EmailMessage] = [] {
        didSet { rebuildEmailCaches() }
    }
    @Published var drafts: [MailDraft] = []
    @Published var rules: [AiRule] = []
    @Published var aiConfig: AiConfig = .default
    @Published var preferences: AppPreferences = .default
    @Published var icloudConfig: ICloudSyncConfig = .default

    @Published var selectedTab: AppTab = .today
    @Published var completedActionKeys: Set<String> = [] {
        didSet { rebuildActionItemsCache() }
    }
    @Published var chatTurns: [ChatTurn] = []
    @Published var pendingAssistantPrompt: String? = nil
    @Published var quickReplyEmail: EmailMessage? = nil
    @Published var deepLinkEmailId: String? = nil

    @Published var preferredCompactColumn: NavigationSplitViewColumn = .sidebar
    @Published var sidebarSelection: SidebarDestination? = nil
    @Published var selectedFolder: MailFolderFilter = .inbox
    @Published var selectedAccountId: String? = nil
    @Published var selectedEmailId: String? = nil
    @Published var searchText: String = ""
    @Published var unreadOnly: Bool = false

    @Published var isSyncing: Bool = false
    @Published var isTriaging: Bool = false
    @Published var detailBusy: Bool = false
    @Published var toastMessage: ToastItem? = nil

    @Published var showAccountSheet: Account? = nil
    @Published var showNewAccountSheet: Bool = false
    @Published var showSettingsSheet: Bool = false
    @Published var showChatSheet: Bool = false
    @Published var composeContext: ComposeContext? = nil

    struct ToastItem: Identifiable, Equatable {
        var id = UUID()
        var text: String
        var isError: Bool = false
    }

    struct ComposeContext: Identifiable {
        var id = UUID()
        var replyTo: EmailMessage?
        var replyAll: Bool = false
        var forwardOf: EmailMessage?
        var draft: MailDraft? = nil
        var autoAi: Bool = false
        var initialBody: String? = nil
    }

    private var translationCache: [String: EmailTranslationResult] = [:]
    private var toastDismissTask: Task<Void, Never>?

    private(set) var sortedEmails: [EmailMessage] = []
    private(set) var activeInboxEmails: [EmailMessage] = []
    private(set) var todayNeedsReplyEmails: [EmailMessage] = []
    private(set) var todayHighPriorityEmails: [EmailMessage] = []
    private(set) var quietArchivedEmails: [EmailMessage] = []
    private(set) var allActionItems: [ActionItemEntry] = []
    private(set) var untriagedInboxCount: Int = 0
    private(set) var totalInboxUnreadCount: Int = 0
    private(set) var folderCounts: [MailFolderFilter: Int] = [:]

    override init() {
        super.init()
        UNUserNotificationCenter.current().delegate = self
    }

    func bootstrap() {
        accounts = store.loadAccounts()
        emails = store.loadEmails()
        rules = store.loadRules()
        aiConfig = store.loadAiConfig()
        preferences = store.loadPreferences()
        icloudConfig = store.loadICloudConfig()
        translationCache = store.loadTranslations()
        completedActionKeys = store.loadCompletedActionKeys()
        drafts = store.loadDrafts()

        // Ensure keychain presence matches account.hasPassword and auto-repair truncated usernames from Build <= 2
        var repairedAccount = false
        for idx in accounts.indices where !accounts[idx].isDemo {
            let key = KeychainService.accountPasswordKey(accountId: accounts[idx].id)
            accounts[idx].hasPassword = KeychainService.loadSecret(forKey: key) != nil
            if !accounts[idx].username.contains("@") &&
                accounts[idx].email.lowercased().hasPrefix(accounts[idx].username.lowercased()) {
                accounts[idx].username = accounts[idx].email
                repairedAccount = true
            }
        }
        if repairedAccount {
            store.saveAccounts(accounts)
        }

        if KeychainService.loadSecret(forKey: KeychainService.aiApiKeyName) != nil {
            aiConfig.hasApiKey = true
        }

        refreshNotificationBadge()

        if icloudConfig.enabled {
            Task { await syncICloudNow(silent: true) }
        }
    }

    // MARK: - Filtered Views & Caches

    private func rebuildEmailCaches() {
        let sorted = emails.sorted { $0.parsedDate > $1.parsedDate }
        sortedEmails = sorted

        var activeInbox: [EmailMessage] = []
        var needsReply: [EmailMessage] = []
        var highPriority: [EmailMessage] = []
        var quietArchived: [EmailMessage] = []
        var untriaged = 0
        var totalUnread = 0
        var counts: [MailFolderFilter: Int] = [:]

        for email in sorted {
            let spam = email.isSpam
            let deletedOrTrash = email.isDeleted || email.folder == "Trash"

            if deletedOrTrash {
                counts[.trash, default: 0] += 1
                continue
            }

            if spam {
                counts[.spam, default: 0] += 1
                continue
            }

            if email.isStarred {
                counts[.starred, default: 0] += 1
            }

            if email.folder == "Sent" {
                counts[.sent, default: 0] += 1
            }

            if email.isArchived {
                counts[.archive, default: 0] += 1
            }

            if let cat = email.aiCategory {
                counts[.category(cat), default: 0] += 1
            }

            if email.isArchived || email.aiCategory == .newsletter || email.aiCategory == .notification {
                quietArchived.append(email)
            }

            if !email.isArchived {
                if !email.isRead {
                    totalUnread += 1
                    counts[.unread, default: 0] += 1
                    if email.folder == "INBOX" {
                        counts[.inbox, default: 0] += 1
                    }
                }
                if email.aiNeedsReply {
                    counts[.needsReply, default: 0] += 1
                }
                if email.folder == "INBOX" {
                    activeInbox.append(email)
                    if email.aiNeedsReply { needsReply.append(email) }
                    if email.aiPriority == .high { highPriority.append(email) }
                    if email.aiSummary == nil || email.aiSummary?.isEmpty == true {
                        untriaged += 1
                    }
                }
            }
        }

        activeInboxEmails = activeInbox
        todayNeedsReplyEmails = needsReply
        todayHighPriorityEmails = highPriority
        quietArchivedEmails = quietArchived
        untriagedInboxCount = untriaged
        totalInboxUnreadCount = totalUnread
        folderCounts = counts
        rebuildActionItemsCache()
    }

    private func rebuildActionItemsCache() {
        var entries: [ActionItemEntry] = []
        for mail in activeInboxEmails where !mail.aiActionItems.isEmpty {
            for item in mail.aiActionItems {
                let cleaned = item.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !cleaned.isEmpty else { continue }
                let key = Self.actionItemKey(emailId: mail.id, item: cleaned)
                entries.append(
                    ActionItemEntry(
                        id: key,
                        emailId: mail.id,
                        sender: mail.senderDisplay,
                        subject: mail.subject,
                        text: cleaned,
                        isCompleted: completedActionKeys.contains(key)
                    )
                )
            }
        }
        allActionItems = entries.sorted { lhs, rhs in
            if lhs.isCompleted != rhs.isCompleted { return !lhs.isCompleted }
            return false
        }
    }

    var visibleEmails: [EmailMessage] {
        filteredEmails(
            folder: selectedFolder,
            accountId: selectedAccountId,
            unreadOnly: unreadOnly,
            searchText: searchText
        )
    }

    func filteredEmails(
        folder: MailFolderFilter,
        accountId: String?,
        unreadOnly: Bool,
        searchText: String
    ) -> [EmailMessage] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

        return sortedEmails.filter { email in
            if let accId = accountId, email.accountId != accId { return false }
            if unreadOnly && email.isRead { return false }

            let matchesFolder: Bool
            switch folder {
            case .inbox:
                matchesFolder = !email.isDeleted && !email.isArchived && !email.isSpam && email.folder == "INBOX"
            case .unread:
                matchesFolder = !email.isDeleted && !email.isArchived && !email.isSpam && !email.isRead
            case .starred:
                matchesFolder = !email.isDeleted && email.isStarred
            case .needsReply:
                matchesFolder = !email.isDeleted && !email.isArchived && !email.isSpam && email.aiNeedsReply
            case .archive:
                matchesFolder = !email.isDeleted && !email.isSpam && email.isArchived
            case .sent:
                matchesFolder = !email.isDeleted && email.folder == "Sent"
            case .spam:
                matchesFolder = !email.isDeleted && email.isSpam
            case .trash:
                matchesFolder = email.isDeleted || email.folder == "Trash"
            case .category(let cat):
                matchesFolder = !email.isDeleted && !email.isSpam && email.aiCategory == cat
            }
            guard matchesFolder else { return false }
            if query.isEmpty { return true }
            return email.subject.lowercased().contains(query)
                || email.fromName.lowercased().contains(query)
                || email.fromAddress.lowercased().contains(query)
                || (email.aiSummary?.lowercased().contains(query) ?? false)
                || email.textBody.lowercased().contains(query)
        }
    }

    static func actionItemKey(emailId: String, item: String) -> String {
        "\(emailId)::\(item)"
    }

    func toggleActionItem(key: String) {
        if completedActionKeys.contains(key) {
            completedActionKeys.remove(key)
        } else {
            completedActionKeys.insert(key)
        }
        store.saveCompletedActionKeys(completedActionKeys)
    }

    func askAssistant(_ prompt: String) {
        let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            pendingAssistantPrompt = trimmed
        }
        selectedTab = .assistant
    }

    func openInboxWithFilter(_ filter: MailFolderFilter) {
        selectedAccountId = nil
        selectedFolder = filter
        selectedTab = .inbox
    }

    var selectedEmail: EmailMessage? {
        guard let id = selectedEmailId else { return nil }
        return emails.first { $0.id == id }
    }

    func count(for filter: MailFolderFilter) -> Int {
        if selectedAccountId == nil {
            return folderCounts[filter] ?? 0
        }
        return emails.filter { email in
            if let accId = selectedAccountId, email.accountId != accId { return false }
            switch filter {
            case .inbox:
                return !email.isDeleted && !email.isArchived && !email.isSpam && email.folder == "INBOX" && !email.isRead
            case .unread:
                return !email.isDeleted && !email.isArchived && !email.isSpam && !email.isRead
            case .starred:
                return !email.isDeleted && email.isStarred
            case .needsReply:
                return !email.isDeleted && !email.isArchived && !email.isSpam && email.aiNeedsReply
            case .archive:
                return !email.isDeleted && !email.isSpam && email.isArchived
            case .sent:
                return !email.isDeleted && email.folder == "Sent"
            case .spam:
                return !email.isDeleted && email.isSpam
            case .trash:
                return email.isDeleted || email.folder == "Trash"
            case .category(let cat):
                return !email.isDeleted && !email.isSpam && email.aiCategory == cat
            }
        }.count
    }

    // MARK: - Notifications & Badge

    func requestNotificationPermissionIfNeeded() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func refreshNotificationBadge() {
        let count = preferences.dockBadgeEnabled ? totalInboxUnreadCount : 0
        UNUserNotificationCenter.current().setBadgeCount(count)
    }

    private func sendLocalNotification(for email: EmailMessage) {
        guard preferences.newMailNotify != .off else { return }
        if preferences.newMailNotify == .important {
            let important = email.aiCategory == .important || email.aiPriority == .high
            if !important { return }
        }
        let content = UNMutableNotificationContent()
        content.title = email.senderDisplay
        content.subtitle = email.subject
        content.body = email.aiSummary ?? email.snippet
        content.sound = .default
        content.userInfo = ["emailId": email.id]

        let req = UNNotificationRequest(
            identifier: "miaomail-\(email.id)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(req)
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let emailId = response.notification.request.content.userInfo["emailId"] as? String
        guard let emailId else { return }
        await MainActor.run {
            self.openEmailFromNotification(id: emailId)
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound, .badge]
    }

    func openEmailFromNotification(id: String) {
        guard let email = emails.first(where: { $0.id == id }) else { return }
        selectedAccountId = nil
        searchText = ""
        unreadOnly = false
        if email.isDeleted || email.folder == "Trash" {
            selectedFolder = .trash
        } else if email.isSpam {
            selectedFolder = .spam
        } else if email.folder == "Sent" {
            selectedFolder = .sent
        } else if email.isArchived {
            selectedFolder = .archive
        } else {
            selectedFolder = .inbox
        }
        selectedEmailId = email.id
        deepLinkEmailId = email.id
        selectedTab = .inbox
        sidebarSelection = .folder(selectedFolder)
        preferredCompactColumn = .detail
        markEmailReadIfNeeded(email)
    }

    func applySidebarSelection(_ dest: SidebarDestination?) {
        guard let dest else { return }
        switch dest {
        case .folder(let filter):
            selectedAccountId = nil
            selectedFolder = filter
            preferredCompactColumn = .content
        case .account(let accountId):
            selectedAccountId = accountId
            selectedFolder = .inbox
            preferredCompactColumn = .content
        }
    }

    // MARK: - Background Refresh

    func scheduleBackgroundRefresh() {
        guard preferences.autoSyncEnabled else { return }
        let req = BGAppRefreshTaskRequest(identifier: "com.miaomail.ios.refresh")
        req.earliestBeginDate = Date(timeIntervalSinceNow: TimeInterval(max(15, preferences.syncIntervalMinutes) * 60))
        try? BGTaskScheduler.shared.submit(req)
    }

    func handleBackgroundRefresh(task: BGAppRefreshTask) async {
        scheduleBackgroundRefresh()
        task.expirationHandler = {}
        await syncAllAccounts()
        task.setTaskCompleted(success: true)
    }

    // MARK: - Toast

    func showToast(_ text: String, isError: Bool = false) {
        if isError {
            Haptics.error()
        } else {
            Haptics.success()
        }
        toastDismissTask?.cancel()
        toastMessage = ToastItem(text: text, isError: isError)
        toastDismissTask = Task {
            try? await Task.sleep(for: .seconds(3.5))
            if !Task.isCancelled {
                toastMessage = nil
            }
        }
    }

    // MARK: - Accounts

    func loadDemoInbox() {
        if !accounts.contains(where: { $0.id == DemoData.demoAccountId }) {
            accounts.append(DemoData.makeDemoAccount())
            store.saveAccounts(accounts)
        }
        let existingIds = Set(emails.map(\.id))
        let demoMails = DemoData.makeDemoEmails().filter { !existingIds.contains($0.id) }
        emails.append(contentsOf: demoMails)
        store.saveEmails(emails)
        let target: SidebarDestination = .folder(.inbox)
        sidebarSelection = target
        applySidebarSelection(target)
        refreshNotificationBadge()
        showToast("已载入 \(demoMails.count) 封演示邮件，可直接体验 AI 摘要与翻译")
    }

    func saveAccount(_ input: AccountInput) async -> (account: Account?, error: String?) {
        let now = DateFormatting.nowISO()
        let isEditing = input.id != nil
        let targetId = input.id ?? UUID().uuidString
        let cleanPassword: String
        switch input.provider {
        case .qq, .netease163, .netease126, .gmail:
            cleanPassword = input.password.components(separatedBy: .whitespacesAndNewlines).joined()
        default:
            cleanPassword = input.password.trimmingCharacters(in: .whitespacesAndNewlines)
        }

        do {
            if !cleanPassword.isEmpty {
                try KeychainService.saveSecret(cleanPassword, forKey: KeychainService.accountPasswordKey(accountId: targetId))
            }
        } catch {
            return (nil, "无法把授权码写入 iOS 钥匙串：" + error.localizedDescription)
        }

        let hasStoredSecret = !cleanPassword.isEmpty
            || KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: targetId)) != nil

        let account = Account(
            id: targetId,
            name: input.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? input.email : input.name,
            email: input.email.trimmingCharacters(in: .whitespacesAndNewlines),
            provider: input.provider,
            imapHost: input.imapHost.trimmingCharacters(in: .whitespacesAndNewlines),
            imapPort: input.imapPort,
            imapSecure: input.imapSecure,
            smtpHost: input.smtpHost.trimmingCharacters(in: .whitespacesAndNewlines),
            smtpPort: input.smtpPort,
            smtpSecure: input.smtpSecure,
            username: input.username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? input.email.trimmingCharacters(in: .whitespacesAndNewlines)
                : input.username.trimmingCharacters(in: .whitespacesAndNewlines),
            hasPassword: hasStoredSecret,
            createdAt: accounts.first { $0.id == targetId }?.createdAt ?? now,
            updatedAt: now,
            deletedAt: nil,
            lastSyncAt: accounts.first { $0.id == targetId }?.lastSyncAt,
            syncStatus: .idle,
            lastError: nil
        )

        if let idx = accounts.firstIndex(where: { $0.id == targetId }) {
            accounts[idx] = account
        } else if let idx = accounts.firstIndex(where: { $0.deletedAt != nil && $0.email.caseInsensitiveCompare(account.email) == .orderedSame }) {
            // Re-adding an address that was previously deleted revives the tombstone.
            accounts[idx] = account
        } else {
            accounts.append(account)
        }
        store.saveAccounts(accounts)
        requestNotificationPermissionIfNeeded()

        if !isEditing {
            showToast("账号已添加，正在同步收件箱…")
            await syncAccount(id: account.id)
        } else {
            showToast("账号已更新")
        }
        return (account, nil)
    }

    func deleteAccount(_ account: Account) {
        KeychainService.deleteSecret(forKey: KeychainService.accountPasswordKey(accountId: account.id))
        if let idx = accounts.firstIndex(where: { $0.id == account.id }) {
            // Keep a tombstone (deletedAt) so iCloud sync propagates the deletion instead
            // of re-adding the account on the next merge.
            accounts[idx].deletedAt = DateFormatting.nowISO()
            accounts[idx].updatedAt = accounts[idx].deletedAt ?? DateFormatting.nowISO()
            accounts[idx].hasPassword = false
        }
        emails.removeAll { $0.accountId == account.id }
        if selectedAccountId == account.id { selectedAccountId = nil }
        if let selId = selectedEmailId, !emails.contains(where: { $0.id == selId }) {
            selectedEmailId = nil
        }
        store.saveAccounts(accounts)
        store.saveEmails(emails)
        refreshNotificationBadge()
        showToast("已删除账号 \(account.email)")
    }

    // MARK: - Sync

    func syncAllAccounts() async {
        guard !isSyncing else { return }
        let realAccounts = activeAccounts.filter { !$0.isDemo }
        if realAccounts.isEmpty {
            showToast(activeAccounts.isEmpty ? "请先添加邮箱或载入演示收件箱" : "演示收件箱无需网络同步")
            return
        }
        isSyncing = true
        defer { isSyncing = false }

        var totalFetched = 0
        var succeeded = 0
        var failures: [(email: String, reason: String)] = []
        var missingAuth: [String] = []

        for acc in realAccounts {
            // Do not treat "no app password saved yet" as a sync failure: those accounts
            // are listed separately so one broken account cannot mask the others' result.
            guard acc.hasPassword else {
                missingAuth.append(acc.email)
                continue
            }
            let result = await syncSingleInternal(accountId: acc.id)
            totalFetched += result.count
            if let err = result.error {
                failures.append((acc.email, err))
            } else {
                succeeded += 1
            }
        }
        refreshNotificationBadge()

        if succeeded == 0 && failures.isEmpty && !missingAuth.isEmpty {
            showToast("有 " + String(missingAuth.count) + " 个账号缺少授权码，请编辑账号补充后再同步", isError: true)
            return
        }
        if failures.isEmpty && missingAuth.isEmpty {
            showToast("同步完成：新拉取 " + String(totalFetched) + " 封邮件")
            return
        }

        var parts: [String] = []
        if succeeded > 0 {
            parts.append("已同步 " + String(succeeded) + " 个账号、新拉取 " + String(totalFetched) + " 封")
        }
        if let firstFailure = failures.first {
            parts.append(String(failures.count) + " 个账号同步失败：" + firstFailure.reason)
        }
        if !missingAuth.isEmpty {
            parts.append(String(missingAuth.count) + " 个账号缺少授权码")
        }
        showToast(parts.joined(separator: "；"), isError: !failures.isEmpty)
    }

    func syncAccount(id: String) async {
        guard let account = activeAccounts.first(where: { $0.id == id }) else { return }
        if account.isDemo {
            showToast("演示收件箱无需网络同步")
            return
        }
        isSyncing = true
        defer { isSyncing = false }

        let result = await syncSingleInternal(accountId: id)
        refreshNotificationBadge()
        if let err = result.error {
            showToast(err, isError: true)
        } else {
            showToast("同步完成：新拉取 \(result.count) 封邮件")
        }
    }

    private func syncSingleInternal(accountId: String) async -> (count: Int, error: String?) {
        guard let accIdx = accounts.firstIndex(where: { $0.id == accountId }) else {
            return (0, "找不到账号")
        }
        let account = accounts[accIdx]
        guard let password = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: accountId)),
              !password.isEmpty else {
            accounts[accIdx].hasPassword = false
            accounts[accIdx].syncStatus = .error
            accounts[accIdx].lastError = "缺少授权码，请编辑账号补充授权码"
            store.saveAccounts(accounts)
            return (0, accounts[accIdx].lastError)
        }

        let isInitialInbox = !emails.contains { $0.accountId == accountId && $0.folder == "INBOX" }
        accounts[accIdx].syncStatus = .syncing
        accounts[accIdx].lastError = nil

        do {
            let outcome = try await IMAPClient.syncAccount(
                account: account,
                password: password,
                existingEmails: emails
            )

            // Merge into the *current* array instead of overwriting it: the user may have
            // starred / archived / deleted / sent mail while this request was in flight.
            emails = IMAPClient.mergeEmails(
                current: emails,
                newEmails: outcome.newEmails,
                resetFolders: outcome.resetFolders,
                accountId: account.id
            )
            store.saveEmails(emails)

            if let idx = accounts.firstIndex(where: { $0.id == account.id }) {
                accounts[idx].lastSyncAt = DateFormatting.nowISO()
                accounts[idx].lastError = outcome.lastError
                accounts[idx].syncStatus = outcome.failedFolders.isEmpty
                    ? .idle
                    : (outcome.failedFolders.contains("INBOX") ? .error : .partial)
                store.saveAccounts(accounts)
            }

            if aiConfig.autoTriageOnSync && !outcome.newEmails.isEmpty && canUseAi {
                for mail in outcome.newEmails.prefix(aiConfig.maxEmailsPerSync) where !mail.isSpam {
                    _ = try? await triageEmailInternal(id: mail.id)
                }
            }

            if !isInitialInbox {
                let unreadNew = outcome.newEmails.filter { !$0.isRead && !$0.isSpam && $0.folder == "INBOX" }
                for mail in unreadNew.prefix(3) {
                    if let updatedMail = emails.first(where: { $0.id == mail.id }) {
                        sendLocalNotification(for: updatedMail)
                    }
                }
            }

            return (outcome.newEmails.count, outcome.lastError)
        } catch {
            if let idx = accounts.firstIndex(where: { $0.id == account.id }) {
                accounts[idx].syncStatus = .error
                accounts[idx].lastError = error.localizedDescription
                store.saveAccounts(accounts)
            }
            return (0, error.localizedDescription)
        }
    }

    // MARK: - Email Flags & Send

    func markEmailReadIfNeeded(_ email: EmailMessage) {
        guard !email.isRead else { return }
        updateEmailFlags(email, isRead: true)
    }

    func updateEmailFlags(
        _ email: EmailMessage,
        isRead: Bool? = nil,
        isStarred: Bool? = nil,
        isArchived: Bool? = nil,
        isDeleted: Bool? = nil
    ) {
        guard let idx = emails.firstIndex(where: { $0.id == email.id }) else { return }
        let wasArchived = emails[idx].isArchived
        let wasDeleted = emails[idx].isDeleted
        if let isRead { emails[idx].isRead = isRead }
        if let isStarred { emails[idx].isStarred = isStarred }
        if let isArchived {
            emails[idx].isArchived = isArchived
            emails[idx].triageUpdatedAt = DateFormatting.nowISO()
        }
        if let isDeleted { emails[idx].isDeleted = isDeleted }

        // Archive / delete must also happen on the server, otherwise the message
        // reappears on the next sync (and stays visible in webmail).
        var moveTarget: String?
        if isDeleted == true && !wasDeleted { moveTarget = "Trash" }
        if isArchived == true && !wasArchived && moveTarget == nil { moveTarget = "Archive" }

        let updated = emails[idx]
        store.saveEmails(emails)
        refreshNotificationBadge()

        if (isRead != nil || isStarred != nil),
           let account = accounts.first(where: { $0.id == updated.accountId }),
           !account.isDemo,
           let pwd = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: account.id)) {
            Task {
                try? await IMAPClient.pushFlags(account: account, password: pwd, email: updated)
            }
        }

        if let target = moveTarget,
           let account = accounts.first(where: { $0.id == updated.accountId }),
           !account.isDemo,
           let pwd = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: account.id)) {
            Task {
                let moved = (try? await IMAPClient.moveMessage(
                    account: account,
                    password: pwd,
                    email: updated,
                    toAppFolder: target
                )) ?? false
                if !moved {
                    let label = (target == "Trash") ? "移入回收站" : "归档"
                    self.showToast("已在本地" + label + "，但服务器上没有对应文件夹，未能同步", isError: true)
                }
            }
        }
    }

    func restoreFromSpam(_ email: EmailMessage) {
        guard let idx = emails.firstIndex(where: { $0.id == email.id }) else { return }
        let account = accounts.first(where: { $0.id == email.accountId })

        if let account, !account.isDemo,
           let pwd = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: account.id)) {
            // A server-side move assigns a brand new UID, so drop the local copy and let
            // the next sync re-fetch it from INBOX instead of rewriting folder+UID.
            emails.remove(at: idx)
            if selectedEmailId == email.id { selectedEmailId = nil }
            store.saveEmails(emails)
            refreshNotificationBadge()
            Task {
                let moved = (try? await IMAPClient.moveMessage(
                    account: account,
                    password: pwd,
                    email: email,
                    toAppFolder: "INBOX"
                )) ?? false
                if moved {
                    showToast("已恢复到收件箱")
                    await syncAccount(id: account.id)
                } else {
                    showToast("恢复失败：服务器上无法移动该邮件", isError: true)
                }
            }
            return
        }

        emails[idx].spamReason = ""
        emails[idx].isArchived = false
        emails[idx].folder = "INBOX"
        emails[idx].triageUpdatedAt = DateFormatting.nowISO()
        store.saveEmails(emails)
        refreshNotificationBadge()
        showToast("已恢复到收件箱")
    }

    func saveDraft(_ draft: MailDraft) {
        if let idx = drafts.firstIndex(where: { $0.id == draft.id }) {
            drafts[idx] = draft
        } else {
            drafts.insert(draft, at: 0)
        }
        drafts.sort { $0.updatedAt > $1.updatedAt }
        store.saveDrafts(drafts)
        showToast("已保存到草稿箱")
    }

    func deleteDraft(id: String) {
        if let idx = drafts.firstIndex(where: { $0.id == id }) {
            for att in drafts[idx].attachments {
                store.deleteComposeAttachment(at: att.localPath)
            }
            drafts.remove(at: idx)
            store.saveDrafts(drafts)
        }
    }

    func stageComposeAttachment(data: Data, filename: String, mimeType: String) throws -> ComposeAttachment {
        try store.saveComposeAttachment(data: data, filename: filename, mimeType: mimeType)
    }

    func removeComposeAttachment(_ att: ComposeAttachment, draftId: String?) {
        // Keep file if still referenced by saved draft on disk
        if let draftId,
           let savedDraft = drafts.first(where: { $0.id == draftId }),
           savedDraft.attachments.contains(where: { $0.localPath == att.localPath }) {
            return
        }
        store.deleteComposeAttachment(at: att.localPath)
    }

    func sendEmail(
        accountId: String,
        to: String,
        cc: String,
        bcc: String = "",
        subject: String,
        body: String,
        htmlBody: String? = nil,
        attachments: [ComposeAttachment] = [],
        inReplyTo: String?,
        draftId: String? = nil
    ) async throws {
        guard let account = accounts.first(where: { $0.id == accountId }) else {
            throw SMTPError.message("请选择发件邮箱账号")
        }
        let mailAttachments: [MailAttachment]? = attachments.isEmpty
            ? nil
            : attachments.map { MailAttachment(name: $0.filename, mimeType: $0.mimeType, sizeBytes: $0.sizeBytes) }
        if account.isDemo {
            let sent = EmailMessage(
                id: "sent-\(UUID().uuidString)",
                accountId: account.id,
                folder: "Sent",
                uid: 0,
                uidValidity: nil,
                messageId: "<\(UUID().uuidString)@miaomail.local>",
                inReplyTo: inReplyTo,
                fromName: account.displayName,
                fromAddress: account.email,
                toAddresses: to,
                ccAddresses: cc,
                subject: subject,
                snippet: String(body.prefix(150)),
                textBody: body,
                htmlBody: htmlBody ?? "",
                attachments: mailAttachments,
                date: DateFormatting.nowISO(),
                isRead: true,
                isStarred: false,
                isArchived: false,
                isDeleted: false,
                spamReason: nil,
                aiCategory: nil,
                aiPriority: nil,
                aiSummary: nil,
                aiActionItems: [],
                aiNeedsReply: false,
                aiProcessedAt: nil,
                triageUpdatedAt: nil
            )
            emails.append(sent)
            store.saveEmails(emails)
            if let draftId { deleteDraft(id: draftId) }
            showToast("演示邮件已放入「已发送」")
            return
        }

        guard let password = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: accountId)),
              !password.isEmpty else {
            throw SMTPError.message("该邮箱尚未保存授权码，请先编辑账号补充授权码")
        }

        let sent = try await SMTPClient.sendEmail(
            account: account,
            password: password,
            to: to,
            cc: cc,
            bcc: bcc,
            subject: subject,
            body: body,
            htmlBody: htmlBody,
            attachments: attachments,
            inReplyTo: inReplyTo
        )
        let msgId = sent.messageId

        // Keep a copy in the server's Sent mailbox so the message survives a reinstall.
        Task {
            try? await IMAPClient.appendToSent(account: account, password: password, rawMessage: sent.rawMessage)
        }

        let sentRecord = EmailMessage(
            id: "sent-\(UUID().uuidString)",
            accountId: account.id,
            folder: "Sent",
            uid: 0,
            uidValidity: nil,
            messageId: msgId,
            inReplyTo: inReplyTo,
            fromName: account.displayName,
            fromAddress: account.email,
            toAddresses: to,
            ccAddresses: cc,
            subject: subject,
            snippet: String(body.prefix(150)),
            textBody: body,
            htmlBody: htmlBody ?? "",
            attachments: mailAttachments,
            date: DateFormatting.nowISO(),
            isRead: true,
            isStarred: false,
            isArchived: false,
            isDeleted: false,
            spamReason: nil,
            aiCategory: nil,
            aiPriority: nil,
            aiSummary: nil,
            aiActionItems: [],
            aiNeedsReply: false,
            aiProcessedAt: nil,
            triageUpdatedAt: nil
        )
        emails.append(sentRecord)
        store.saveEmails(emails)
        if let draftId {
            deleteDraft(id: draftId)
        } else {
            for att in attachments {
                store.deleteComposeAttachment(at: att.localPath)
            }
        }
        showToast("邮件已发送")
    }

    // MARK: - AI Operations

    var canUseAi: Bool {
        if aiConfig.model.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return false }
        if aiConfig.isLocalEndpoint { return true }
        return aiConfig.hasApiKey
    }

    func currentAiApiKey() -> String {
        KeychainService.loadSecret(forKey: KeychainService.aiApiKeyName) ?? ""
    }

    func saveAiConfiguration(_ config: AiConfig, newApiKey: String) throws {
        var next = config
        let trimmed = newApiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpointChanged = config.provider != aiConfig.provider || config.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines) != aiConfig.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)

        if !trimmed.isEmpty {
            try KeychainService.saveSecret(trimmed, forKey: KeychainService.aiApiKeyName)
            next.hasApiKey = true
        } else if endpointChanged {
            KeychainService.deleteSecret(forKey: KeychainService.aiApiKeyName)
            next.hasApiKey = false
        } else {
            next.hasApiKey = !currentAiApiKey().isEmpty
        }

        aiConfig = next
        store.saveAiConfig(next)
        showToast("AI 配置已保存")
    }

    func triageEmail(_ email: EmailMessage) async {
        detailBusy = true
        defer { detailBusy = false }
        do {
            _ = try await triageEmailInternal(id: email.id)
            showToast("AI 分析完成")
        } catch {
            showToast(error.localizedDescription, isError: true)
        }
    }

    func triageInboxBatch() async {
        guard !isTriaging else { return }
        isTriaging = true
        defer { isTriaging = false }

        let targets = emails
            .filter { !$0.isDeleted && !$0.isSpam && $0.aiProcessedAt == nil }
            .sorted { $0.parsedDate > $1.parsedDate }
            .prefix(aiConfig.maxEmailsPerSync)

        if targets.isEmpty {
            showToast("没有待分析的新邮件")
            return
        }

        var done = 0
        for item in targets {
            if (try? await triageEmailInternal(id: item.id)) != nil {
                done += 1
            }
        }
        showToast("已完成 \(done) 封邮件的 AI 分析")
    }

    @discardableResult
    private func triageEmailInternal(id: String) async throws -> EmailMessage {
        guard let idx = emails.firstIndex(where: { $0.id == id }) else {
            throw AIError.message("邮件不存在")
        }
        let email = emails[idx]
        let out = try await AIService.triageEmail(
            email,
            rules: rules,
            config: aiConfig,
            apiKey: currentAiApiKey()
        )
        let now = DateFormatting.nowISO()
        emails[idx].aiCategory = out.category
        emails[idx].aiPriority = out.priority
        emails[idx].aiSummary = out.summary
        emails[idx].aiActionItems = out.actionItems
        emails[idx].aiNeedsReply = out.needsReply
        if email.spamReason == nil || email.spamReason?.isEmpty == true {
            emails[idx].spamReason = out.spamReason
        }
        emails[idx].aiProcessedAt = now
        emails[idx].triageUpdatedAt = now

        if emails[idx].spamReason == nil {
            for ruleId in out.matchedRuleIds {
                guard let rule = rules.first(where: { $0.id == ruleId && $0.enabled }) else { continue }
                switch rule.action {
                case .archive: emails[idx].isArchived = true
                case .star: emails[idx].isStarred = true
                case .markRead: emails[idx].isRead = true
                case .categorize:
                    if let targetCat = rule.targetCategory {
                        emails[idx].aiCategory = targetCat
                    }
                }
            }
        }

        store.saveEmails(emails)
        return emails[idx]
    }

    func cachedTranslation(emailId: String, targetLang: TranslateTargetLang) -> EmailTranslationResult? {
        translationCache[LocalStore.translationKey(emailId: emailId, targetLang: targetLang)]
    }

    func saveTranslation(_ result: EmailTranslationResult) {
        let key = LocalStore.translationKey(emailId: result.emailId, targetLang: result.targetLang)
        translationCache[key] = result
        store.saveTranslations(translationCache)
    }

    func translateEmail(
        _ email: EmailMessage,
        targetLang: TranslateTargetLang,
        force: Bool = false
    ) async throws -> EmailTranslationResult {
        let key = LocalStore.translationKey(emailId: email.id, targetLang: targetLang)
        if !force, let cached = translationCache[key] {
            return cached
        }
        let res = try await AIService.translateEmail(
            email,
            targetLang: targetLang,
            config: aiConfig,
            apiKey: currentAiApiKey()
        )
        translationCache[key] = res
        store.saveTranslations(translationCache)
        return res
    }

    // MARK: - Rules / Prefs / iCloud

    func saveRule(name: String, instruction: String, action: AiRuleAction, category: AiCategory?) {
        let now = DateFormatting.nowISO()
        let rule = AiRule(
            id: UUID().uuidString,
            name: name.trimmingCharacters(in: .whitespacesAndNewlines),
            instruction: instruction.trimmingCharacters(in: .whitespacesAndNewlines),
            action: action,
            targetCategory: action == .categorize ? (category ?? .work) : nil,
            enabled: true,
            createdAt: now,
            updatedAt: now,
            deletedAt: nil
        )
        rules.insert(rule, at: 0)
        store.saveRules(rules)
    }

    func toggleRule(_ rule: AiRule) {
        guard let idx = rules.firstIndex(where: { $0.id == rule.id }) else { return }
        rules[idx].enabled.toggle()
        rules[idx].updatedAt = DateFormatting.nowISO()
        store.saveRules(rules)
    }

    func deleteRule(_ rule: AiRule) {
        rules.removeAll { $0.id == rule.id }
        store.saveRules(rules)
    }

    func savePreferences(_ next: AppPreferences) {
        var updated = next
        updated.updatedAt = DateFormatting.nowISO()
        preferences = updated
        store.savePreferences(updated)
        refreshNotificationBadge()
    }

    func updateICloudConfig(_ next: ICloudSyncConfig) {
        icloudConfig = next
        store.saveICloudConfig(next)
        if next.enabled {
            Task { await syncICloudNow(silent: false) }
        }
    }

    func syncICloudNow(silent: Bool) async {
        do {
            var prefs = preferences
            var currentAi = aiConfig
            var currentRules = rules
            var currentAccounts = accounts
            var currentEmails = emails

            let report = try ICloudSyncService.syncBidirectional(
                config: icloudConfig,
                preferences: &prefs,
                aiConfig: &currentAi,
                rules: &currentRules,
                accounts: &currentAccounts,
                emails: &currentEmails
            )

            preferences = prefs
            aiConfig = currentAi
            rules = currentRules
            accounts = currentAccounts
            emails = currentEmails

            store.savePreferences(prefs)
            store.saveAiConfig(currentAi)
            store.saveRules(currentRules)
            store.saveAccounts(currentAccounts)
            store.saveEmails(currentEmails)
            refreshNotificationBadge()

            if !silent {
                showToast("iCloud 同步完成（拉取账号 \(report.pulledAccounts)、规则 \(report.pulledRules)、摘要 \(report.pulledTriage)）")
            }
        } catch {
            if !silent {
                showToast(error.localizedDescription, isError: true)
            }
        }
    }
}
