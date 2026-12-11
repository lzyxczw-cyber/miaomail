import SwiftUI
import PhotosUI
import UniformTypeIdentifiers

struct ComposeView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @EnvironmentObject private var appState: AppState
    let context: AppState.ComposeContext

    @State private var selectedAccountId: String = ""
    @State private var to: String = ""
    @State private var cc: String = ""
    @State private var bcc: String = ""
    @State private var showCc: Bool = false
    @State private var showBcc: Bool = false
    @State private var showHeaders: Bool = true
    @State private var subject: String = ""
    @State private var bodyHtml: String = ""
    @State private var plainBody: String = ""

    @State private var tone: ReplyTone = .professional
    @State private var aiHint: String = ""
    @State private var showAiBar: Bool = false
    @State private var aiGenerated: Bool = false
    @State private var generatingAi: Bool = false

    @State private var attachments: [ComposeAttachment] = []
    @State private var showFileImporter: Bool = false
    @State private var selectedPhotos: [PhotosPickerItem] = []

    @State private var sending: Bool = false
    @State private var savingDraft: Bool = false
    @State private var errorMessage: String? = nil

    @State private var initialSnapshot: (to: String, cc: String, bcc: String, subject: String, html: String) = ("", "", "", "", "")
    @State private var showDiscardDialog: Bool = false

    private var activeDraftId: String {
        context.draft?.id ?? tempDraftId
    }
    @State private var tempDraftId: String = UUID().uuidString

    private var isDirty: Bool {
        to != initialSnapshot.to
            || cc != initialSnapshot.cc
            || bcc != initialSnapshot.bcc
            || subject != initialSnapshot.subject
            || bodyHtml != initialSnapshot.html
            || !attachments.isEmpty
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if showHeaders {
                        headersCard
                    }

                    if context.replyTo != nil || context.draft != nil {
                        aiAssistantCard
                    }

                    if !attachments.isEmpty {
                        attachmentsCard
                    }

                    RichTextEditorView(
                        html: $bodyHtml,
                        plainText: $plainBody,
                        placeholder: "输入邮件正文，支持标题、列表、加粗与颜色…"
                    )

                    if let errorMessage {
                        Label(errorMessage, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.red.opacity(0.10), in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(16)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle(navigationTitleText)
            .navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(isDirty)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") {
                        if isDirty {
                            showDiscardDialog = true
                        } else {
                            dismiss()
                        }
                    }
                }

                ToolbarItemGroup(placement: .topBarTrailing) {
                    if aiGenerated {
                        Text("AI 生成")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(Color.accentColor)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.accentColor.opacity(0.14), in: Capsule())
                    }

                    Button {
                        Haptics.selection()
                        withAnimation(reduceMotion ? nil : .miaoSpring) {
                            showHeaders.toggle()
                        }
                    } label: {
                        Image(systemName: showHeaders ? "chevron.up.circle" : "chevron.down.circle")
                    }
                    .accessibilityLabel(showHeaders ? "收起邮件头" : "展开邮件头")

                    Button(sending ? "发送中…" : "发送") {
                        Task { await submitSend() }
                    }
                    .fontWeight(.semibold)
                    .disabled(sending || to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || selectedAccountId.isEmpty)
                }

                ToolbarItem(placement: .bottomBar) {
                    HStack(spacing: 12) {
                        Button {
                            saveDraftAndClose()
                        } label: {
                            Label("存草稿", systemImage: "tray.and.arrow.down")
                        }
                        .disabled(savingDraft || selectedAccountId.isEmpty)

                        Button {
                            showFileImporter = true
                        } label: {
                            Label("文件", systemImage: "paperclip")
                        }

                        PhotosPicker(selection: $selectedPhotos, maxSelectionCount: 5, matching: .any(of: [.images, .videos])) {
                            Label("图片", systemImage: "photo")
                        }

                        Spacer()

                        Text("\(plainBody.count) 字")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .confirmationDialog("是否保存当前邮件到草稿箱？", isPresented: $showDiscardDialog, titleVisibility: .visible) {
                Button("存为草稿并关闭") { saveDraftAndClose() }
                Button("放弃更改", role: .destructive) {
                    cleanupUnsavedAttachments()
                    dismiss()
                }
                Button("继续编辑", role: .cancel) {}
            }
            .fileImporter(
                isPresented: $showFileImporter,
                allowedContentTypes: [.item],
                allowsMultipleSelection: true
            ) { result in
                handlePickedFiles(result)
            }
            .onChange(of: selectedPhotos) { _, items in
                guard !items.isEmpty else { return }
                Task { await handlePickedPhotos(items) }
            }
            .onAppear(perform: populateInitialValues)
        }
    }

    private var navigationTitleText: String {
        if context.replyTo != nil { return "回复邮件" }
        if context.forwardOf != nil { return "转发邮件" }
        if context.draft != nil { return "编辑草稿" }
        return "写邮件"
    }

    private var headersCard: some View {
        VStack(spacing: 0) {
            if !appState.activeAccounts.isEmpty {
                HStack {
                    Text("发件人")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(width: 56, alignment: .leading)

                    Picker("发件账号", selection: $selectedAccountId) {
                        ForEach(appState.activeAccounts) { acc in
                            Text("\(acc.displayName) <\(acc.email)>").tag(acc.id)
                        }
                    }
                    .labelsHidden()
                    .lineLimit(1)

                    Spacer()

                    HStack(spacing: 8) {
                        if !showCc {
                            Button("抄送") {
                                withAnimation(reduceMotion ? nil : .miaoSnappy) { showCc = true }
                            }
                            .font(.caption.weight(.medium))
                        }
                        if !showBcc {
                            Button("密送") {
                                withAnimation(reduceMotion ? nil : .miaoSnappy) { showBcc = true }
                            }
                            .font(.caption.weight(.medium))
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)

                Divider().padding(.leading, 12)
            }

            headerFieldRow(label: "收件人", placeholder: "recipient@example.com，多个用逗号分隔", text: $to, isEmail: true)

            if showCc {
                Divider().padding(.leading, 12)
                headerFieldRow(label: "抄送", placeholder: "cc@example.com", text: $cc, isEmail: true)
            }

            if showBcc {
                Divider().padding(.leading, 12)
                headerFieldRow(label: "密送", placeholder: "bcc@example.com", text: $bcc, isEmail: true)
            }

            Divider().padding(.leading, 12)
            headerFieldRow(label: "主题", placeholder: "邮件主题", text: $subject, isEmail: false)
        }
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
    }

    private func headerFieldRow(label: String, placeholder: String, text: Binding<String>, isEmail: Bool) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .frame(width: 56, alignment: .leading)

            TextField(placeholder, text: text)
                .font(.subheadline)
                .keyboardType(isEmail ? .emailAddress : .default)
                .textInputAutocapitalization(isEmail ? .never : .sentences)
                .autocorrectionDisabled(isEmail)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    private var aiAssistantCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                Haptics.selection()
                withAnimation(reduceMotion ? nil : .miaoSpring) {
                    showAiBar.toggle()
                }
            } label: {
                HStack {
                    Label("AI 帮写助手", systemImage: "wand.and.stars")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                    Spacer()
                    Image(systemName: "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                        .rotationEffect(.degrees(showAiBar ? 180 : 0))
                }
            }
            .buttonStyle(.plain)

            if showAiBar {
                Picker("语气风格", selection: $tone) {
                    ForEach(ReplyTone.allCases) { t in
                        Text(t.label).tag(t)
                    }
                }
                .pickerStyle(.segmented)
                .onChange(of: tone) { _, _ in Haptics.selection() }

                HStack(spacing: 8) {
                    TextField("补充要点（如：同意排期，附件已附上）", text: $aiHint)
                        .textFieldStyle(.roundedBorder)
                        .font(.subheadline)

                    Button {
                        Haptics.light()
                        Task { await generateReplyDraft() }
                    } label: {
                        if generatingAi {
                            ProgressView()
                                .controlSize(.small)
                        } else {
                            Text("生成")
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(generatingAi || context.replyTo == nil)
                }
            }
        }
        .padding(12)
        .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
    }

    private var attachmentsCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("已添加附件 (\(attachments.count))", systemImage: "paperclip")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(attachments) { att in
                        HStack(spacing: 6) {
                            Image(systemName: "doc.fill")
                                .font(.caption)
                                .foregroundStyle(Color.accentColor)
                            Text(att.filename)
                                .font(.caption)
                                .lineLimit(1)
                                .frame(maxWidth: 140)
                            Text(att.displaySize)
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            Button {
                                Haptics.selection()
                                removeAttachment(att)
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .accessibilityLabel("移除附件 \(att.filename)")
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color(.secondarySystemGroupedBackground), in: Capsule())
                    }
                }
            }
        }
    }

    private func populateInitialValues() {
        if let draft = context.draft {
            selectedAccountId = draft.accountId
            to = draft.toAddresses
            cc = draft.ccAddresses
            bcc = draft.bccAddresses
            showCc = !draft.ccAddresses.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            showBcc = !draft.bccAddresses.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            subject = draft.subject
            bodyHtml = draft.bodyHtml.isEmpty ? plainTextToHtml(draft.bodyText) : draft.bodyHtml
            plainBody = draft.bodyText.isEmpty ? MIMEParser.htmlToPlainText(bodyHtml) : draft.bodyText
            attachments = draft.attachments
            aiGenerated = draft.createdBy == "ai"
            initialSnapshot = (to, cc, bcc, subject, bodyHtml)
            return
        }

        if let reply = context.replyTo {
            selectedAccountId = reply.accountId
            let selfAddress = appState.activeAccounts.first(where: { $0.id == reply.accountId })?.email.lowercased() ?? ""
            to = reply.fromAddress
            if context.replyAll {
                let others = mailboxAddresses(in: reply.toAddresses, excluding: selfAddress)
                if !others.isEmpty { to = ([reply.fromAddress] + others).joined(separator: ", ") }
                let ccOthers = mailboxAddresses(in: reply.ccAddresses, excluding: selfAddress)
                    .filter { $0.lowercased() != reply.fromAddress.lowercased() }
                if !ccOthers.isEmpty {
                    cc = ccOthers.joined(separator: ", ")
                    showCc = true
                }
            }
            subject = reply.subject.lowercased().hasPrefix("re:") ? reply.subject : "Re: \(reply.subject)"
            let quote = buildQuoteHtml(reply, label: "原始邮件")
            if let initial = context.initialBody, !initial.isEmpty {
                bodyHtml = plainTextToHtml(initial) + "<p><br></p>" + quote
                plainBody = MIMEParser.htmlToPlainText(bodyHtml)
                showAiBar = true
                aiGenerated = true
            } else {
                bodyHtml = "<p><br></p>" + quote
                plainBody = MIMEParser.htmlToPlainText(bodyHtml)
                showAiBar = context.autoAi
                if context.autoAi {
                    Task { await generateReplyDraft() }
                }
            }
            initialSnapshot = (to, cc, bcc, subject, bodyHtml)
        } else if let fwd = context.forwardOf {
            selectedAccountId = fwd.accountId
            subject = fwd.subject.lowercased().hasPrefix("fwd:") ? fwd.subject : "Fwd: \(fwd.subject)"
            bodyHtml = "<p><br></p>" + buildQuoteHtml(fwd, label: "转发的邮件")
            plainBody = MIMEParser.htmlToPlainText(bodyHtml)
            initialSnapshot = (to, cc, bcc, subject, bodyHtml)
        } else {
            selectedAccountId = appState.selectedAccountId ?? appState.activeAccounts.first?.id ?? ""
            initialSnapshot = (to, cc, bcc, subject, bodyHtml)
        }
    }

    private func buildQuoteHtml(_ email: EmailMessage, label: String) -> String {
        let sender = "\(email.senderDisplay) &lt;\(escapeHtml(email.fromAddress))&gt;"
        let header = "<p style=\"margin:0 0 6px;font-size:12px;color:#666\"><strong>\(escapeHtml(label))</strong><br>发件人：\(sender)<br>时间：\(escapeHtml(DateFormatting.fullDisplay(email.date)))<br>主题：\(escapeHtml(email.subject))</p>"
        let bodyContent: String
        if !email.htmlBody.isEmpty {
            bodyContent = HTMLTranslationEngine.sanitizeEmailHTML(email.htmlBody)
        } else {
            bodyContent = plainTextToHtml(email.textBody.isEmpty ? email.snippet : email.textBody)
        }
        return "<blockquote>\(header)<div>\(bodyContent)</div></blockquote><p><br></p>"
    }

    private func escapeHtml(_ raw: String) -> String {
        raw.replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }

    private func plainTextToHtml(_ text: String) -> String {
        let lines = text.components(separatedBy: .newlines)
        return lines.map { line in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            return trimmed.isEmpty ? "<p><br></p>" : "<p>\(escapeHtml(line))</p>"
        }.joined()
    }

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

    private func findInvalidAddresses(in raw: String) -> [String] {
        let pattern = "^[^@\\s<>]+@[^@\\s<>]+\\.[^@\\s<>]+$"
        return raw.split(whereSeparator: { $0 == "," || $0 == ";" })
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
            .filter { token in
                var addr = token
                if let open = token.lastIndex(of: "<"), let close = token.lastIndex(of: ">"), open < close {
                    addr = String(token[token.index(after: open)..<close]).trimmingCharacters(in: .whitespaces)
                }
                return addr.range(of: pattern, options: .regularExpression) == nil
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
            let quote = buildQuoteHtml(target, label: "原始邮件")
            bodyHtml = plainTextToHtml(drafted.body) + "<p><br></p>" + quote
            plainBody = MIMEParser.htmlToPlainText(bodyHtml)
            aiGenerated = true
            Haptics.success()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }

    private func handlePickedFiles(_ result: Result<[URL], Error>) {
        switch result {
        case .failure(let err):
            errorMessage = "读取文件失败：\(err.localizedDescription)"
        case .success(let urls):
            for url in urls {
                let accessed = url.startAccessingSecurityScopedResource()
                defer { if accessed { url.stopAccessingSecurityScopedResource() } }
                do {
                    let data = try Data(contentsOf: url)
                    let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
                    let staged = try appState.stageComposeAttachment(data: data, filename: url.lastPathComponent, mimeType: mime)
                    attachments.append(staged)
                    Haptics.light()
                } catch {
                    errorMessage = "无法添加文件 \(url.lastPathComponent)：\(error.localizedDescription)"
                }
            }
        }
    }

    private func handlePickedPhotos(_ items: [PhotosPickerItem]) async {
        for (idx, item) in items.enumerated() {
            if let data = try? await item.loadTransferable(type: Data.self) {
                let type = item.supportedContentTypes.first
                let ext = type?.preferredFilenameExtension ?? "jpg"
                let mime = type?.preferredMIMEType ?? "image/jpeg"
                let filename = "照片_\(Int(Date().timeIntervalSince1970))_\(idx + 1).\(ext)"
                if let staged = try? appState.stageComposeAttachment(data: data, filename: filename, mimeType: mime) {
                    attachments.append(staged)
                    Haptics.light()
                }
            }
        }
        selectedPhotos = []
    }

    private func removeAttachment(_ att: ComposeAttachment) {
        attachments.removeAll { $0.id == att.id }
        appState.removeComposeAttachment(att, draftId: context.draft?.id)
    }

    private func cleanupUnsavedAttachments() {
        for att in attachments {
            appState.removeComposeAttachment(att, draftId: context.draft?.id)
        }
    }

    private func saveDraftAndClose() {
        guard !selectedAccountId.isEmpty else {
            errorMessage = "请选择发件账号"
            return
        }
        savingDraft = true
        let text = plainBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? MIMEParser.htmlToPlainText(bodyHtml)
            : plainBody
        let draft = MailDraft(
            id: context.draft?.id ?? tempDraftId,
            accountId: selectedAccountId,
            toAddresses: to,
            ccAddresses: cc,
            bccAddresses: bcc,
            subject: subject,
            bodyText: text,
            bodyHtml: bodyHtml,
            inReplyToEmailId: context.replyTo?.id ?? context.draft?.inReplyToEmailId,
            createdBy: aiGenerated ? "ai" : "user",
            attachments: attachments,
            updatedAt: DateFormatting.nowISO()
        )
        appState.saveDraft(draft)
        savingDraft = false
        dismiss()
    }

    private func submitSend() async {
        errorMessage = nil
        let invalidTo = findInvalidAddresses(in: to)
        if !invalidTo.isEmpty {
            errorMessage = "收件人地址格式不正确：\(invalidTo.joined(separator: ", "))"
            Haptics.error()
            return
        }
        let invalidCc = findInvalidAddresses(in: cc)
        if !invalidCc.isEmpty {
            errorMessage = "抄送地址格式不正确：\(invalidCc.joined(separator: ", "))"
            Haptics.error()
            return
        }
        let invalidBcc = findInvalidAddresses(in: bcc)
        if !invalidBcc.isEmpty {
            errorMessage = "密送地址格式不正确：\(invalidBcc.joined(separator: ", "))"
            Haptics.error()
            return
        }

        sending = true
        defer { sending = false }

        let finalText = plainBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? MIMEParser.htmlToPlainText(bodyHtml)
            : plainBody

        do {
            try await appState.sendEmail(
                accountId: selectedAccountId,
                to: to,
                cc: cc,
                bcc: bcc,
                subject: subject,
                body: finalText,
                htmlBody: bodyHtml,
                attachments: attachments,
                inReplyTo: context.replyTo?.messageId,
                draftId: context.draft?.id
            )
            dismiss()
        } catch {
            Haptics.error()
            errorMessage = error.localizedDescription
        }
    }
}
