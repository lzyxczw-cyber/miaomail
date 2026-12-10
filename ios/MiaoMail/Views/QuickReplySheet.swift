import SwiftUI

struct QuickReplySheet: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let email: EmailMessage

    @State private var tone: ReplyTone = .professional
    @State private var customHint: String = ""
    @State private var draftSubject: String = ""
    @State private var draftBody: String = ""
    @State private var generating = false
    @State private var sending = false
    @State private var errorMessage: String? = nil

    private let intentChips: [(title: String, hint: String)] = [
        ("同意并确认", "明确同意对方的方案或时间安排，表示已收到并会按计划推进"),
        ("稍后详细回复", "礼貌告知已收到邮件，正在确认相关细节，稍后会给出完整答复"),
        ("礼貌婉拒", "感谢对方的邀请或提议，委婉说明目前无法配合或暂无需求")
    ]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("回复：\(email.senderDisplay)")
                            .font(.subheadline.weight(.semibold))
                        Text(email.subject)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))

                    if !appState.canUseAi {
                        VStack(alignment: .leading, spacing: 8) {
                            Label("尚未配置 AI 模型", systemImage: "key.fill")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.orange)
                            Text("请先在设置中添加支持 OpenAI / DeepSeek / 通义千问的 API Key。")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Button("前往设置") {
                                dismiss()
                                appState.showSettingsSheet = true
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.small)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(12)
                        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("快速选择回复意图")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)

                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(intentChips, id: \.title) { chip in
                                        Button {
                                            Haptics.selection()
                                            customHint = chip.hint
                                            Task { await generateDraft(hint: chip.hint) }
                                        } label: {
                                            Label(chip.title, systemImage: "wand.and.stars")
                                                .font(.subheadline)
                                                .padding(.horizontal, 12)
                                                .padding(.vertical, 8)
                                                .background(Color.accentColor.opacity(0.12), in: Capsule())
                                        }
                                        .buttonStyle(PressScaleButtonStyle())
                                        .disabled(generating)
                                    }
                                }
                            }
                        }

                        Picker("语气", selection: $tone) {
                            ForEach(ReplyTone.allCases) { t in
                                Text(t.label).tag(t)
                            }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: tone) { _, _ in
                            Haptics.selection()
                        }

                        HStack(spacing: 8) {
                            TextField("补充一句回复要点（可选）", text: $customHint)
                                .textFieldStyle(.roundedBorder)

                            Button {
                                Haptics.light()
                                Task { await generateDraft(hint: customHint) }
                            } label: {
                                if generating {
                                    ProgressView()
                                        .controlSize(.small)
                                } else {
                                    Text("生成")
                                }
                            }
                            .buttonStyle(.borderedProminent)
                            .disabled(generating)
                        }
                    }

                    if !draftBody.isEmpty || generating {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text("回复草稿（可编辑）")
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(.secondary)
                                Spacer()
                                if generating {
                                    ProgressView()
                                        .controlSize(.small)
                                }
                            }

                            TextEditor(text: $draftBody)
                                .font(.body)
                                .frame(minHeight: 150)
                                .padding(8)
                                .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                        }
                        .transition(.opacity.combined(with: .move(edge: .bottom)))
                    }

                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }

                    HStack(spacing: 10) {
                        Button {
                            let bodyToCarry = draftBody
                            dismiss()
                            appState.composeContext = .init(
                                replyTo: email,
                                replyAll: false,
                                autoAi: bodyToCarry.isEmpty && appState.canUseAi,
                                initialBody: bodyToCarry.isEmpty ? nil : bodyToCarry
                            )
                        } label: {
                            Label("展开完整编辑", systemImage: "arrow.up.left.and.arrow.down.right")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                        .frame(minHeight: 44)

                        Button {
                            Task { await sendNow() }
                        } label: {
                            if sending {
                                ProgressView()
                                    .frame(maxWidth: .infinity)
                            } else {
                                Label("直接发送", systemImage: "paperplane.fill")
                                    .frame(maxWidth: .infinity)
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .frame(minHeight: 44)
                        .disabled(sending || draftBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(16)
            }
            .navigationTitle("AI 帮写回复")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("关闭") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func generateDraft(hint: String) async {
        generating = true
        errorMessage = nil
        defer { generating = false }

        do {
            let drafted = try await AIService.draftReply(
                email: email,
                tone: tone,
                hint: hint,
                config: appState.aiConfig,
                apiKey: appState.currentAiApiKey()
            )
            draftSubject = drafted.subject
            Haptics.success()
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                draftBody = drafted.body
            }
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }

    private func sendNow() async {
        sending = true
        errorMessage = nil
        defer { sending = false }

        let finalSubject = draftSubject.isEmpty
            ? (email.subject.lowercased().hasPrefix("re:") ? email.subject : "Re: \(email.subject)")
            : draftSubject
        let quoted = "\n\n---\n在 \(DateFormatting.fullDisplay(email.date))，\(email.senderDisplay) 写道：\n\(email.textBody)"
        do {
            try await appState.sendEmail(
                accountId: email.accountId,
                to: email.fromAddress,
                cc: "",
                subject: finalSubject,
                body: draftBody + quoted,
                inReplyTo: email.messageId
            )
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
