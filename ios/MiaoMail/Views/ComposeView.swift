import SwiftUI

struct ComposeView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    let context: AppState.ComposeContext

    @State private var selectedAccountId: String = ""
    @State private var to: String = ""
    @State private var cc: String = ""
    @State private var subject: String = ""
    @State private var mailBody: String = ""
    @State private var tone: ReplyTone = .professional
    @State private var aiHint: String = ""
    @State private var showAiBar: Bool = false
    @State private var generatingAi: Bool = false
    @State private var sending: Bool = false
    @State private var errorMessage: String? = nil

    var body: some View {
        NavigationStack {
            Form {
                if !appState.activeAccounts.isEmpty {
                    Section {
                        Picker("发件账号", selection: $selectedAccountId) {
                            ForEach(appState.activeAccounts) { acc in
                                Text("\(acc.displayName) (\(acc.email))").tag(acc.id)
                            }
                        }
                    }
                }

                Section {
                    TextField("收件人（多个用逗号分隔）", text: $to)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("抄送（可选）", text: $cc)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("主题", text: $subject)
                }

                if context.replyTo != nil {
                    Section {
                        Toggle("显示 AI 帮写回复面板", isOn: $showAiBar)
                        if showAiBar {
                            Picker("语气风格", selection: $tone) {
                                ForEach(ReplyTone.allCases) { t in
                                    Text(t.label).tag(t)
                                }
                            }
                            .pickerStyle(.segmented)

                            TextField("补充要点（可选，如：同意下周三下午会议）", text: $aiHint)

                            Button {
                                Task { await generateReplyDraft() }
                            } label: {
                                HStack {
                                    if generatingAi {
                                        ProgressView()
                                    } else {
                                        Image(systemName: "wand.and.stars")
                                    }
                                    Text(generatingAi ? "AI 起草中…" : "生成回复草稿")
                                }
                            }
                            .disabled(generatingAi)
                        }
                    } header: {
                        Text("AI 帮写助手")
                    }
                }

                Section("邮件正文") {
                    TextEditor(text: $mailBody)
                        .frame(minHeight: 220)
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }
            }
            .navigationTitle(context.forwardOf != nil ? "转发邮件" : (context.replyTo != nil ? "回复邮件" : "写邮件"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(sending ? "发送中…" : "发送") {
                        Task { await submitSend() }
                    }
                    .disabled(sending || to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || selectedAccountId.isEmpty)
                }
            }
            .onAppear(perform: populateInitialValues)
        }
    }

    private func populateInitialValues() {
        if let reply = context.replyTo {
            selectedAccountId = reply.accountId
            let selfAddress = appState.activeAccounts.first(where: { $0.id == reply.accountId })?.email.lowercased() ?? ""
            to = reply.fromAddress
            if context.replyAll {
                // Keep everyone who was on the original mail (except ourselves).
                let others = mailboxAddresses(in: reply.toAddresses, excluding: selfAddress)
                if !others.isEmpty { to = ([reply.fromAddress] + others).joined(separator: ", ") }
                let ccOthers = mailboxAddresses(in: reply.ccAddresses, excluding: selfAddress)
                    .filter { $0.lowercased() != reply.fromAddress.lowercased() }
                if !ccOthers.isEmpty { cc = ccOthers.joined(separator: ", ") }
            }
            subject = reply.subject.lowercased().hasPrefix("re:") ? reply.subject : "Re: \(reply.subject)"
            let quoted = "\n\n---\n在 \(DateFormatting.fullDisplay(reply.date))，\(reply.senderDisplay) 写道：\n\(reply.textBody)"
            if let initial = context.initialBody, !initial.isEmpty {
                mailBody = initial + quoted
                showAiBar = true
            } else {
                mailBody = quoted
                showAiBar = context.autoAi
                if context.autoAi {
                    Task { await generateReplyDraft() }
                }
            }
        } else if let fwd = context.forwardOf {
            selectedAccountId = fwd.accountId
            subject = fwd.subject.lowercased().hasPrefix("fwd:") ? fwd.subject : "Fwd: \(fwd.subject)"
            mailBody = "\n\n---------- 转发邮件 ----------\n发件人：\(fwd.senderDisplay) <\(fwd.fromAddress)>\n主题：\(fwd.subject)\n\n\(fwd.textBody)"
        } else {
            selectedAccountId = appState.selectedAccountId ?? appState.activeAccounts.first?.id ?? ""
        }
    }

    /// Extracts bare addresses from a header value, dropping the given address and duplicates.
    private func mailboxAddresses(in raw: String, excluding excluded: String) -> [String] {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        var seen = Set<String>()
        return trimmed.split(separator: ",").compactMap { part -> String? in
            let item = part.trimmingCharacters(in: .whitespaces)
            var address = item
            if let open = item.lastIndex(of: "<"), let close = item.lastIndex(of: ">"), open < close {
                address = String(item[item.index(after: open)..<close]).trimmingCharacters(in: .whitespaces)
            }
            let lower = address.lowercased()
            guard lower.contains("@"), lower != excluded, !seen.contains(lower) else { return nil }
            seen.insert(lower)
            return item
        }
    }

    private func generateReplyDraft() async {
        guard let target = context.replyTo else { return }
        generatingAi = true
        errorMessage = nil
        defer { generatingAi = false }

        do {
            let drafted = try await AIService.draftReply(
                email: target,
                tone: tone,
                hint: aiHint,
                config: appState.aiConfig,
                apiKey: appState.currentAiApiKey()
            )
            subject = drafted.subject
            mailBody = "\(drafted.body)\n\n---\n\(target.textBody)"
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func submitSend() async {
        sending = true
        errorMessage = nil
        defer { sending = false }

        do {
            try await appState.sendEmail(
                accountId: selectedAccountId,
                to: to,
                cc: cc,
                subject: subject,
                body: mailBody,
                inReplyTo: context.replyTo?.messageId
            )
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
