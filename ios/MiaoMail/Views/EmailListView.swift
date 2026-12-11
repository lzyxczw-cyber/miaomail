import SwiftUI

struct EmailListView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var chipNamespace
    @State private var navPath = NavigationPath()

    var scopedFolder: MailFolderFilter? = nil
    var scopedAccountId: String? = nil
    var embedsNavigationStack: Bool = true

    private let aiFilterChips: [MailFolderFilter] = [
        .inbox,
        .unread,
        .needsReply,
        .category(.important),
        .category(.work),
        .category(.finance),
        .category(.notification),
        .category(.newsletter)
    ]

    private var effectiveFolder: MailFolderFilter {
        scopedFolder ?? appState.selectedFolder
    }

    private var effectiveAccountId: String? {
        scopedAccountId ?? (embedsNavigationStack ? nil : appState.selectedAccountId)
    }

    private var displayedEmails: [EmailMessage] {
        appState.filteredEmails(
            folder: effectiveFolder,
            accountId: effectiveAccountId,
            unreadOnly: appState.unreadOnly,
            searchText: appState.searchText
        )
    }

    private var navigationTitleText: String {
        if let accId = effectiveAccountId,
           let account = appState.activeAccounts.first(where: { $0.id == accId }) {
            return account.displayName
        }
        return effectiveFolder.title
    }

    var body: some View {
        if embedsNavigationStack {
            NavigationStack(path: $navPath) {
                listContent
                    .navigationDestination(for: String.self) { emailId in
                        destinationDetail(for: emailId)
                    }
                    .onChange(of: appState.deepLinkEmailId) { _, newId in
                        guard let newId else { return }
                        navPath.append(newId)
                        appState.deepLinkEmailId = nil
                    }
                    .onAppear {
                        if let pendingId = appState.deepLinkEmailId {
                            navPath.append(pendingId)
                            appState.deepLinkEmailId = nil
                        }
                    }
            }
        } else {
            listContent
        }
    }

    @ViewBuilder
    private func destinationDetail(for emailId: String) -> some View {
        if let email = appState.emails.first(where: { $0.id == emailId }) {
            EmailDetailView(email: email)
                .onAppear {
                    appState.markEmailReadIfNeeded(email)
                }
        } else {
            ContentUnavailableView("邮件不存在", systemImage: "envelope.open")
        }
    }

    private var listContent: some View {
        VStack(spacing: 0) {
            if embedsNavigationStack && !(appState.activeAccounts.isEmpty && appState.emails.isEmpty) {
                aiChipBar
                Divider()
            }

            Group {
                if appState.activeAccounts.isEmpty && appState.emails.isEmpty {
                    emptyWelcomeView
                } else if displayedEmails.isEmpty {
                    emptySearchOrFolderView
                } else {
                    emailListBody
                }
            }
        }
        .navigationTitle(navigationTitleText)
        .searchable(text: $appState.searchText, prompt: "搜索主题、发件人或 AI 摘要")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    Haptics.selection()
                    withAnimation(reduceMotion ? nil : .miaoSnappy) {
                        appState.unreadOnly.toggle()
                    }
                } label: {
                    Image(systemName: appState.unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                        .symbolEffect(.bounce, value: appState.unreadOnly)
                }
                .accessibilityLabel("仅看未读")

                if appState.canUseAi {
                    Button {
                        Haptics.medium()
                        Task { await appState.triageInboxBatch() }
                    } label: {
                        if appState.isTriaging {
                            ProgressView()
                        } else {
                            Image(systemName: "sparkles")
                        }
                    }
                    .disabled(appState.isTriaging)
                    .accessibilityLabel("AI 一键分拣")
                }

                Button {
                    appState.composeContext = .init()
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .disabled(appState.activeAccounts.isEmpty)
                .accessibilityLabel("写邮件")
            }
        }
    }

    private var aiChipBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(aiFilterChips) { chip in
                    let isSelected = appState.selectedFolder == chip
                    Button {
                        Haptics.selection()
                        withAnimation(reduceMotion ? nil : .miaoSnappy) {
                            appState.selectedFolder = chip
                        }
                    } label: {
                        Text(chipTitle(for: chip))
                            .font(.subheadline.weight(isSelected ? .semibold : .regular))
                            .foregroundStyle(isSelected ? Color.white : Color.primary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background {
                                if isSelected {
                                    Capsule()
                                        .fill(Color.accentColor)
                                        .matchedGeometryEffect(id: "activeChip", in: chipNamespace)
                                } else {
                                    Capsule()
                                        .fill(Color(.secondarySystemGroupedBackground))
                                }
                            }
                    }
                    .buttonStyle(PressScaleButtonStyle(scale: 0.96))
                    .frame(minHeight: 36)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
        }
        .background(Color(.systemBackground))
    }

    private func chipTitle(for filter: MailFolderFilter) -> String {
        switch filter {
        case .inbox: return "全部"
        case .category(let cat): return cat.label
        default: return filter.title
        }
    }

    private var emptyWelcomeView: some View {
        ScrollView {
            VStack(spacing: 20) {
                Image(systemName: "envelope.badge.shield.half.filled")
                    .font(.system(size: 56))
                    .foregroundStyle(Color.accentColor)
                    .padding(.top, 48)

                Text("欢迎使用喵邮")
                    .font(.title2.bold())

                Text("支持 QQ、163、Gmail、iCloud 及标准 IMAP/SMTP 邮箱，授权码安全存储在本机钥匙串，并通过 BYOK AI 实现智能摘要、翻译与问答。")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)

                VStack(spacing: 12) {
                    Button {
                        appState.showNewAccountSheet = true
                    } label: {
                        Label("添加邮箱账号", systemImage: "plus.circle.fill")
                            .frame(maxWidth: 320)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.borderedProminent)

                    Button {
                        appState.loadDemoInbox()
                    } label: {
                        Label("载入演示收件箱", systemImage: "sparkles")
                            .frame(maxWidth: 320)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.bordered)
                }
                .padding(.top, 8)
            }
            .frame(maxWidth: .infinity)
            .padding()
        }
    }

    private var emptySearchOrFolderView: some View {
        ScrollView {
            ContentUnavailableView {
                Label(appState.searchText.isEmpty ? "暂无邮件" : "未找到匹配邮件", systemImage: "tray")
            } description: {
                Text(appState.searchText.isEmpty ? "下拉即可同步最新邮件" : "搜索仅覆盖关键词；复杂语义可直接问喵助手")
            } actions: {
                if !appState.searchText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    Button {
                        appState.askAssistant(appState.searchText)
                    } label: {
                        Label("把这个问题问喵助手", systemImage: "bubble.left.and.text.bubble.right.fill")
                    }
                    .buttonStyle(.borderedProminent)
                } else {
                    Button {
                        Task {
                            if let accId = effectiveAccountId {
                                await appState.syncAccount(id: accId)
                            } else {
                                await appState.syncAllAccounts()
                            }
                        }
                    } label: {
                        Label(appState.isSyncing ? "同步中…" : "立即同步", systemImage: "arrow.clockwise")
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(appState.isSyncing)
                }
            }
            .padding(.top, 48)
        }
        .refreshable {
            if let accId = effectiveAccountId {
                await appState.syncAccount(id: accId)
            } else {
                await appState.syncAllAccounts()
            }
        }
    }

    private var emailListBody: some View {
        List {
            ForEach(displayedEmails) { email in
                NavigationLink(value: email.id) {
                    EmailRowView(email: email)
                }
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    Button {
                        Haptics.light()
                        appState.updateEmailFlags(email, isRead: !email.isRead)
                    } label: {
                        Label(email.isRead ? "标为未读" : "标为已读", systemImage: email.isRead ? "envelope.badge" : "envelope.open")
                    }
                    .tint(.blue)
                }
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) {
                        Haptics.medium()
                        appState.updateEmailFlags(email, isDeleted: true)
                    } label: {
                        Label("删除", systemImage: "trash")
                    }

                    Button {
                        Haptics.light()
                        appState.updateEmailFlags(email, isArchived: !email.isArchived)
                    } label: {
                        Label(email.isArchived ? "移回收件箱" : "归档", systemImage: "archivebox")
                    }
                    .tint(.indigo)

                    Button {
                        Haptics.medium()
                        appState.updateEmailFlags(email, isStarred: !email.isStarred)
                    } label: {
                        Label(email.isStarred ? "取消星标" : "星标", systemImage: "star.fill")
                    }
                    .tint(.orange)
                }
            }
        }
        .listStyle(.plain)
        .contentMargins(.bottom, 24, for: .scrollContent)
        .refreshable {
            if let accId = effectiveAccountId {
                await appState.syncAccount(id: accId)
            } else {
                await appState.syncAllAccounts()
            }
        }
    }
}

