import SwiftUI
import UIKit

struct EmailDetailView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let email: EmailMessage

    @State private var allowRemoteImages = false
    @State private var htmlHeight: CGFloat = 280
    @State private var insightsExpanded = true
    @State private var hasRemoteImages = false
    @State private var looksForeign = false
    @State private var barVisible = false

    @AppStorage("miaomail:translateLang") private var targetLangRaw: String = TranslateTargetLang.zhCN.rawValue
    @State private var translation: EmailTranslationResult? = nil
    @State private var translating = false
    @State private var viewMode: TranslationViewMode = .original

    enum TranslationViewMode: String, CaseIterable {
        case translated = "译文"
        case bilingual = "对照"
        case original = "原文"
    }

    private var targetLang: TranslateTargetLang {
        TranslateTargetLang(rawValue: targetLangRaw) ?? .zhCN
    }

    private var showForeignTranslateBanner: Bool {
        looksForeign && targetLang == .zhCN && translation == nil && !translating && !email.isSpam
    }

    nonisolated private static func detectEmailTraits(
        subject: String,
        textBody: String,
        htmlBody: String,
        snippet: String
    ) -> (hasRemoteImages: Bool, looksForeign: Bool) {
        let remote = htmlBody.range(of: "https?:", options: .regularExpression) != nil

        let bodySample: String
        if !textBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            bodySample = textBody
        } else if !htmlBody.isEmpty {
            bodySample = MIMEParser.htmlToPlainText(htmlBody)
        } else {
            bodySample = snippet
        }
        let sample = String((subject + " " + bodySample).prefix(600))
        var latinOrKanaOrHangul = 0
        var cjkHan = 0
        var totalLetters = 0

        for scalar in sample.unicodeScalars {
            let v = scalar.value
            if (0x4E00...0x9FFF).contains(v) || (0x3400...0x4DBF).contains(v) {
                cjkHan += 1
                totalLetters += 1
            } else if (0x0041...0x005A).contains(v) || (0x0061...0x007A).contains(v)
                || (0x00C0...0x024F).contains(v)
                || (0x3040...0x30FF).contains(v)
                || (0xAC00...0xD7AF).contains(v) {
                latinOrKanaOrHangul += 1
                totalLetters += 1
            }
        }
        let foreign: Bool
        if totalLetters >= 20 {
            let foreignRatio = Double(latinOrKanaOrHangul) / Double(totalLetters)
            let hanRatio = Double(cjkHan) / Double(totalLetters)
            foreign = foreignRatio > 0.40 && hanRatio < 0.15
        } else {
            foreign = false
        }
        return (remote, foreign)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if email.isSpam {
                    HStack(spacing: 10) {
                        Image(systemName: "exclamationmark.shield.fill")
                            .foregroundStyle(.orange)
                        Text("AI 已拦截 · \(email.spamReason ?? "垃圾邮件")")
                            .font(.footnote)
                        Spacer()
                        Button("恢复到收件箱") {
                            appState.restoreFromSpam(email)
                        }
                        .font(.footnote.weight(.medium))
                    }
                    .padding(12)
                    .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                }

                // Header
                VStack(alignment: .leading, spacing: 8) {
                    HStack(alignment: .top, spacing: 8) {
                        Text(email.subject)
                            .font(.title3.bold())
                            .textSelection(.enabled)
                        Spacer()
                        if let cat = email.aiCategory {
                            Text(cat.label)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(cat.color)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(cat.color.opacity(0.12), in: Capsule())
                        }
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text(email.senderDisplay)
                                .font(.subheadline.weight(.semibold))
                            if !email.fromAddress.isEmpty {
                                Text("<\(email.fromAddress)>")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        if !email.toAddresses.isEmpty {
                            Text("收件人：\(email.toAddresses)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        if !email.ccAddresses.isEmpty {
                            Text("抄送：\(email.ccAddresses)")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Text(DateFormatting.fullDisplay(email.date))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .textSelection(.enabled)
                }

                Divider()

                // Collapsible AI Insights Card
                if let summary = email.aiSummary, !summary.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Button {
                            Haptics.selection()
                            withAnimation(reduceMotion ? nil : .miaoSpring) {
                                insightsExpanded.toggle()
                            }
                        } label: {
                            HStack(spacing: 8) {
                                Label("AI 智能摘要", systemImage: "sparkles")
                                    .font(.footnote.weight(.semibold))
                                    .foregroundStyle(Color.accentColor)
                                Spacer()
                                if let prio = email.aiPriority {
                                    Text(prio.label)
                                        .font(.caption2.weight(.medium))
                                        .foregroundStyle(prio.color)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(prio.color.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                                }
                                if email.aiNeedsReply {
                                    Text("建议回复")
                                        .font(.caption2.weight(.medium))
                                        .foregroundStyle(.orange)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 4))
                                }
                                Image(systemName: "chevron.down")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(.secondary)
                                    .rotationEffect(.degrees(insightsExpanded ? 180 : 0))
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)

                        if insightsExpanded {
                            Text(summary)
                                .font(.subheadline)
                                .textSelection(.enabled)

                            if !email.aiActionItems.isEmpty {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("提取待办：")
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(.secondary)
                                    ForEach(email.aiActionItems, id: \.self) { item in
                                        let key = AppState.actionItemKey(emailId: email.id, item: item)
                                        let done = appState.completedActionKeys.contains(key)
                                        Button {
                                            if !done {
                                                Haptics.light()
                                            } else {
                                                Haptics.selection()
                                            }
                                            withAnimation(reduceMotion ? nil : .miaoSnappy) {
                                                appState.toggleActionItem(key: key)
                                            }
                                        } label: {
                                            HStack(alignment: .top, spacing: 8) {
                                                Image(systemName: done ? "checkmark.circle.fill" : "circle")
                                                    .font(.subheadline)
                                                    .foregroundStyle(done ? Color.green : Color.secondary)
                                                    .symbolEffect(.bounce, value: done)
                                                    .padding(.top, 1)
                                                Text(item)
                                                    .font(.footnote)
                                                    .strikethrough(done)
                                                    .foregroundStyle(done ? .secondary : .primary)
                                                    .multilineTextAlignment(.leading)
                                                Spacer()
                                            }
                                            .frame(minHeight: 28)
                                            .contentShape(Rectangle())
                                        }
                                        .buttonStyle(PressScaleButtonStyle(scale: 0.98))
                                    }
                                }
                            }
                        }
                    }
                    .padding(14)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                }

                // Auto-detected foreign language banner
                if showForeignTranslateBanner {
                    HStack(spacing: 10) {
                        Image(systemName: "character.bubble.fill")
                            .foregroundStyle(Color.accentColor)
                        Text("检测到外语邮件")
                            .font(.footnote.weight(.medium))
                        Spacer()
                        Button("一键翻译成简体中文") {
                            Haptics.light()
                            Task { await runTranslation(lang: .zhCN, force: false) }
                        }
                        .font(.footnote.weight(.semibold))
                    }
                    .padding(12)
                    .background(Color.accentColor.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }

                // Translation Card
                if viewMode != .original && (translating || translation != nil) {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(spacing: 8) {
                            Label("AI 翻译", systemImage: "character.bubble.fill")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(Color.accentColor)

                            if let src = translation?.detectedSourceLang, !src.isEmpty {
                                Text("\(src) →")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }

                            Picker("目标语言", selection: $targetLangRaw) {
                                ForEach(TranslateTargetLang.allCases) { lang in
                                    Text(lang.label).tag(lang.rawValue)
                                }
                            }
                            .pickerStyle(.menu)
                            .labelsHidden()
                            .onChange(of: targetLangRaw) { _, newValue in
                                Haptics.selection()
                                if let nextLang = TranslateTargetLang(rawValue: newValue) {
                                    Task { await runTranslation(lang: nextLang, force: false) }
                                }
                            }

                            Spacer()

                            if let tr = translation {
                                Button {
                                    Haptics.light()
                                    UIPasteboard.general.string = "\(tr.translatedSubject)\n\n\(tr.translatedBody)"
                                    appState.showToast("译文已复制")
                                } label: {
                                    Image(systemName: "doc.on.doc")
                                        .font(.footnote)
                                }
                                .accessibilityLabel("复制译文")
                            }

                            Button {
                                Haptics.light()
                                Task { await runTranslation(lang: targetLang, force: true) }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.footnote)
                            }
                            .disabled(translating)
                            .accessibilityLabel("重新翻译")

                            Button {
                                Haptics.selection()
                                withAnimation(reduceMotion ? nil : .miaoSpring) {
                                    viewMode = .original
                                }
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .foregroundStyle(.secondary)
                            }
                            .accessibilityLabel("收起译文")
                        }

                        Picker("显示模式", selection: $viewMode) {
                            ForEach(TranslationViewMode.allCases, id: \.self) { mode in
                                Text(mode.rawValue).tag(mode)
                            }
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: viewMode) { _, _ in
                            Haptics.selection()
                        }

                        if translating && translation == nil {
                            HStack(spacing: 8) {
                                ProgressView()
                                Text("正在翻译邮件内容…")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.vertical, 6)
                        } else if let tr = translation {
                            if !tr.translatedSubject.isEmpty && tr.translatedSubject != email.subject {
                                Text(tr.translatedSubject)
                                    .font(.headline)
                                    .textSelection(.enabled)
                                Divider()
                            }
                            Text(tr.translatedBody)
                                .font(.body)
                                .lineSpacing(4)
                                .textSelection(.enabled)
                            if tr.truncated {
                                Text("邮件正文较长，已翻译前 12,000 字。")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(14)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                    .transition(.opacity.combined(with: .move(edge: .top)))
                }

                // Attachments
                if let attachments = email.attachments, !attachments.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Label("附件 \(attachments.count)", systemImage: "paperclip")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                        ForEach(attachments) { item in
                            HStack(spacing: 10) {
                                Image(systemName: "doc.fill")
                                    .foregroundStyle(.secondary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.name)
                                        .font(.subheadline)
                                        .lineLimit(1)
                                    Text("\(item.mimeType) · \(item.displaySize)")
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                            }
                            .padding(.vertical, 2)
                        }
                        Text("当前版本仅展示附件信息，暂不支持下载与发送附件。")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .padding(14)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                }

                // Remote image privacy banner
                if hasRemoteImages && !email.isSpam && (viewMode != .translated || translation == nil) {
                    HStack(spacing: 8) {
                        Image(systemName: allowRemoteImages ? "photo.fill" : "eye.slash.fill")
                            .foregroundStyle(allowRemoteImages ? Color.accentColor : Color.secondary)
                        Text(allowRemoteImages ? "已加载远程图片" : "为防追踪，远程图片默认拦截")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(allowRemoteImages ? "隐藏图片" : "显示图片") {
                            allowRemoteImages.toggle()
                        }
                        .font(.caption.weight(.medium))
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10))
                }

                // Original Body
                if viewMode == .original || viewMode == .bilingual || translation == nil {
                    if viewMode == .bilingual && translation != nil {
                        Text("原文内容")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }

                    if !email.htmlBody.isEmpty && !email.isSpam {
                        SafeHTMLWebView(
                            html: email.htmlBody,
                            allowRemoteImages: allowRemoteImages,
                            dynamicHeight: $htmlHeight
                        )
                        .frame(height: htmlHeight)
                    } else {
                        Text(email.textBody.isEmpty ? (email.snippet.isEmpty ? "(无正文)" : email.snippet) : email.textBody)
                            .font(.body)
                            .lineSpacing(5)
                            .textSelection(.enabled)
                    }
                }
            }
            .frame(maxWidth: 680, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding()
            // Keep the bottom of the email readable above the floating AI action capsule.
            .padding(.bottom, 76)
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .onChange(of: email.id) { _, newId in
            allowRemoteImages = false
            htmlHeight = 280
            translating = false
            viewMode = .original
            translation = appState.cachedTranslation(emailId: newId, targetLang: targetLang)
        }
        .onAppear {
            translation = appState.cachedTranslation(emailId: email.id, targetLang: targetLang)
            if reduceMotion {
                barVisible = true
            } else {
                withAnimation(.miaoSpring.delay(0.05)) {
                    barVisible = true
                }
            }
        }
        .task(id: email.id) {
            let subject = email.subject
            let textBody = email.textBody
            let htmlBody = email.htmlBody
            let snippet = email.snippet
            let traits = await Task.detached(priority: .userInitiated) {
                Self.detectEmailTraits(subject: subject, textBody: textBody, htmlBody: htmlBody, snippet: snippet)
            }.value
            hasRemoteImages = traits.hasRemoteImages
            looksForeign = traits.looksForeign
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    Haptics.medium()
                    appState.updateEmailFlags(email, isStarred: !email.isStarred)
                } label: {
                    Image(systemName: email.isStarred ? "star.fill" : "star")
                        .foregroundStyle(email.isStarred ? .orange : .primary)
                        .symbolEffect(.bounce, value: email.isStarred)
                }
                .accessibilityLabel(email.isStarred ? "取消星标" : "加星标")

                Button {
                    Haptics.light()
                    appState.updateEmailFlags(email, isArchived: !email.isArchived)
                } label: {
                    Image(systemName: email.isArchived ? "archivebox.fill" : "archivebox")
                }
                .accessibilityLabel(email.isArchived ? "移回收件箱" : "归档")

                Button {
                    Haptics.medium()
                    appState.updateEmailFlags(email, isDeleted: !email.isDeleted)
                } label: {
                    Image(systemName: "trash")
                }
                .accessibilityLabel(email.isDeleted ? "从回收站恢复" : "移到回收站")

                Menu {
                    Button {
                        appState.composeContext = .init(replyTo: email, replyAll: true, autoAi: false)
                    } label: {
                        Label("全部回复", systemImage: "arrowshape.turn.up.left.2")
                    }
                    Button {
                        appState.composeContext = .init(forwardOf: email)
                    } label: {
                        Label("转发", systemImage: "arrowshape.turn.up.right")
                    }
                    Button {
                        appState.updateEmailFlags(email, isRead: !email.isRead)
                    } label: {
                        Label(email.isRead ? "标为未读" : "标为已读", systemImage: email.isRead ? "envelope.badge" : "envelope.open")
                    }
                    Button {
                        Task { await appState.triageEmail(email) }
                    } label: {
                        Label("重新 AI 分拣", systemImage: "sparkles")
                    }
                    .disabled(appState.detailBusy)
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
                .accessibilityLabel("更多操作")
            }
        }
        .safeAreaInset(edge: .bottom) {
            floatingAiActionBar
        }
    }

    private var floatingAiActionBar: some View {
        HStack(spacing: 8) {
            Button {
                Haptics.light()
                appState.quickReplyEmail = email
            } label: {
                Label("AI 帮写", systemImage: "wand.and.stars")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 40)
                    .background(Color.accentColor, in: Capsule())
            }
            .buttonStyle(PressScaleButtonStyle())

            Button {
                Haptics.light()
                if translating { return }
                if translation != nil && viewMode != .original {
                    withAnimation(reduceMotion ? nil : .miaoSpring) {
                        viewMode = .original
                    }
                } else if translation != nil && viewMode == .original {
                    withAnimation(reduceMotion ? nil : .miaoSpring) {
                        viewMode = .translated
                    }
                } else {
                    Task { await runTranslation(lang: targetLang, force: false) }
                }
            } label: {
                HStack(spacing: 5) {
                    if translating {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Image(systemName: viewMode != .original && translation != nil ? "character.bubble.fill" : "character.bubble")
                    }
                    Text(viewMode != .original && translation != nil ? "收起译文" : "翻译")
                        .font(.subheadline.weight(.medium))
                }
                .foregroundStyle(.primary)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
            }
            .buttonStyle(PressScaleButtonStyle())
            .accessibilityLabel("AI 翻译")

            Button {
                Haptics.light()
                appState.composeContext = .init(replyTo: email, replyAll: false, autoAi: false)
            } label: {
                Label("回复", systemImage: "arrowshape.turn.up.left")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.primary)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 40)
            }
            .buttonStyle(PressScaleButtonStyle())
        }
        .padding(6)
        .background(.ultraThinMaterial, in: Capsule())
        .overlay {
            Capsule()
                .strokeBorder(Color.primary.opacity(0.08), lineWidth: 0.5)
        }
        .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .offset(y: barVisible ? 0 : 20)
        .opacity(barVisible ? 1 : 0)
    }

    private func runTranslation(lang: TranslateTargetLang, force: Bool) async {
        translating = true
        if viewMode == .original {
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                viewMode = .translated
            }
        }
        defer { translating = false }

        do {
            let result = try await appState.translateEmail(email, targetLang: lang, force: force)
            Haptics.success()
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                translation = result
                if viewMode == .original { viewMode = .translated }
            }
        } catch {
            if translation == nil { viewMode = .original }
            appState.showToast(error.localizedDescription, isError: true)
        }
    }
}
