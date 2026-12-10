import SwiftUI

struct InboxChatView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState

    @State private var turns: [ChatTurn] = []
    @State private var input: String = ""
    @State private var asking: Bool = false

    private let suggestions = [
        "有哪些需要我尽快回复的邮件？",
        "总结一下最近的账单与付款通知",
        "关于发版或会议确认有什么要点？"
    ]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if turns.isEmpty {
                    ScrollView {
                        VStack(spacing: 16) {
                            Image(systemName: "bubble.left.and.text.bubble.right.fill")
                                .font(.system(size: 44))
                                .foregroundStyle(Color.accentColor)
                                .padding(.top, 36)

                            Text("向收件箱提问")
                                .font(.headline)

                            Text("AI 将基于本机已同步的邮件回答问题，不会把密码发送给模型。")
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .multilineTextAlignment(.center)
                                .padding(.horizontal, 24)

                            VStack(spacing: 8) {
                                ForEach(suggestions, id: \.self) { prompt in
                                    Button {
                                        input = prompt
                                        Task { await sendQuestion() }
                                    } label: {
                                        Text(prompt)
                                            .font(.subheadline)
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .padding(12)
                                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                                    }
                                    .tint(.primary)
                                }
                            }
                            .padding(.horizontal)
                        }
                    }
                } else {
                    ScrollViewReader { proxy in
                        ScrollView {
                            LazyVStack(alignment: .leading, spacing: 12) {
                                ForEach(turns) { turn in
                                    VStack(alignment: turn.role == .user ? .trailing : .leading, spacing: 6) {
                                        Text(turn.content)
                                            .font(.subheadline)
                                            .foregroundStyle(turn.role == .user ? .white : .primary)
                                            .padding(.horizontal, 14)
                                            .padding(.vertical, 10)
                                            .background(
                                                turn.role == .user
                                                    ? Color.accentColor
                                                    : Color(.secondarySystemGroupedBackground),
                                                in: RoundedRectangle(cornerRadius: 14)
                                            )
                                            .textSelection(.enabled)

                                        if !turn.referencedEmailIds.isEmpty {
                                            ScrollView(.horizontal, showsIndicators: false) {
                                                HStack(spacing: 6) {
                                                    ForEach(turn.referencedEmailIds, id: \.self) { emailId in
                                                        if let mail = appState.emails.first(where: { $0.id == emailId }) {
                                                            Button {
                                                                appState.openEmailFromNotification(id: mail.id)
                                                                dismiss()
                                                            } label: {
                                                                Label(mail.subject, systemImage: "envelope")
                                                                    .font(.caption)
                                                                    .lineLimit(1)
                                                                    .padding(.horizontal, 8)
                                                                    .padding(.vertical, 4)
                                                                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    .frame(maxWidth: .infinity, alignment: turn.role == .user ? .trailing : .leading)
                                    .id(turn.id)
                                }
                            }
                            .padding()
                        }
                        .onChange(of: turns.count) { _, _ in
                            if let lastId = turns.last?.id {
                                withAnimation { proxy.scrollTo(lastId, anchor: .bottom) }
                            }
                        }
                    }
                }

                Divider()

                HStack(spacing: 10) {
                    TextField("输入问题，例如：昨天谁找我确认过方案？", text: $input)
                        .textFieldStyle(.roundedBorder)
                        .submitLabel(.send)
                        .onSubmit {
                            Task { await sendQuestion() }
                        }

                    Button {
                        Task { await sendQuestion() }
                    } label: {
                        if asking {
                            ProgressView()
                        } else {
                            Image(systemName: "arrow.up.circle.fill")
                                .font(.title2)
                        }
                    }
                    .disabled(asking || input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding()
                .background(.bar)
            }
            .navigationTitle("AI 收件箱问答")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
    }

    private func sendQuestion() async {
        let q = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, !asking else { return }
        input = ""
        let history = turns
        turns.append(ChatTurn(role: .user, content: q))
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
            turns.append(ChatTurn(role: .assistant, content: reply.answer, referencedEmailIds: reply.referencedIds))
        } catch {
            turns.append(ChatTurn(role: .assistant, content: "请求失败：\(error.localizedDescription)"))
        }
    }
}
