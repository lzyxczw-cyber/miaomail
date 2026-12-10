import SwiftUI

struct SidebarView: View {
    @EnvironmentObject private var appState: AppState
    @State private var pendingDelete: Account?

    private let primaryFolders: [MailFolderFilter] = [
        .inbox, .unread, .starred, .needsReply, .sent, .archive, .spam, .trash
    ]

    var body: some View {
        List(selection: $appState.sidebarSelection) {
            Section("文件夹") {
                ForEach(primaryFolders) { folder in
                    NavigationLink(value: SidebarDestination.folder(folder)) {
                        HStack {
                            Label(folder.title, systemImage: folder.systemImage)
                            Spacer()
                            let cnt = appState.count(for: folder)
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

            Section("AI 智能分类") {
                ForEach(AiCategory.allCases) { category in
                    let filter = MailFolderFilter.category(category)
                    NavigationLink(value: SidebarDestination.folder(filter)) {
                        HStack {
                            Label {
                                Text(category.label)
                            } icon: {
                                Image(systemName: category.systemImage)
                                    .foregroundStyle(category.color)
                            }
                            Spacer()
                            let cnt = appState.count(for: filter)
                            if cnt > 0 {
                                Text("\(cnt)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            }

            Section {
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
                        NavigationLink(value: SidebarDestination.account(account.id)) {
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
            } header: {
                Text("邮箱账号")
            }
        }
        .listStyle(.insetGrouped)
        // Keeps the last rows tappable under the floating 同步/写邮件 bar.
        .contentMargins(.bottom, 72, for: .scrollContent)
        .navigationTitle("喵邮")
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    appState.showChatSheet = true
                } label: {
                    Image(systemName: "bubble.left.and.text.bubble.right")
                }
                .accessibilityLabel("AI 收件箱问答")

                Button {
                    appState.showSettingsSheet = true
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("设置")
            }

            ToolbarItem(placement: .bottomBar) {
                HStack {
                    Button {
                        Task { await appState.syncAllAccounts() }
                    } label: {
                        Label(appState.isSyncing ? "同步中…" : "同步", systemImage: "arrow.clockwise")
                    }
                    .disabled(appState.isSyncing)

                    Spacer()

                    Button {
                        appState.composeContext = .init()
                    } label: {
                        Label("写邮件", systemImage: "square.and.pencil")
                    }
                    .disabled(appState.activeAccounts.isEmpty)
                }
            }
        }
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
