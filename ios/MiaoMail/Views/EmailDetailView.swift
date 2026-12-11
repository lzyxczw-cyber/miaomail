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
    @State private var translateProgress: (done: Int, total: Int)? = nil
    @State private var viewMode: TranslationViewMode = .original
    @State private var sanitizedHtml: String = ""
    @State private var currentBodyHash: String = ""
    @State private var renderedTranslatedHtml: String = ""
    @State private var showPlainTranscript = false
    @State private var translateSeq: Int = 0

    enum TranslationViewMode: String, CaseIterable {
        case translated = "译文"
        case bilingual = "对照"
        case original = "原文"
    }

    private var targetLang: TranslateTargetLang {
        TranslateTargetLang(rawValue: targetLangRaw) ?? .zhCN
    }

    private var canUseHtml: Bool {
        !email.htmlBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !email.isSpam
    }

    private var activeHtmlCache: HtmlTranslationCache? {
        guard canUseHtml,
              let cache = translation?.html,
              !currentBodyHash.isEmpty,
              HTMLTranslationEngine.isCacheReusable(cache, bodyHash: currentBodyHash) else {
            return nil
        }
        return cache
    }

    private var showTranslatedHtml: Bool {
        canUseHtml && activeHtmlCache != nil && !renderedTranslatedHtml.isEmpty && viewMode != .original
    }

    private var showTextTranslation: Bool {
        !showTranslatedHtml && viewMode != .original && !(translation?.translatedBody ?? "").isEmpty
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
                            Haptics.light()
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

                // Translation Card (2-row header prevents squeezing language picker into vertical characters)
                if viewMode != .original && (translating || translation != nil) {
                    VStack(alignment: .leading, spacing: 12) {
                        // Row 1: Title + detected source lang + action icons
                        HStack(spacing: 10) {
                            Label("AI 翻译", systemImage: "character.bubble.fill")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(Color.accentColor)
                                .fixedSize()

                            if let src = translation?.detectedSourceLang, !src.isEmpty {
                                Text("\(src) →")
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 2)
                                    .background(Color.primary.opacity(0.06), in: Capsule())
                                    .fixedSize()
                            }

                            Spacer(minLength: 4)

                            if let tr = translation {
                                Button {
                                    Haptics.light()
                                    UIPasteboard.general.string = tr.translatedSubject.isEmpty
                                        ? tr.translatedBody
                                        : "\(tr.translatedSubject)\n\n\(tr.translatedBody)"
                                    appState.showToast("译文已复制")
                                } label: {
                                    Image(systemName: "doc.on.doc")
                                        .font(.footnote)
                                        .frame(width: 28, height: 28)
                                }
                                .accessibilityLabel("复制译文")
                            }

                            Button {
                                Haptics.light()
                                Task { await runTranslation(lang: targetLang, force: true) }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.footnote)
                                    .frame(width: 28, height: 28)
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
                                    .frame(width: 28, height: 28)
                            }
                            .accessibilityLabel("收起译文")
                        }

                        // Row 2: Unwrapped target language menu + segmented mode picker
                        HStack(spacing: 10) {
                            Menu {
                                ForEach(TranslateTargetLang.allCases) { lang in
                                    Button {
                                        if targetLangRaw != lang.rawValue {
                                            Haptics.selection()
                                            targetLangRaw = lang.rawValue
                                            Task { await runTranslation(lang: lang, force: false) }
                                        }
                                    } label: {
                                        if lang == targetLang {
                                            Label(lang.label, systemImage: "checkmark")
                                        } else {
                                            Text(lang.label)
                                        }
                                    }
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    Text(targetLang.label)
                                        .font(.caption.weight(.medium))
                                        .lineLimit(1)
                                    Image(systemName: "chevron.up.chevron.down")
                                        .font(.caption2)
                                }
                                .foregroundStyle(.primary)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 6)
                                .background(Color(.tertiarySystemGroupedBackground), in: Capsule())
                            }
                            .fixedSize(horizontal: true, vertical: false)

                            Picker("显示模式", selection: $viewMode) {
                                ForEach(TranslationViewMode.allCases, id: \.self) { mode in
                                    Text(mode.rawValue).tag(mode)
                                }
                            }
                            .pickerStyle(.segmented)
                            .onChange(of: viewMode) { _, _ in
                                Haptics.selection()
                                Task { await refreshRenderedTranslatedHtml() }
                            }
                        }

                        if translating {
                            HStack(spacing: 8) {
                                ProgressView()
                                    .controlSize(.small)
                                if let progress = translateProgress, progress.total > 0 {
                                    Text("正在分批翻译 HTML 正文…（\(progress.done)/\(progress.total)）")
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                } else {
                                    Text("正在翻译邮件内容…")
                                        .font(.footnote)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .padding(.vertical, 4)
                        }

                        if !translating, showTranslatedHtml, let cache = activeHtmlCache {
                            HStack(spacing: 8) {
                                Label("已在 HTML 内翻译 \(cache.segments.count) 段，排版与原邮件一致", systemImage: "checkmark.circle.fill")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                if cache.skipped > 0 {
                                    Text("· 跳过 \(cache.skipped) 段")
                                        .font(.caption2)
                                        .foregroundStyle(.tertiary)
                                }
                            }
                        }

                        if showTranslatedHtml, let tr = translation, !tr.translatedSubject.isEmpty, tr.translatedSubject != email.subject {
                            Text("译文主题：\(tr.translatedSubject)")
                                .font(.subheadline.weight(.semibold))
                                .textSelection(.enabled)
                        }

                        if showTextTranslation, let tr = translation {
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

                        if showTranslatedHtml, let tr = translation, !tr.translatedBody.isEmpty {
                            DisclosureGroup("查看纯文本译文", isExpanded: $showPlainTranscript) {
                                Text(tr.translatedBody)
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .lineSpacing(4)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.top, 6)
                            }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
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
                        Text("收到邮件的附件暂仅展示元数据；写邮件已支持添加并发送附件。")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .padding(14)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                }

                // Remote image privacy banner
                if hasRemoteImages && !email.isSpam && (!showTextTranslation) {
                    HStack(spacing: 8) {
                        Image(systemName: allowRemoteImages ? "photo.fill" : "eye.slash.fill")
                            .foregroundStyle(allowRemoteImages ? Color.accentColor : Color.secondary)
                        Text(allowRemoteImages ? "已加载远程图片" : "为防追踪，远程图片默认拦截")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(allowRemoteImages ? "隐藏图片" : "显示图片") {
                            Haptics.light()
                            allowRemoteImages.toggle()
                        }
                        .font(.caption.weight(.medium))
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 10))
                }

                // HTML Translated Body (preserves original tables/colors/styles; bilingual injects .mm-src notes)
                if showTranslatedHtml {
                    SafeHTMLWebView(
                        html: renderedTranslatedHtml,
                        allowRemoteImages: allowRemoteImages,
                        isPreSanitized: true,
                        dynamicHeight: $htmlHeight
                    )
                    .frame(height: htmlHeight)
                }

                // Original Body
                if viewMode == .original || (!showTranslatedHtml && (viewMode == .bilingual || translation == nil)) {
                    if viewMode == .bilingual && !showTranslatedHtml && translation != nil {
                        Text("原文内容")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }

                    if !email.htmlBody.isEmpty && !email.isSpam {
                        SafeHTMLWebView(
                            html: sanitizedHtml.isEmpty ? email.htmlBody : sanitizedHtml,
                            allowRemoteImages: allowRemoteImages,
                            isPreSanitized: !sanitizedHtml.isEmpty,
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
            .padding(.bottom, 76)
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .onChange(of: email.id) { _, newId in
            translateSeq += 1
            allowRemoteImages = false
            htmlHeight = 280
            translating = false
            translateProgress = nil
            viewMode = .original
            renderedTranslatedHtml = ""
            showPlainTranscript = false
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
            let traitsAndClean = await Task.detached(priority: .userInitiated) {
                let traits = Self.detectEmailTraits(subject: subject, textBody: textBody, htmlBody: htmlBody, snippet: snippet)
                let clean = htmlBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ? ""
                    : HTMLTranslationEngine.sanitizeEmailHTML(htmlBody)
                return (traits, clean)
            }.value
            hasRemoteImages = traitsAndClean.0.hasRemoteImages
            looksForeign = traitsAndClean.0.looksForeign
            sanitizedHtml = traitsAndClean.1
            if !traitsAndClean.1.isEmpty,
               let plan = await HTMLTranslationEngine.shared.plan(sanitizedBodyHtml: traitsAndClean.1, targetLang: targetLang) {
                currentBodyHash = plan.bodyHash
                await refreshRenderedTranslatedHtml()
            } else {
                currentBodyHash = ""
            }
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
                } else if let tr = translation, tr.targetLang == targetLang, (!canUseHtml || activeHtmlCache != nil) {
                    withAnimation(reduceMotion ? nil : .miaoSpring) {
                        viewMode = .translated
                    }
                    Task { await refreshRenderedTranslatedHtml() }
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

    private func refreshRenderedTranslatedHtml() async {
        guard viewMode != .original, let cache = activeHtmlCache, !sanitizedHtml.isEmpty else {
            renderedTranslatedHtml = ""
            return
        }
        let modeStr = (viewMode == .bilingual) ? "bilingual" : "translated"
        if let applied = await HTMLTranslationEngine.shared.apply(
            sanitizedBodyHtml: sanitizedHtml,
            segments: cache.segments,
            targetLang: targetLang,
            mode: modeStr
        ) {
            renderedTranslatedHtml = applied.html
        }
    }

    private func runTranslation(lang: TranslateTargetLang, force: Bool) async {
        translateSeq += 1
        let seq = translateSeq
        translating = true
        translateProgress = nil
        if viewMode == .original {
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                viewMode = .translated
            }
        }
        defer {
            if translateSeq == seq {
                translating = false
                translateProgress = nil
            }
        }

        let cleanBody: String
        if canUseHtml {
            if !sanitizedHtml.isEmpty {
                cleanBody = sanitizedHtml
            } else {
                cleanBody = HTMLTranslationEngine.sanitizeEmailHTML(email.htmlBody)
                sanitizedHtml = cleanBody
            }
        } else {
            cleanBody = ""
        }

        let plan: HtmlTranslationPlan? = cleanBody.isEmpty
            ? nil
            : await HTMLTranslationEngine.shared.plan(sanitizedBodyHtml: cleanBody, targetLang: lang)
        if let plan {
            currentBodyHash = plan.bodyHash
        }

        if translateSeq != seq { return }

        // 1) Check cache
        if !force, let cached = appState.cachedTranslation(emailId: email.id, targetLang: lang) {
            translation = cached
            let cacheMatches = plan.map { HTMLTranslationEngine.isCacheReusable(cached.html, bodyHash: $0.bodyHash) } ?? false
            if plan == nil || cacheMatches {
                await refreshRenderedTranslatedHtml()
                Haptics.success()
                return
            }
        }

        do {
            let subjectSource = email.subject.trimmingCharacters(in: .whitespacesAndNewlines)
            let includeSubject = !subjectSource.isEmpty && HTMLTranslationEngine.shouldTranslateText(subjectSource, targetLang: lang)
            var requestSegments: [(id: Int, source: String)] = []
            if includeSubject {
                requestSegments.append((id: 0, source: subjectSource))
            }
            if let plan {
                requestSegments.append(contentsOf: plan.segments)
            }

            // Plain-text email fallback
            guard let plan else {
                let res = try await appState.translateEmail(email, targetLang: lang, force: force)
                if translateSeq != seq { return }
                Haptics.success()
                withAnimation(reduceMotion ? nil : .miaoSpring) {
                    translation = res
                    if viewMode == .original { viewMode = .translated }
                }
                return
            }

            if requestSegments.isEmpty {
                appState.showToast(plan.skipped > 0 ? "正文已经是目标语言，无需翻译" : "这封邮件没有可翻译的文字")
                if translateSeq == seq { viewMode = .original }
                return
            }

            // 2) Batch HTML translation
            let apiKey = appState.currentAiApiKey()
            let batches = HTMLTranslationEngine.buildBatches(from: requestSegments)
            var collected: [(id: Int, text: String)] = []
            var detectedSource: String? = nil
            var failedBatches = 0
            var lastError: Error? = nil

            translateProgress = (0, batches.count)
            let fullContext = [subjectSource, plan.context].filter { !$0.isEmpty }.joined(separator: "\n")

            for (idx, batch) in batches.enumerated() {
                if translateSeq != seq { return }
                var response: (detectedSourceLang: String?, translations: [(id: Int, text: String)])? = nil
                for attempt in 0..<2 where response == nil {
                    do {
                        response = try await AIService.translateHtmlBatch(
                            targetLang: lang,
                            context: fullContext,
                            segments: batch,
                            config: appState.aiConfig,
                            apiKey: apiKey
                        )
                    } catch {
                        lastError = error
                        if attempt == 0 {
                            try? await Task.sleep(for: .milliseconds(400))
                        }
                    }
                }
                if translateSeq != seq { return }
                if let resp = response {
                    if detectedSource == nil { detectedSource = resp.detectedSourceLang }
                    collected.append(contentsOf: resp.translations)
                } else {
                    failedBatches += 1
                }
                translateProgress = (idx + 1, batches.count)
            }

            func fallbackPlainText(reason: Error?) async throws {
                do {
                    let fallback = try await appState.translateEmail(email, targetLang: lang, force: force)
                    if translateSeq != seq { return }
                    withAnimation(reduceMotion ? nil : .miaoSpring) {
                        translation = fallback
                        renderedTranslatedHtml = ""
                    }
                    appState.showToast("HTML 分段翻译失败，已自动回退为纯文本译文")
                } catch {
                    throw reason ?? error
                }
            }

            if collected.isEmpty {
                try await fallbackPlainText(reason: lastError)
                return
            }

            var transcript: [Int: String] = [:]
            for item in collected {
                let clean = item.text.trimmingCharacters(in: .whitespacesAndNewlines)
                if !clean.isEmpty { transcript[item.id] = clean }
            }

            let bodySegments: [HtmlTranslationSegment] = plan.segments.compactMap { seg in
                guard let target = transcript[seg.id], !target.isEmpty else { return nil }
                return HtmlTranslationSegment(id: seg.id, source: seg.source, target: target)
            }

            let applied = await HTMLTranslationEngine.shared.apply(
                sanitizedBodyHtml: cleanBody,
                segments: bodySegments,
                targetLang: lang,
                mode: (viewMode == .bilingual) ? "bilingual" : "translated"
            )

            if let applied, applied.applied == 0, applied.failed > 0 {
                try await fallbackPlainText(reason: lastError)
                return
            }

            if translateSeq != seq { return }

            let htmlCache = HtmlTranslationCache(
                version: HTMLTranslationEngine.version,
                htmlHash: plan.bodyHash,
                skipped: plan.skipped,
                truncated: plan.truncated,
                translatedSubject: transcript[0],
                segments: bodySegments
            )

            let result = EmailTranslationResult(
                emailId: email.id,
                targetLang: lang,
                detectedSourceLang: detectedSource,
                translatedSubject: transcript[0] ?? email.subject,
                translatedBody: (applied?.plainText.isEmpty == false ? applied?.plainText : nil) ?? plan.context,
                truncated: plan.truncated,
                translatedAt: DateFormatting.nowISO(),
                html: htmlCache
            )

            appState.saveTranslation(result)
            Haptics.success()
            withAnimation(reduceMotion ? nil : .miaoSpring) {
                translation = result
                renderedTranslatedHtml = applied?.html ?? ""
                if viewMode == .original { viewMode = .translated }
            }

            if failedBatches > 0 {
                appState.showToast("有 \(failedBatches)/\(batches.count) 批内容未能翻译，已保留原文")
            } else if bodySegments.count < plan.segments.count {
                appState.showToast("有 \(plan.segments.count - bodySegments.count) 段译文格式异常，已保留原文")
            }
        } catch {
            if translateSeq != seq { return }
            if translation == nil { viewMode = .original }
            appState.showToast(error.localizedDescription, isError: true)
        }
    }
}
