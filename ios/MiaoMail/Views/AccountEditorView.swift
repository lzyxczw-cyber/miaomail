import SwiftUI

struct AccountEditorView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState
    let editingAccount: Account?

    @State private var email: String = ""
    @State private var name: String = ""
    @State private var provider: MailProviderId = .qq
    @State private var password: String = ""
    @State private var imapHost: String = "imap.qq.com"
    @State private var imapPort: String = "993"
    @State private var imapSecure: Bool = true
    @State private var smtpHost: String = "smtp.qq.com"
    @State private var smtpPort: String = "465"
    @State private var smtpSecure: Bool = true
    @State private var username: String = ""
    @State private var showAdvanced: Bool = false

    @State private var testing: Bool = false
    @State private var saving: Bool = false
    @State private var feedback: (ok: Bool, text: String)? = nil
    @State private var saveError: String? = nil
    @State private var loadingInitial = false

    private var preset: MailProviderPreset {
        AppPresets.preset(for: provider)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("邮箱服务商") {
                    Picker("服务商", selection: $provider) {
                        ForEach(AppPresets.mailProviders) { item in
                            Text("\(item.label) · \(item.badge)").tag(item.id)
                        }
                    }
                    .onChange(of: provider) { _, newProvider in
                        // loadInitial() assigns the stored provider; do not wipe the
                        // user's hosts/ports when the sheet is merely opening.
                        guard !loadingInitial else { return }
                        applyPreset(AppPresets.preset(for: newProvider))
                    }
                }

                Section {
                    TextField("邮箱地址", text: $email)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onChange(of: email) { oldVal, newVal in
                            if editingAccount == nil, let detected = AppPresets.detectProvider(for: newVal) {
                                if detected.id != provider {
                                    provider = detected.id
                                    applyPreset(detected)
                                }
                            }
                            if username.isEmpty || username == oldVal {
                                username = newVal
                            }
                        }

                    TextField("显示名称（可选）", text: $name)

                    SecureField(
                        editingAccount?.hasPassword == true
                            ? "已保存授权码（留空则保持不变）"
                            : preset.passwordPlaceholder,
                        text: $password
                    )
                } header: {
                    Text("账号与授权码")
                } footer: {
                    Text(preset.hint)
                }

                Section("获取授权码指引") {
                    ForEach(Array(preset.guideSteps.enumerated()), id: \.offset) { idx, step in
                        HStack(alignment: .top, spacing: 8) {
                            Text("\(idx + 1).")
                                .font(.footnote.bold())
                                .foregroundStyle(Color.accentColor)
                            Text(step)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    if let urlStr = preset.helpUrl, let url = URL(string: urlStr) {
                        Link(preset.helpLabel ?? "查看官方教程", destination: url)
                            .font(.footnote.weight(.medium))
                    }
                }

                Section {
                    DisclosureGroup("高级服务器设置（IMAP / SMTP）", isExpanded: $showAdvanced) {
                        LabeledContent("用户名") {
                            TextField("通常同邮箱", text: $username)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("IMAP 主机") {
                            TextField("imap.example.com", text: $imapHost)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("IMAP 端口") {
                            TextField("993", text: $imapPort)
                                .keyboardType(.numberPad)
                                .multilineTextAlignment(.trailing)
                        }
                        Toggle("IMAP SSL/TLS", isOn: $imapSecure)

                        LabeledContent("SMTP 主机") {
                            TextField("smtp.example.com", text: $smtpHost)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .multilineTextAlignment(.trailing)
                        }
                        LabeledContent("SMTP 端口") {
                            TextField("465", text: $smtpPort)
                                .keyboardType(.numberPad)
                                .multilineTextAlignment(.trailing)
                        }
                        Toggle("SMTP SSL（关闭为 STARTTLS）", isOn: $smtpSecure)
                    }
                }

                Section {
                    Button {
                        Task { await testConnection() }
                    } label: {
                        HStack {
                            if testing { ProgressView() }
                            Text(testing ? "正在测试 IMAP 连接…" : "测试连接")
                        }
                    }
                    .disabled(testing || email.trimmingCharacters(in: .whitespaces).isEmpty || imapHost.trimmingCharacters(in: .whitespaces).isEmpty)
                }

                if let saveError {
                    Section {
                        Label(saveError, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }

                if let feedback {
                    Section {
                        Label(
                            feedback.text,
                            systemImage: feedback.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill"
                        )
                        .font(.footnote)
                        .foregroundStyle(feedback.ok ? .green : .red)
                    }
                }
            }
            .navigationTitle(editingAccount == nil ? "添加邮箱" : "编辑邮箱")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "保存中…" : "保存") {
                        Task { await save() }
                    }
                    .disabled(saving || email.trimmingCharacters(in: .whitespaces).isEmpty || imapHost.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear(perform: loadInitial)
        }
    }

    private func loadInitial() {
        loadingInitial = true
        if let acc = editingAccount {
            email = acc.email
            name = acc.name
            provider = acc.provider
            imapHost = acc.imapHost
            imapPort = String(acc.imapPort)
            imapSecure = acc.imapSecure
            smtpHost = acc.smtpHost
            smtpPort = String(acc.smtpPort)
            smtpSecure = acc.smtpSecure
            let looksTruncated = !acc.username.contains("@")
                && acc.email.lowercased().hasPrefix(acc.username.lowercased())
            username = looksTruncated ? acc.email : acc.username
            showAdvanced = acc.provider == .custom
        } else {
            applyPreset(AppPresets.preset(for: provider))
        }
        DispatchQueue.main.async { loadingInitial = false }
    }

    private func applyPreset(_ p: MailProviderPreset) {
        imapHost = p.imapHost
        imapPort = String(p.imapPort)
        imapSecure = p.imapSecure
        smtpHost = p.smtpHost
        smtpPort = String(p.smtpPort)
        smtpSecure = p.smtpSecure
        if p.id == .custom { showAdvanced = true }
    }

    private static func normalizedPassword(_ raw: String, provider: MailProviderId) -> String {
        switch provider {
        case .qq, .netease163, .netease126, .gmail:
            return raw.components(separatedBy: .whitespacesAndNewlines).joined()
        default:
            return raw.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    private func buildInput() -> AccountInput {
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedUser = username.trimmingCharacters(in: .whitespacesAndNewlines)
        return AccountInput(
            id: editingAccount?.id,
            name: name,
            email: trimmedEmail,
            provider: provider,
            imapHost: imapHost,
            imapPort: Int(imapPort) ?? 993,
            imapSecure: imapSecure,
            smtpHost: smtpHost,
            smtpPort: Int(smtpPort) ?? 465,
            smtpSecure: smtpSecure,
            username: trimmedUser.isEmpty ? trimmedEmail : trimmedUser,
            password: Self.normalizedPassword(password, provider: provider)
        )
    }

    private func testConnection() async {
        testing = true
        feedback = nil
        defer { testing = false }

        var input = buildInput()
        if input.password.isEmpty, let accId = editingAccount?.id {
            let stored = KeychainService.loadSecret(forKey: KeychainService.accountPasswordKey(accountId: accId)) ?? ""
            input.password = Self.normalizedPassword(stored, provider: provider)
        }
        guard !input.password.isEmpty else {
            feedback = (false, "请填写授权码或密码后再测试")
            return
        }

        do {
            try await IMAPClient.testConnection(account: input)
            feedback = (true, "IMAP 连接与认证成功！")
        } catch {
            feedback = (false, error.localizedDescription)
        }
    }

    private func save() async {
        saving = true
        saveError = nil
        defer { saving = false }
        let result = await appState.saveAccount(buildInput())
        if result.account != nil {
            dismiss()
        } else {
            // Show the failure inside the sheet; a toast on the root view would be
            // hidden behind this modal and the user would see nothing happen.
            saveError = result.error ?? "保存失败，请稍后重试"
        }
    }
}
