import SwiftUI

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var appState: AppState

    @State private var aiDraft: AiConfig = .default
    @State private var apiKeyInput: String = ""
    @State private var savedEndpoint: (provider: AiProviderType, baseUrl: String)? = nil
    @State private var aiTesting: Bool = false
    @State private var aiFeedback: (ok: Bool, text: String)? = nil

    @State private var newRuleName: String = ""
    @State private var newRuleInstruction: String = ""
    @State private var newRuleAction: AiRuleAction = .categorize
    @State private var newRuleCategory: AiCategory = .finance

    @State private var prefsDraft: AppPreferences = .default
    @State private var icloudDraft: ICloudSyncConfig = .default
    @State private var syncingICloud: Bool = false
    @State private var iCloudAvailable: Bool = false

    private var endpointChanged: Bool {
        guard aiDraft.hasApiKey, let savedEndpoint else { return false }
        return aiDraft.provider != savedEndpoint.provider
            || aiDraft.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines) != savedEndpoint.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var activePreset: AiProviderPreset? {
        AppPresets.aiProviders.first {
            $0.provider == aiDraft.provider && $0.baseUrl == aiDraft.baseUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                // 1. AI Model Settings
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(AppPresets.aiProviders) { preset in
                                Button(preset.label) {
                                    aiDraft.provider = preset.provider
                                    aiDraft.baseUrl = preset.baseUrl
                                    aiDraft.model = preset.defaultModel
                                    aiDraft.fastModel = preset.defaultFastModel
                                    apiKeyInput = ""
                                    aiFeedback = nil
                                }
                                .buttonStyle(.bordered)
                                .tint(activePreset?.id == preset.id ? .accentColor : .secondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }

                    Picker("接口协议", selection: $aiDraft.provider) {
                        ForEach(AiProviderType.allCases) { item in
                            Text(item.label).tag(item)
                        }
                    }

                    LabeledContent("接口地址") {
                        TextField("https://api.example.com/v1", text: $aiDraft.baseUrl)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                    }

                    SecureField(
                        aiDraft.hasApiKey && !endpointChanged ? "••••••••••••••••（已存入钥匙串）" : "粘贴 API Key",
                        text: $apiKeyInput
                    )

                    if let keyUrl = activePreset?.keyUrl, let url = URL(string: keyUrl) {
                        Link("打开 \(activePreset?.label ?? "") API Key 控制台", destination: url)
                            .font(.footnote)
                    }

                    if endpointChanged && !aiDraft.isLocalEndpoint {
                        Text("已更换服务商或接口地址，请填写对应服务的 API Key。")
                            .font(.caption)
                            .foregroundStyle(.orange)
                    }

                    LabeledContent("主力模型") {
                        TextField("问答 / 帮写", text: $aiDraft.model)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                    }

                    LabeledContent("轻量模型") {
                        TextField("分拣 / 翻译", text: $aiDraft.fastModel)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                    }

                    Toggle("收信后自动 AI 分类与摘要", isOn: $aiDraft.autoTriageOnSync)

                    HStack {
                        Button(aiTesting ? "测试中…" : "测试连接") {
                            Task { await testAi() }
                        }
                        .disabled(aiTesting)

                        Spacer()

                        Button("保存 AI 配置") {
                            saveAi()
                        }
                        .buttonStyle(.borderedProminent)
                    }

                    if let aiFeedback {
                        Label(
                            aiFeedback.text,
                            systemImage: aiFeedback.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill"
                        )
                        .font(.footnote)
                        .foregroundStyle(aiFeedback.ok ? .green : .red)
                    }
                } header: {
                    Text("AI 模型（BYOK 自带密钥）")
                }

                // 2. Notification & Auto Sync
                Section {
                    Picker("新邮件通知", selection: $prefsDraft.newMailNotify) {
                        ForEach(NewMailNotifyMode.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .onChange(of: prefsDraft.newMailNotify) { _, _ in
                        appState.requestNotificationPermissionIfNeeded()
                        appState.savePreferences(prefsDraft)
                    }

                    Toggle("桌面图标未读角标", isOn: $prefsDraft.dockBadgeEnabled)
                        .onChange(of: prefsDraft.dockBadgeEnabled) { _, _ in
                            appState.savePreferences(prefsDraft)
                        }

                    Toggle("允许后台刷新拉取新邮件", isOn: $prefsDraft.autoSyncEnabled)
                        .onChange(of: prefsDraft.autoSyncEnabled) { _, _ in
                            appState.savePreferences(prefsDraft)
                        }
                } header: {
                    Text("通知与收信")
                } footer: {
                    Text("与 AI 开关完全解耦，即使不配置 AI 模型也可正常接收通知与后台刷新。")
                }

                // 3. iCloud Drive Sync
                Section {
                    HStack {
                        Text("iCloud Drive 状态")
                        Spacer()
                        Text(iCloudAvailable ? "可用" : "不可用")
                            .foregroundStyle(iCloudAvailable ? .green : .secondary)
                    }

                    Toggle("开启跨端同步", isOn: $icloudDraft.enabled)
                        .disabled(!iCloudAvailable)
                        .onChange(of: icloudDraft.enabled) { _, _ in
                            appState.updateICloudConfig(icloudDraft)
                        }

                    if icloudDraft.enabled {
                        Toggle("偏好设置", isOn: $icloudDraft.syncPreferences)
                            .onChange(of: icloudDraft.syncPreferences) { _, _ in appState.updateICloudConfig(icloudDraft) }
                        Toggle("AI 自动化规则", isOn: $icloudDraft.syncRules)
                            .onChange(of: icloudDraft.syncRules) { _, _ in appState.updateICloudConfig(icloudDraft) }
                        Toggle("账号元数据（不含密码）", isOn: $icloudDraft.syncAccountsMeta)
                            .onChange(of: icloudDraft.syncAccountsMeta) { _, _ in appState.updateICloudConfig(icloudDraft) }
                        Toggle("AI 分拣与归档状态", isOn: $icloudDraft.syncTriage)
                            .onChange(of: icloudDraft.syncTriage) { _, _ in appState.updateICloudConfig(icloudDraft) }

                        Button {
                            Task {
                                syncingICloud = true
                                await appState.syncICloudNow(silent: false)
                                syncingICloud = false
                            }
                        } label: {
                            HStack {
                                if syncingICloud { ProgressView() }
                                Text(syncingICloud ? "同步中…" : "立即与 iCloud Drive 同步")
                            }
                        }
                        .disabled(syncingICloud)
                    }
                } header: {
                    Text("iCloud Drive 同步配置")
                } footer: {
                    Text(iCloudAvailable
                         ? "使用同一 Apple ID 时，可与 macOS 版喵邮自动同步规则、AI 摘要和账号列表；授权码与 API Key 仅存本机钥匙串，绝不上传云端。"
                         : "当前设备不可用（需要登录 iCloud 并允许喵邮使用 iCloud Drive），开启后会立即失败。")
                }

                // 4. Rules
                Section("自然语言自动化规则") {
                    TextField("规则名称（如：发票归财务）", text: $newRuleName)
                    TextField("条件描述（如：包含发票或支付凭证）", text: $newRuleInstruction)
                    Picker("命中动作", selection: $newRuleAction) {
                        ForEach(AiRuleAction.allCases) { action in
                            Text(action.label).tag(action)
                        }
                    }
                    if newRuleAction == .categorize {
                        Picker("目标分类", selection: $newRuleCategory) {
                            ForEach(AiCategory.allCases) { cat in
                                Text(cat.label).tag(cat)
                            }
                        }
                    }
                    Button("添加规则") {
                        appState.saveRule(
                            name: newRuleName,
                            instruction: newRuleInstruction,
                            action: newRuleAction,
                            category: newRuleCategory
                        )
                        newRuleName = ""
                        newRuleInstruction = ""
                    }
                    .disabled(newRuleName.trimmingCharacters(in: .whitespaces).isEmpty || newRuleInstruction.trimmingCharacters(in: .whitespaces).isEmpty)

                    ForEach(appState.rules) { rule in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(rule.name).font(.subheadline.weight(.medium))
                                Text(rule.instruction).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Toggle("", isOn: Binding(
                                get: { rule.enabled },
                                set: { _ in appState.toggleRule(rule) }
                            ))
                            .labelsHidden()
                        }
                        .swipeActions {
                            Button(role: .destructive) {
                                appState.deleteRule(rule)
                            } label: {
                                Label("删除", systemImage: "trash")
                            }
                        }
                    }
                }

                // 5. About
                Section("关于喵邮") {
                    HStack {
                        Text("版本")
                        Spacer()
                        Text("0.5.1 (iOS)")
                            .foregroundStyle(.secondary)
                    }
                    Text("本地优先设计：邮件与凭据仅存储在当前设备（授权码与 API Key 存入 iOS Keychain），未使用任何跟踪或第三方广告 SDK。")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
            .onAppear {
                // Resolve the ubiquity container once instead of on every redraw
                // (the call can block for hundreds of milliseconds).
                iCloudAvailable = ICloudSyncService.isAvailable
                aiDraft = appState.aiConfig
                savedEndpoint = (appState.aiConfig.provider, appState.aiConfig.baseUrl)
                prefsDraft = appState.preferences
                icloudDraft = appState.icloudConfig
            }
        }
    }

    private func testAi() async {
        let keyToUse: String
        if !apiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            keyToUse = apiKeyInput.trimmingCharacters(in: .whitespacesAndNewlines)
        } else if !endpointChanged {
            keyToUse = appState.currentAiApiKey()
        } else {
            keyToUse = ""
        }

        if keyToUse.isEmpty && !aiDraft.isLocalEndpoint {
            aiFeedback = (false, "请先填写当前服务商的 API Key")
            return
        }

        aiTesting = true
        aiFeedback = nil
        defer { aiTesting = false }

        do {
            let reply = try await AIService.testConnection(config: aiDraft, apiKey: keyToUse)
            aiFeedback = (true, "连接成功，模型回复：\(reply)")
        } catch {
            aiFeedback = (false, error.localizedDescription)
        }
    }

    private func saveAi() {
        do {
            try appState.saveAiConfiguration(aiDraft, newApiKey: apiKeyInput)
            aiDraft = appState.aiConfig
            savedEndpoint = (appState.aiConfig.provider, appState.aiConfig.baseUrl)
            apiKeyInput = ""
            aiFeedback = (true, "已加密保存至本机钥匙串")
        } catch {
            aiFeedback = (false, error.localizedDescription)
        }
    }
}
