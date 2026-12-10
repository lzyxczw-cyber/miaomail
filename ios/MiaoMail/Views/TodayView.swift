import SwiftUI

struct TodayView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showQuietSection = false

    private var greetingTitle: String {
        let hour = Calendar.current.component(.hour, from: Date())
        switch hour {
        case 5..<12: return "上午好"
        case 12..<18: return "下午好"
        default: return "晚上好"
        }
    }

    private var dateSubtitle: String {
        DateFormatting.todayHeaderString()
    }

    private var briefSummaryText: String {
        let replyCount = appState.todayNeedsReplyEmails.count
        let highCount = appState.todayHighPriorityEmails.count
        let todoCount = appState.allActionItems.filter { !$0.isCompleted }.count
        let unreadCount = appState.totalInboxUnreadCount

        if unreadCount == 0 && replyCount == 0 && todoCount == 0 {
            return "收件箱状态清爽，目前没有待处理的紧急邮件或待办。"
        }
        var segments: [String] = []
        if replyCount > 0 { segments.append("\(replyCount) 封需要你回复") }
        if highCount > 0 { segments.append("\(highCount) 封高优先级") }
        if todoCount > 0 { segments.append("\(todoCount) 项待办") }
        if segments.isEmpty {
            return "共有 \(unreadCount) 封未读邮件等待查阅。"
        }
        return "今日建议重点关注：" + segments.joined(separator: " · ") + "。"
    }

    var body: some View {
        NavigationStack {
            Group {
                if appState.activeAccounts.isEmpty && appState.emails.isEmpty {
                    welcomeOnboarding
                } else {
                    briefScrollView
                }
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("今日")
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
                    .accessibilityLabel("同步邮件")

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

    private var welcomeOnboarding: some View {
        ScrollView {
            VStack(spacing: 20) {
                Image(systemName: "sparkles.rectangle.stack.fill")
                    .font(.system(size: 56))
                    .foregroundStyle(Color.accentColor)
                    .padding(.top, 48)

                Text("欢迎使用喵邮")
                    .font(.title2.bold())

                Text("以 AI 为中心的智能邮箱管家：自动提炼每日简报、待回复与待办清单，还支持跨端 iCloud 配置同步与多语言实时翻译。")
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
            .frame(maxWidth: 680)
            .frame(maxWidth: .infinity)
            .padding()
        }
    }

    private var briefScrollView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                heroBriefCard

                if !appState.todayNeedsReplyEmails.isEmpty {
                    needsReplySection
                }

                if !appState.allActionItems.isEmpty {
                    actionItemsSection
                }

                if !appState.quietArchivedEmails.isEmpty {
                    quietSummarySection
                }

                if appState.todayNeedsReplyEmails.isEmpty && appState.allActionItems.isEmpty {
                    allClearCard
                }
            }
            .frame(maxWidth: 680, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .refreshable {
            await appState.syncAllAccounts()
        }
    }

    private var heroBriefCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(dateSubtitle)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                    Text("\(greetingTitle)，这是今日邮箱简报")
                        .font(.title3.bold())
                }
                Spacer()
                Image(systemName: "sparkles")
                    .font(.title3)
                    .foregroundStyle(Color.accentColor)
                    .padding(8)
                    .background(Color.accentColor.opacity(0.12), in: Circle())
            }

            Text(briefSummaryText)
                .font(.subheadline)
                .foregroundStyle(.secondary)

            HStack(spacing: 10) {
                kpiPill(
                    title: "待回复",
                    count: appState.todayNeedsReplyEmails.count,
                    tint: .orange
                ) {
                    appState.openInboxWithFilter(.needsReply)
                }

                kpiPill(
                    title: "高优先级",
                    count: appState.todayHighPriorityEmails.count,
                    tint: .red
                ) {
                    appState.openInboxWithFilter(.category(.important))
                }

                kpiPill(
                    title: "未读",
                    count: appState.totalInboxUnreadCount,
                    tint: Color.accentColor
                ) {
                    appState.openInboxWithFilter(.unread)
                }
            }

            if !appState.canUseAi {
                HStack(spacing: 8) {
                    Image(systemName: "key.fill")
                        .font(.caption)
                        .foregroundStyle(.orange)
                    Text("配置 AI 模型后可自动生成摘要、待办与翻译")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("去设置") {
                        appState.showSettingsSheet = true
                    }
                    .font(.caption.weight(.semibold))
                }
                .padding(10)
                .background(Color(.tertiarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10))
            } else if appState.untriagedInboxCount > 0 {
                Button {
                    Haptics.medium()
                    Task { await appState.triageInboxBatch() }
                } label: {
                    HStack(spacing: 6) {
                        if appState.isTriaging {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Image(systemName: "wand.and.stars")
                        }
                        Text(appState.isTriaging ? "正在 AI 分拣…" : "AI 分拣 \(appState.untriagedInboxCount) 封新邮件")
                            .font(.subheadline.weight(.medium))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                }
                .buttonStyle(.borderedProminent)
                .disabled(appState.isTriaging)
            }
        }
        .padding(16)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
    }

    private func kpiPill(title: String, count: Int, tint: Color, action: @escaping () -> Void) -> some View {
        Button {
            Haptics.light()
            action()
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(count)")
                    .font(.title3.bold().monospacedDigit())
                    .foregroundStyle(count > 0 ? tint : .secondary)
                    .contentTransition(.numericText())
                    .animation(reduceMotion ? nil : .miaoSnappy, value: count)
                Text(title)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Color(.tertiarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(PressScaleButtonStyle())
        .frame(minHeight: 44)
    }

    private var needsReplySection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("需要你回复", systemImage: "arrowshape.turn.up.left.fill")
                    .font(.headline)
                    .foregroundStyle(.primary)
                Spacer()
                if appState.todayNeedsReplyEmails.count > 3 {
                    Button("查看全部 \(appState.todayNeedsReplyEmails.count)") {
                        appState.openInboxWithFilter(.needsReply)
                    }
                    .font(.subheadline)
                }
            }

            ForEach(appState.todayNeedsReplyEmails.prefix(4)) { mail in
                VStack(alignment: .leading, spacing: 10) {
                    NavigationLink(value: mail.id) {
                        VStack(alignment: .leading, spacing: 6) {
                            HStack(spacing: 6) {
                                if !mail.isRead {
                                    Circle()
                                        .fill(Color.accentColor)
                                        .frame(width: 8, height: 8)
                                }
                                Text(mail.senderDisplay)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                                Spacer()
                                Text(DateFormatting.shortRelative(mail.date))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }

                            Text(mail.subject)
                                .font(.body.weight(.medium))
                                .foregroundStyle(.primary)
                                .lineLimit(1)

                            Text(mail.aiSummary ?? (mail.snippet.isEmpty ? "（无正文预览）" : mail.snippet))
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .lineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.plain)

                    HStack(spacing: 10) {
                        Button {
                            Haptics.light()
                            appState.quickReplyEmail = mail
                        } label: {
                            Label("AI 帮写回复", systemImage: "wand.and.stars")
                                .font(.subheadline.weight(.medium))
                                .frame(minHeight: 32)
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)

                        NavigationLink(value: mail.id) {
                            Text("查看原邮件")
                                .font(.subheadline)
                                .frame(minHeight: 32)
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)

                        Spacer()
                    }
                }
                .padding(14)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
            }
        }
    }

    private var actionItemsSection: some View {
        let incompleteCount = appState.allActionItems.filter { !$0.isCompleted }.count
        return VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("AI 提取的待办清单", systemImage: "checklist")
                    .font(.headline)
                Spacer()
                Text("\(incompleteCount) 项待完成")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            VStack(spacing: 0) {
                ForEach(Array(appState.allActionItems.prefix(8).enumerated()), id: \.element.id) { idx, entry in
                    if idx > 0 {
                        Divider().padding(.leading, 44)
                    }
                    HStack(alignment: .top, spacing: 12) {
                        Button {
                            if !entry.isCompleted {
                                Haptics.light()
                            } else {
                                Haptics.selection()
                            }
                            withAnimation(reduceMotion ? nil : .miaoSnappy) {
                                appState.toggleActionItem(key: entry.id)
                            }
                        } label: {
                            Image(systemName: entry.isCompleted ? "checkmark.circle.fill" : "circle")
                                .font(.title3)
                                .foregroundStyle(entry.isCompleted ? Color.green : Color.secondary)
                                .symbolEffect(.bounce, value: entry.isCompleted)
                                .frame(width: 28, height: 28)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(PressScaleButtonStyle(scale: 0.90))
                        .accessibilityLabel(entry.isCompleted ? "标为未完成" : "标为已完成")

                        NavigationLink(value: entry.emailId) {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(entry.text)
                                    .font(.subheadline)
                                    .strikethrough(entry.isCompleted)
                                    .foregroundStyle(entry.isCompleted ? .secondary : .primary)
                                    .multilineTextAlignment(.leading)

                                Text("\(entry.sender) · \(entry.subject)")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(minHeight: 44)
                }
            }
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
        }
    }

    private var quietSummarySection: some View {
        let quiet = appState.quietArchivedEmails
        return VStack(alignment: .leading, spacing: 10) {
            Button {
                Haptics.selection()
                withAnimation(reduceMotion ? nil : .miaoSpring) {
                    showQuietSection.toggle()
                }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "tray.and.arrow.down.fill")
                        .foregroundStyle(.secondary)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("AI 已静默收纳 \(quiet.count) 封低干扰邮件")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.primary)
                        Text("包含通知、账单提醒、订阅与已归档邮件")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(showQuietSection ? 180 : 0))
                }
                .padding(14)
                .frame(minHeight: 44)
                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
            }
            .buttonStyle(PressScaleButtonStyle(scale: 0.98))

            if showQuietSection {
                VStack(spacing: 8) {
                    ForEach(quiet.prefix(3)) { mail in
                        NavigationLink(value: mail.id) {
                            HStack(spacing: 10) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(mail.senderDisplay)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(.primary)
                                    Text(mail.aiSummary ?? mail.subject)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.caption2)
                                    .foregroundStyle(.tertiary)
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                    }

                    Button("在收件箱中查看通知与订阅") {
                        Haptics.light()
                        appState.openInboxWithFilter(.category(.notification))
                    }
                    .font(.footnote.weight(.medium))
                    .frame(maxWidth: .infinity, alignment: .trailing)
                }
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    private var allClearCard: some View {
        VStack(spacing: 12) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 36))
                .foregroundStyle(.green)

            Text("重点邮件已清空")
                .font(.headline)

            Text("暂无需要立即回复或处理的待办事项，也可以直接问喵助手最近发生了什么。")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)

            Button {
                appState.askAssistant("总结一下最近的邮件动态和账单通知")
            } label: {
                Label("问问喵助手", systemImage: "bubble.left.and.text.bubble.right.fill")
            }
            .buttonStyle(.bordered)
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(20)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 16))
    }
}
