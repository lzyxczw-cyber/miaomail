import SwiftUI

struct InboxChatView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var input: String = ""
    @State private var asking: Bool = false

    private let quickCards: [(title: String, prompt: String, icon: String, tint: Color)] = [
        ("待回复汇总", "有哪些需要我尽快回复的邮件？", "arrowshape.turn.up.left.fill", .orange),
        ("账单与付款", "总结一下最近的账单与付款通知", "creditcard.fill", .green),
        ("会议与发版", "关于发版或会议确认有什么要点？", "calendar.badge.clock", .blue),
        ("重要邮件速览", "总结最近 3 天最重要的几封邮件", "sparkles", .purple)
    ]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if !appState.canUseAi {
                    aiMissingBanner
                }

                if appState.chatTurns.isEmpty {
                    emptyAssistantState
                } else {
                    chatScrollView
                }

                Divider()

                inputBar
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("喵助手")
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
                if !appState.chatTurns.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("清空") {
                            Haptics.medium()
                            withAnimation(reduceMotion ? nil : .miaoSpring) {
                                appState.chatTurns.removeAll()
                            }
                        }
                        .disabled(asking)
                    }
                }
            }
            .onAppear {
                consumePendingPrompt()
            }
            .onChange(of: appState.pendingAssistantPrompt) { _, _ in
                consumePendingPrompt()
            }
        }
    }

    private var aiMissingBanner: some View {
        HStack(spacing: 8) {
            Image(systemName: "key.fill")
                .foregroundStyle(.orange)
            Text("配置 AI 模型后可向收件箱提问")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Button("去设置") {
                appState.showSettingsSheet = true
            }
            .font(.caption.weight(.semibold))
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(Color(.secondarySystemGroupedBackground))
    }

    private var emptyAssistantState: some View {
        ScrollView {
            VStack(spacing: 20) {
                VStack(spacing: 10) {
                    Image(systemName: "bubble.left.and.text.bubble.right.fill")
                        .font(.system(size: 44))
                        .foregroundStyle(Color.accentColor)
                        .padding(.top, 28)

                    Text("向你的收件箱提问")
                        .font(.title3.bold())

                    Text("喵助手仅读取本机已同步的邮件内容生成回答，绝不上传密码与钥匙串授权码。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                }

                LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
                    ForEach(quickCards, id: \.title) { card in
                        Button {
                            Haptics.light()
                            input = card.prompt
                            Task { await sendQuestion() }
                        } label: {
                            VStack(alignment: .leading, spacing: 8) {
                                Image(systemName: card.icon)
                                    .font(.title3)
                                    .foregroundStyle(card.tint)
                                Text(card.title)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(.primary)
                                Text(card.prompt)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                                    .multilineTextAlignment(.leading)
                            }
                            .frame(maxWidth: .infinity, minHeight: 96, alignment: .topLeading)
                            .padding(12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 14))
                        }
                        .buttonStyle(PressScaleButtonStyle())
                        .disabled(asking)
                    }
                }
                .padding(.horizontal, 16)
            }
            .frame(maxWidth: 680)
            .frame(maxWidth: .infinity)
            .padding(.bottom, 24)
        }
    }

    private var chatScrollView: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    ForEach(appState.chatTurns) { turn in
                        VStack(alignment: turn.role == .user ? .trailing : .leading, spacing: 8) {
                            Text(turn.content)
                                .font(.body)
                                .foregroundStyle(turn.role == .user ? .white : .primary)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .background(
                                    turn.role == .user
                                        ? Color.accentColor
                                        : Color(.secondarySystemGroupedBackground),
                                    in: RoundedRectangle(cornerRadius: 16)
                                )
                                .textSelection(.enabled)

                            if !turn.referencedEmailIds.isEmpty {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("引用邮件")
                                        .font(.caption2.weight(.medium))
                                        .foregroundStyle(.secondary)
                                    ForEach(turn.referencedEmailIds, id: \.self) { emailId in
                                        if let mail = appState.emails.first(where: { $0.id == emailId }) {
                                            NavigationLink(value: mail.id) {
                                                HStack(spacing: 10) {
                                                    Image(systemName: "envelope.fill")
                                                        .font(.footnote)
                                                        .foregroundStyle(Color.accentColor)
                                                    VStack(alignment: .leading, spacing: 2) {
                                                        Text(mail.senderDisplay)
                                                            .font(.caption.weight(.semibold))
                                                            .foregroundStyle(.primary)
                                                            .lineLimit(1)
                                                        Text(mail.aiSummary ?? mail.subject)
                                                            .font(.caption2)
                                                            .foregroundStyle(.secondary)
                                                            .lineLimit(1)
                                                    }
                                                    Spacer()
                                                    Image(systemName: "chevron.right")
                                                        .font(.caption2)
                                                        .foregroundStyle(.tertiary)
                                                }
                                                .padding(10)
                                                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                                            }
                                            .buttonStyle(.plain)
                                        }
                                    }
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: turn.role == .user ? .trailing : .leading)
                        .id(turn.id)
                        .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
                    }

                    if asking {
                        HStack(spacing: 8) {
                            ProgressView()
                                .controlSize(.small)
                            Text("喵助手正在翻阅邮件…")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 4)
                    }
                }
                .frame(maxWidth: 680, alignment: .leading)
                .frame(maxWidth: .infinity)
                .padding()
            }
            .onChange(of: appState.chatTurns.count) { _, _ in
                if let lastId = appState.chatTurns.last?.id {
                    if reduceMotion {
                        proxy.scrollTo(lastId, anchor: .bottom)
                    } else {
                        withAnimation { proxy.scrollTo(lastId, anchor: .bottom) }
                    }
                }
            }
        }
    }

    private var inputBar: some View {
        HStack(spacing: 10) {
            TextField("输入问题，例如：昨天谁找我确认过方案？", text: $input)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Color(.secondarySystemGroupedBackground), in: Capsule())
                .submitLabel(.send)
                .onSubmit {
                    Task { await sendQuestion() }
                }

            Button {
                Task { await sendQuestion() }
            } label: {
                if asking {
                    ProgressView()
                        .frame(width: 34, height: 34)
                } else {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 32))
                }
            }
            .frame(minWidth: 44, minHeight: 44)
            .disabled(asking || input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityLabel("发送问题")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .background(.bar)
    }

    private func consumePendingPrompt() {
        guard let prompt = appState.pendingAssistantPrompt else { return }
        appState.pendingAssistantPrompt = nil
        input = prompt
        Task { await sendQuestion() }
    }

    private func sendQuestion() async {
        let q = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !asking else { return }
        Haptics.light()
        input = ""
        let history = appState.chatTurns
        withAnimation(reduceMotion ? nil : .miaoSpring) {
            appState.chatTurns.append(ChatTurn(role: .user, content: q))
        }
        asking = true
        defer { asking = false }

        do {
            let reply = try await AIService.chatWithInbox(
                question: q,
                history: history,
                emails: appState.emails,
                config: appState.aiConfig,
                apiKey: appState.currentAiApiKey()
            )
            Haptics.soft()
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                appState.chatTurns.append(
                    ChatTurn(role: .assistant, content: reply.answer, referencedEmailIds: reply.referencedIds)
                )
            }
        } catch {
            Haptics.error()
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                appState.chatTurns.append(
                    ChatTurn(role: .assistant, content: "请求失败：\(error.localizedDescription)")
                )
            }
        }
    }
}
