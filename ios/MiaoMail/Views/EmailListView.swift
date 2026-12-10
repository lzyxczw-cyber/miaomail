import SwiftUI

struct EmailListView: View {
    @EnvironmentObject private var appState: AppState

    private var navigationTitleText: String {
        if let accId = appState.selectedAccountId,
           let account = appState.activeAccounts.first(where: { $0.id == accId }) {
            return account.displayName
        }
        return appState.selectedFolder.title
    }

    var body: some View {
        Group {
            if appState.activeAccounts.isEmpty && appState.emails.isEmpty {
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
            } else if appState.visibleEmails.isEmpty {
                ScrollView {
                    ContentUnavailableView {
                        Label(appState.searchText.isEmpty ? "暂无邮件" : "未找到匹配邮件", systemImage: "tray")
                    } description: {
                        Text(appState.searchText.isEmpty ? "下拉即可同步最新邮件" : "搜索仅覆盖本机已同步的邮件内容")
                    } actions: {
                        if appState.searchText.isEmpty {
                            Button {
                                Task {
                                    if let accId = appState.selectedAccountId {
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
                    if let accId = appState.selectedAccountId {
                        await appState.syncAccount(id: accId)
                    } else {
                        await appState.syncAllAccounts()
                    }
                }
            } else {
                List(selection: $appState.selectedEmailId) {
                    ForEach(appState.visibleEmails) { email in
                        NavigationLink(value: email.id) {
                            EmailRowView(email: email)
                        }
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            Button {
                                appState.updateEmailFlags(email, isRead: !email.isRead)
                            } label: {
                                Label(email.isRead ? "标为未读" : "标为已读", systemImage: email.isRead ? "envelope.badge" : "envelope.open")
                            }
                            .tint(.blue)
                        }
                        .swipeActions(edge: .trailing) {
                            Button(role: .destructive) {
                                appState.updateEmailFlags(email, isDeleted: true)
                            } label: {
                                Label("删除", systemImage: "trash")
                            }

                            Button {
                                appState.updateEmailFlags(email, isArchived: !email.isArchived)
                            } label: {
                                Label(email.isArchived ? "移回收件箱" : "归档", systemImage: "archivebox")
                            }
                            .tint(.indigo)

                            Button {
                                appState.updateEmailFlags(email, isStarred: !email.isStarred)
                            } label: {
                                Label(email.isStarred ? "取消星标" : "星标", systemImage: "star.fill")
                            }
                            .tint(.orange)
                        }
                    }
                }
                .listStyle(.plain)
                // Reserve room for the floating bottom toolbar of the sidebar column.
                .contentMargins(.bottom, 64, for: .scrollContent)
                .refreshable {
                    if let accId = appState.selectedAccountId {
                        await appState.syncAccount(id: accId)
                    } else {
                        await appState.syncAllAccounts()
                    }
                }
            }
        }
        .navigationTitle(navigationTitleText)
        .searchable(text: $appState.searchText, prompt: "搜索主题、发件人或 AI 摘要")
        .onChange(of: appState.selectedEmailId) { _, newId in
            if let newId, let found = appState.emails.first(where: { $0.id == newId }) {
                appState.markEmailReadIfNeeded(found)
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    appState.unreadOnly.toggle()
                } label: {
                    Image(systemName: appState.unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                }
                .accessibilityLabel("仅看未读")

                if appState.canUseAi {
                    Button {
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
                    Text("紧急")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.red)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 1)
                        .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                }

                Spacer(minLength: 4)

                if email.isStarred {
                    Image(systemName: "star.fill")
                        .font(.caption2)
                        .foregroundStyle(.orange)
                }

                Text(DateFormatting.shortRelative(email.date))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 6) {
                Text(email.subject)
                    .font(.subheadline.weight(email.isRead ? .regular : .semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)

                Spacer()

                if let category = email.aiCategory {
                    Text(category.label)
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(category.color)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(category.color.opacity(0.12), in: Capsule())
                }
            }

            Text(email.aiSummary ?? (email.snippet.isEmpty ? "（无正文预览）" : email.snippet))
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
        }
        .padding(.vertical, 3)
    }
}
