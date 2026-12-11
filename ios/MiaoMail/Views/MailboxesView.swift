import SwiftUI

enum MailboxRoute: Hashable {
    case account(String)
    case folder(MailFolderFilter)
    case drafts
}

struct MailboxesView: View {
    @EnvironmentObject private var appState: AppState
    @State private var pendingDelete: Account?

    private let primaryFolders: [MailFolderFilter] = [
        .inbox, .unread, .starred, .needsReply, .sent, .archive, .spam, .trash
    ]

    var body: some View {
        NavigationStack {
            List {
                Section("邮箱账号") {
                    if appState.activeAccounts.isEmpty {
                        Button {
                            appState.showNewAccountSheet = true
                        } label: {
                            Label("添加邮箱账号", systemImage: "plus.circle.fill")
                        }
                        Button {
                            appState.loadDemoInbox()
                        } label: {
                            Label("载入演示收件箱", systemImage: "sparkles")
                        }
                    } else {
                        ForEach(appState.activeAccounts) { account in
                            NavigationLink(value: MailboxRoute.account(account.id)) {
                                HStack(spacing: 10) {
                                    Circle()
                                        .fill(statusColor(for: account))
                                        .frame(width: 8, height: 8)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(account.displayName)
                                            .font(.subheadline.weight(.medium))
                                            .lineLimit(1)
                                        Text(account.email)
                                            .font(.caption)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                        if let syncAt = account.lastSyncAt, !syncAt.isEmpty {
                                            Text("同步于 \(DateFormatting.shortRelative(syncAt))")
                                                .font(.caption2)
                                                .foregroundStyle(.tertiary)
                                        }
                                    }
                                    Spacer()
                                    if !account.hasPassword && !account.isDemo {
                                        Text("需授权")
                                            .font(.caption2.weight(.medium))
                                            .foregroundStyle(.orange)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 2)
                                            .background(Color.orange.opacity(0.15), in: Capsule())
                                    } else if account.syncStatus == .error || account.syncStatus == .partial {
                                        Text(account.syncStatus == .partial ? "部分失败" : "失败")
                                            .font(.caption2.weight(.medium))
                                            .foregroundStyle(.red)
                                    }
                                }
                            }
                            .contextMenu {
                                Button {
                                    appState.showAccountSheet = account
                                } label: {
                                    Label("编辑账号", systemImage: "pencil")
                                }
                                if !account.isDemo {
                                    Button {
                                        Haptics.medium()
                                        Task { await appState.syncAccount(id: account.id) }
                                    } label: {
                                        Label("立即同步", systemImage: "arrow.clockwise")
                                    }
                                }
                                Button(role: .destructive) {
                                    pendingDelete = account
                                } label: {
                                    Label("删除账号", systemImage: "trash")
                                }
                            }
                        }

                        Button {
                            appState.showNewAccountSheet = true
                        } label: {
                            Label("添加邮箱", systemImage: "plus")
                        }
                        .confirmationDialog(
                            "删除账号 \(pendingDelete?.email ?? "")？",
                            isPresented: Binding(
                                get: { pendingDelete != nil },
                                set: { if !$0 { pendingDelete = nil } }
                            ),
                            titleVisibility: .visible
                        ) {
                            Button("删除账号及其本地邮件", role: .destructive) {
                                if let account = pendingDelete {
                                    appState.deleteAccount(account)
                                }
                                pendingDelete = nil
                            }
                            Button("取消", role: .cancel) { pendingDelete = nil }
                        } message: {
                            Text("授权码会从钥匙串中删除，该账号在本机缓存的邮件也会一并清除，此操作不可撤销。")
                        }
                    }
                }

                Section("传统文件夹") {
                    NavigationLink(value: MailboxRoute.drafts) {
                        HStack {
                            Label("草稿箱", systemImage: "doc.text.fill")
                            Spacer()
                            if !appState.drafts.isEmpty {
                                Text("\(appState.drafts.count)")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(Color.secondary.opacity(0.14), in: Capsule())
                            }
                        }
                    }

                    ForEach(primaryFolders) { folder in
                        NavigationLink(value: MailboxRoute.folder(folder)) {
                            HStack {
                                Label(folder.title, systemImage: folder.systemImage)
                                Spacer()
                                let cnt = folderCount(folder)
                                if cnt > 0 {
                                    Text("\(cnt)")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 2)
                                        .background(Color.secondary.opacity(0.14), in: Capsule())
                                }
                            }
                        }
                    }
                }

