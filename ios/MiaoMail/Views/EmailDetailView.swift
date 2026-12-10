import SwiftUI
import UIKit

struct EmailDetailView: View {
    @EnvironmentObject private var appState: AppState
    let email: EmailMessage

    @State private var allowRemoteImages = false
    @State private var htmlHeight: CGFloat = 280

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

    private var hasRemoteImages: Bool {
        email.htmlBody.range(of: "https?:", options: .regularExpression) != nil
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

                // AI Summary Card
                if let summary = email.aiSummary, !summary.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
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
                        }

                        Text(summary)
                            .font(.subheadline)
                            .textSelection(.enabled)

                        if !email.aiActionItems.isEmpty {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("提取待办：")
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(.secondary)
                                ForEach(email.aiActionItems, id: \.self) { item in
                                    HStack(alignment: .top, spacing: 6) {
                                        Image(systemName: "checkmark.circle.fill")
                                            .font(.caption)
                                            .foregroundStyle(.green)
                                            .padding(.top, 2)
                                        Text(item)
                                            .font(.footnote)
                                    }
                                }
                            }
                        }
                    }
                    .padding(14)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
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
                                if let nextLang = TranslateTargetLang(rawValue: newValue) {
                                    Task { await runTranslation(lang: nextLang, force: false) }
                                }
                            }

                            Spacer()

                            if let tr = translation {
                                Button {
                                    UIPasteboard.general.string = "\(tr.translatedSubject)\n\n\(tr.translatedBody)"
                                    appState.showToast("译文已复制")
                                } label: {
                                    Image(systemName: "doc.on.doc")
                                        .font(.footnote)
                                }
                                .accessibilityLabel("复制译文")
                            }

                            Button {
                                Task { await runTranslation(lang: targetLang, force: true) }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.footnote)
                            }
                            .disabled(translating)
                            .accessibilityLabel("重新翻译")

                            Button {
                                viewMode = .original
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
            // The bottom toolbar floats above the content on iPhone, so reserve room or
            // it covers the last line of the message.
            .padding(.bottom, 56)
        }
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: email.id) { _, newId in
            allowRemoteImages = false
            htmlHeight = 280
            translating = false
            viewMode = .original
            translation = appState.cachedTranslation(emailId: newId, targetLang: targetLang)
        }
        .onAppear {
            translation = appState.cachedTranslation(emailId: email.id, targetLang: targetLang)
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button {
                    if translating { return }
                    if translation != nil && viewMode != .original {
                        viewMode = .original
                    } else if translation != nil && viewMode == .original {
                        viewMode = .translated
                    } else {
                        Task { await runTranslation(lang: targetLang, force: false) }
                    }
                } label: {
                    if translating {
                        ProgressView()
                    } else {
                        Image(systemName: viewMode != .original && translation != nil ? "character.bubble.fill" : "character.bubble")
                    }
                }
                .accessibilityLabel("AI 翻译")

                Button {
                    Task { await appState.triageEmail(email) }
                } label: {
                    if appState.detailBusy {
                        ProgressView()
                    } else {
                        Image(systemName: "sparkles")
                    }
                }
                .disabled(appState.detailBusy)
                .accessibilityLabel("AI 分析总结")

                Menu {
                    Button {
                        appState.composeContext = .init(replyTo: email, replyAll: false, autoAi: false)
                    } label: {
                        Label("回复", systemImage: "arrowshape.turn.up.left")
                    }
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
                        appState.composeContext = .init(replyTo: email, replyAll: false, autoAi: true)
                    } label: {
                        Label("AI 帮写回复", systemImage: "wand.and.stars")
                    }

                    Divider()

                    Button {
                        appState.updateEmailFlags(email, isStarred: !email.isStarred)
                    } label: {
                        Label(email.isStarred ? "取消星标" : "加星标", systemImage: email.isStarred ? "star.slash" : "star")
                    }
                    Button {
                        appState.updateEmailFlags(email, isRead: !email.isRead)
                    } label: {
                        Label(email.isRead ? "标为未读" : "标为已读", systemImage: email.isRead ? "envelope.badge" : "envelope.open")
                    }
                    Button {
                        appState.updateEmailFlags(email, isArchived: !email.isArchived)
                    } label: {
                        Label(email.isArchived ? "移回收件箱" : "归档", systemImage: "archivebox")
                    }
                    Button(role: .destructive) {
                        appState.updateEmailFlags(email, isDeleted: !email.isDeleted)
                    } label: {
                        Label(email.isDeleted ? "从回收站恢复" : "移到回收站", systemImage: "trash")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }

            ToolbarItemGroup(placement: .bottomBar) {
                Button {
                    appState.composeContext = .init(replyTo: email, replyAll: false, autoAi: false)
                } label: {
                    Label("回复", systemImage: "arrowshape.turn.up.left")
                }

                Spacer()

                Button {
                    appState.composeContext = .init(replyTo: email, replyAll: false, autoAi: true)
                } label: {
                    Label("AI 帮写", systemImage: "wand.and.stars")
                }

                Spacer()

                Button {
                    appState.updateEmailFlags(email, isStarred: !email.isStarred)
                } label: {
                    Image(systemName: email.isStarred ? "star.fill" : "star")
                        .foregroundStyle(email.isStarred ? .orange : .primary)
                }
                .accessibilityLabel(email.isStarred ? "取消星标" : "加星标")

                Spacer()

                Button {
                    appState.updateEmailFlags(email, isDeleted: !email.isDeleted)
                } label: {
                    Image(systemName: "trash")
                }
                .accessibilityLabel(email.isDeleted ? "从回收站恢复" : "移到回收站")
            }
        }
    }

    private func runTranslation(lang: TranslateTargetLang, force: Bool) async {
        translating = true
        if viewMode == .original { viewMode = .translated }
        defer { translating = false }

        do {
            let result = try await appState.translateEmail(email, targetLang: lang, force: force)
            translation = result
            if viewMode == .original { viewMode = .translated }
        } catch {
            if translation == nil { viewMode = .original }
            appState.showToast(error.localizedDescription, isError: true)
        }
    }
}