private struct EmailRowView: View {
    let email: EmailMessage

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if !email.isRead {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 8, height: 8)
                }

                Text(email.senderDisplay)
                    .font(.subheadline.weight(email.isRead ? .medium : .bold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                if email.aiPriority == .high {
                    Text("高优先")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.red)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                }

                Spacer(minLength: 4)

                if let attachments = email.attachments, !attachments.isEmpty {
                    Image(systemName: "paperclip")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                if email.isStarred {
                    Image(systemName: "star.fill")
                        .font(.caption2)
                        .foregroundStyle(.orange)
                }

                Text(DateFormatting.shortRelative(email.date))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            Text(email.subject)
                .font(.subheadline.weight(email.isRead ? .regular : .semibold))
                .foregroundStyle(.primary)
                .lineLimit(1)

            HStack(alignment: .top, spacing: 4) {
                if let summary = email.aiSummary, !summary.isEmpty {
                    Image(systemName: "sparkles")
                        .font(.caption2)
                        .foregroundStyle(Color.accentColor)
                        .padding(.top, 2)
                    Text(summary)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                } else {
                    Text(email.snippet.isEmpty ? "（无正文预览）" : email.snippet)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }

            if email.aiCategory != nil || email.aiNeedsReply {
                HStack(spacing: 6) {
                    if let category = email.aiCategory {
                        Text(category.label)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(category.color)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(category.color.opacity(0.12), in: Capsule())
                    }
                    if email.aiNeedsReply {
                        Text("待回复")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(.orange)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.orange.opacity(0.12), in: Capsule())
                    }
                }
                .padding(.top, 1)
            }
        }
        .padding(.vertical, 4)
    }
}