                Section("智能与同步") {
                    Button {
                        appState.showSettingsSheet = true
                    } label: {
                        HStack {
                            Label("AI 模型与自动规则", systemImage: "sparkles")
                            Spacer()
                            Text(appState.canUseAi ? "\(appState.aiConfig.provider.label) · \(appState.rules.count) 条规则" : "未配置")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Image(systemName: "chevron.right")
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                        }
                    }
                    .tint(.primary)

                    Button {
                        appState.showSettingsSheet = true
                    } label: {
                        HStack {
                            Label("iCloud Drive 跨端同步", systemImage: "icloud")
                            Spacer()
                            Text(appState.icloudConfig.enabled ? "已开启" : "未开启")
                                .font(.caption)
                                .foregroundStyle(appState.icloudConfig.enabled ? .green : .secondary)
                            Image(systemName: "chevron.right")
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                        }
                    }
                    .tint(.primary)

                    Button {
                        appState.showSettingsSheet = true
                    } label: {
                        HStack {
                            Label("全部设置", systemImage: "gearshape")
                            Spacer()
                            Image(systemName: "chevron.right")
                                .font(.caption2)
                                .foregroundStyle(.tertiary)
                        }
                    }
                    .tint(.primary)
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("邮箱")
            .navigationDestination(for: MailboxRoute.self) { route in
                switch route {
                case .account(let accountId):
                    EmailListView(scopedFolder: .inbox, scopedAccountId: accountId, embedsNavigationStack: false)
                case .folder(let filter):
                    EmailListView(scopedFolder: filter, scopedAccountId: nil, embedsNavigationStack: false)
                case .drafts:
                    DraftsListView()
                }
            }
            .navigationDestination(for: String.self) { emailId in
                if let email = appState.emails.first(where: { $0.id == emailId }) {
                    EmailDetailView(email: email)
                        .onAppear {
                            appState.markEmailReadIfNeeded(email)
                        }
                } else {
                    ContentUnavailableView("邮件不存在", systemImage: "envelope.open")
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        Haptics.medium()
                        Task { await appState.syncAllAccounts() }
                    } label: {
                        if appState.isSyncing {
                            ProgressView()
                        } else {
                            Image(systemName: "arrow.clockwise")
                        }
                    }
                    .disabled(appState.isSyncing)
                    .accessibilityLabel("同步全部邮箱")

                    Button {
                        Haptics.selection()
                        appState.showSettingsSheet = true
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("设置")
                }
            }
        }
    }

    private func folderCount(_ filter: MailFolderFilter) -> Int {
        appState.folderCounts[filter] ?? 0
    }

    private func statusColor(for account: Account) -> Color {
        if !account.hasPassword && !account.isDemo { return .orange }
        switch account.syncStatus {
        case .idle: return .green
        case .syncing: return .yellow
        case .partial: return .orange
        case .error: return .red
        }
    }
}

private struct DraftsListView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        Group {
            if appState.drafts.isEmpty {
                ContentUnavailableView {
                    Label("暂无草稿", systemImage: "doc.text")
                } description: {
                    Text("在写邮件页面点击「存草稿」，或关闭未发送邮件时选择保存即可在此查看")
                }
            } else {
                List {
                    ForEach(appState.drafts) { draft in
                        Button {
                            Haptics.light()
                            appState.composeContext = .init(draft: draft)
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                HStack {
                                    Text(draft.toAddresses.isEmpty ? "(未填写收件人)" : draft.toAddresses)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer()
                                    if !draft.attachments.isEmpty {
                                        Image(systemName: "paperclip")
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                    Text(DateFormatting.shortRelative(draft.updatedAt))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Text(draft.subject.isEmpty ? "(无主题)" : draft.subject)
                                    .font(.subheadline)
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                Text(draft.bodyText.isEmpty ? "（无正文内容）" : draft.bodyText)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                            }
                            .padding(.vertical, 3)
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                Haptics.medium()
                                appState.deleteDraft(id: draft.id)
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                        }
                    }
                }
                .listStyle(.plain)
            }
        }
        .navigationTitle("草稿箱")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    appState.composeContext = .init()
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .disabled(appState.activeAccounts.isEmpty)
                .accessibilityLabel("写新邮件")
            }
        }
    }
}
