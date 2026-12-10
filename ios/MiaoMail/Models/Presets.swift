import Foundation

struct MailProviderPreset: Identifiable {
    let id: MailProviderId
    let label: String
    let badge: String
    let domains: [String]
    let imapHost: String
    let imapPort: Int
    let imapSecure: Bool
    let smtpHost: String
    let smtpPort: Int
    let smtpSecure: Bool
    let emailPlaceholder: String
    let passwordLabel: String
    let passwordPlaceholder: String
    let hint: String
    let guideSteps: [String]
    let helpUrl: String?
    let helpLabel: String?
}

struct AiProviderPreset: Identifiable {
    let id: String
    let label: String
    let provider: AiProviderType
    let baseUrl: String
    let defaultModel: String
    let defaultFastModel: String
    let keyUrl: String?
}

enum AppPresets {
    static let mailProviders: [MailProviderPreset] = [
        MailProviderPreset(
            id: .qq,
            label: "QQ 邮箱",
            badge: "需 16 位授权码",
            domains: ["qq.com", "foxmail.com"],
            imapHost: "imap.qq.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.qq.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "123456@qq.com",
            passwordLabel: "16 位授权码",
            passwordPlaceholder: "粘贴 QQ 邮箱生成的 16 位授权码",
            hint: "需在 QQ 邮箱网页版 → 设置 → 账户中开启 IMAP/SMTP，密码填写 16 位授权码。",
            guideSteps: [
                "登录 QQ 邮箱网页版，进入顶部「设置」→「账户」",
                "开启「IMAP/SMTP 服务」并完成短信验证",
                "点击「生成授权码」，将 16 位授权码粘贴到下方"
            ],
            helpUrl: "https://mail.qq.com/",
            helpLabel: "前往 QQ 邮箱网页版"
        ),
        MailProviderPreset(
            id: .netease163,
            label: "网易 163 邮箱",
            badge: "需客户端授权密码",
            domains: ["163.com"],
            imapHost: "imap.163.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.163.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "name@163.com",
            passwordLabel: "客户端授权密码",
            passwordPlaceholder: "粘贴 163 邮箱生成的授权密码",
            hint: "需在 163 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。",
            guideSteps: [
                "登录 163 邮箱网页版，进入「设置」→「POP3/SMTP/IMAP」",
                "开启「IMAP/SMTP 服务」并完成验证",
                "新增并复制客户端授权密码粘贴到下方"
            ],
            helpUrl: "https://mail.163.com/",
            helpLabel: "前往网易 163 邮箱"
        ),
        MailProviderPreset(
            id: .netease126,
            label: "网易 126 邮箱",
            badge: "需客户端授权密码",
            domains: ["126.com"],
            imapHost: "imap.126.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.126.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "name@126.com",
            passwordLabel: "客户端授权密码",
            passwordPlaceholder: "粘贴 126 邮箱生成的授权密码",
            hint: "需在 126 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。",
            guideSteps: [
                "登录 126 邮箱网页版，进入「设置」→「POP3/SMTP/IMAP」",
                "开启「IMAP/SMTP 服务」并完成短信验证",
                "复制客户端授权密码粘贴到下方"
            ],
            helpUrl: "https://mail.126.com/",
            helpLabel: "前往网易 126 邮箱"
        ),
        MailProviderPreset(
            id: .gmail,
            label: "Gmail",
            badge: "需应用专用密码",
            domains: ["gmail.com", "googlemail.com"],
            imapHost: "imap.gmail.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.gmail.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "you@gmail.com",
            passwordLabel: "Google 应用专用密码",
            passwordPlaceholder: "16 位 App Password",
            hint: "需开启 Google 两步验证并生成「应用专用密码 (App Password)」。",
            guideSteps: [
                "确认 Google 账号已开启两步验证",
                "打开 Google 应用专用密码页面并生成名为「喵邮」的密码",
                "将 16 位应用专用密码粘贴到下方"
            ],
            helpUrl: "https://myaccount.google.com/apppasswords",
            helpLabel: "打开 Google 应用专用密码"
        ),
        MailProviderPreset(
            id: .icloud,
            label: "iCloud Mail",
            badge: "需 App 专用密码",
            domains: ["icloud.com", "me.com", "mac.com"],
            imapHost: "imap.mail.me.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.mail.me.com",
            smtpPort: 587,
            smtpSecure: false,
            emailPlaceholder: "you@icloud.com",
            passwordLabel: "App 专用密码",
            passwordPlaceholder: "xxxx-xxxx-xxxx-xxxx",
            hint: "需前往 account.apple.com 生成「App 专用密码」。",
            guideSteps: [
                "登录 Apple 账户管理页面",
                "进入「登录和安全性」→「App 专用密码」并生成密码",
                "将 16 位专用密码粘贴到下方"
            ],
            helpUrl: "https://account.apple.com/",
            helpLabel: "打开 Apple 账户管理"
        ),
        MailProviderPreset(
            id: .outlook,
            label: "Outlook / Hotmail",
            badge: "个人邮箱需 OAuth2",
            domains: ["outlook.com", "hotmail.com", "live.com", "msn.com"],
            imapHost: "outlook.office365.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.office365.com",
            smtpPort: 587,
            smtpSecure: false,
            emailPlaceholder: "you@outlook.com",
            passwordLabel: "密码 / 应用密码",
            passwordPlaceholder: "仅支持允许密码接入的组织邮箱",
            hint: "Outlook.com / Hotmail 个人邮箱要求 OAuth2，当前暂不支持；仅在组织允许密码接入时使用。",
            guideSteps: [
                "个人 Outlook.com / Hotmail 账号请优先使用微软官方客户端",
                "组织邮箱请向管理员确认支持 IMAP/SMTP 密码方式后再测试连接"
            ],
            helpUrl: "https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com",
            helpLabel: "查看微软邮箱接入说明"
        ),
        MailProviderPreset(
            id: .tencentExmail,
            label: "腾讯企业邮",
            badge: "企业安全密码",
            domains: ["exmail.qq.com"],
            imapHost: "imap.exmail.qq.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.exmail.qq.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "you@company.com",
            passwordLabel: "客户端专用密码",
            passwordPlaceholder: "企业邮密码或客户端专用密码",
            hint: "开启微信安全登录后需在企业邮设置中生成客户端专用密码。",
            guideSteps: [
                "登录腾讯企业邮网页版，进入「设置」→「账户安全」",
                "点击「生成新密码」获取客户端专用密码",
                "填入企业邮箱地址与专用密码测试连接"
            ],
            helpUrl: "https://exmail.qq.com/",
            helpLabel: "前往腾讯企业邮"
        ),
        MailProviderPreset(
            id: .aliyun,
            label: "阿里企业邮",
            badge: "企业邮密码/授权码",
            domains: ["aliyun.com"],
            imapHost: "imap.qiye.aliyun.com",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "smtp.qiye.aliyun.com",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "you@company.com",
            passwordLabel: "密码 / 客户端安全密码",
            passwordPlaceholder: "阿里企业邮密码或客户端安全密码",
            hint: "使用阿里企业邮箱账号及密码或三方客户端安全密码。",
            guideSteps: [
                "登录阿里企业邮网页版，在「设置」→「账户与安全」确认已启用 IMAP/SMTP",
                "若开启三方客户端安全密码，点击生成专用密码",
                "填入企业邮箱与密码后测试连接"
            ],
            helpUrl: "https://qiye.aliyun.com/",
            helpLabel: "前往阿里企业邮"
        ),
        MailProviderPreset(
            id: .custom,
            label: "自定义 IMAP / SMTP",
            badge: "任意标准邮箱",
            domains: [],
            imapHost: "",
            imapPort: 993,
            imapSecure: true,
            smtpHost: "",
            smtpPort: 465,
            smtpSecure: true,
            emailPlaceholder: "you@yourdomain.com",
            passwordLabel: "密码 / 授权码",
            passwordPlaceholder: "填入邮箱密码或授权码",
            hint: "适用于自建邮局、学校或任意标准 IMAP/SMTP 服务商。",
            guideSteps: [
                "向邮箱服务商或 IT 获取 IMAP 收件与 SMTP 发件服务器地址",
                "常用加密端口：IMAP SSL 为 993，SMTP SSL 为 465 或 STARTTLS 为 587",
                "填好服务器地址后先点「测试连接」验证"
            ],
            helpUrl: nil,
            helpLabel: nil
        )
    ]

    static func preset(for id: MailProviderId) -> MailProviderPreset {
        mailProviders.first { $0.id == id } ?? mailProviders.last!
    }

    static func detectProvider(for email: String) -> MailProviderPreset? {
        let parts = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().split(separator: "@")
        guard parts.count == 2 else { return nil }
        let domain = String(parts[1])
        return mailProviders.first { $0.domains.contains(domain) }
    }

    static let aiProviders: [AiProviderPreset] = [
        AiProviderPreset(
            id: "deepseek",
            label: "DeepSeek",
            provider: .openaiCompatible,
            baseUrl: "https://api.deepseek.com/v1",
            defaultModel: "deepseek-chat",
            defaultFastModel: "deepseek-chat",
            keyUrl: "https://platform.deepseek.com/api_keys"
        ),
        AiProviderPreset(
            id: "openai",
            label: "OpenAI",
            provider: .openaiCompatible,
            baseUrl: "https://api.openai.com/v1",
            defaultModel: "gpt-4o",
            defaultFastModel: "gpt-4o-mini",
            keyUrl: "https://platform.openai.com/api-keys"
        ),
        AiProviderPreset(
            id: "qwen",
            label: "通义千问",
            provider: .openaiCompatible,
            baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
            defaultModel: "qwen-plus",
            defaultFastModel: "qwen-turbo",
            keyUrl: "https://bailian.console.aliyun.com/"
        ),
        AiProviderPreset(
            id: "moonshot",
            label: "Kimi",
            provider: .openaiCompatible,
            baseUrl: "https://api.moonshot.cn/v1",
            defaultModel: "moonshot-v1-8k",
            defaultFastModel: "moonshot-v1-8k",
            keyUrl: "https://platform.moonshot.cn/"
        ),
        AiProviderPreset(
            id: "openrouter",
            label: "OpenRouter",
            provider: .openaiCompatible,
            baseUrl: "https://openrouter.ai/api/v1",
            defaultModel: "anthropic/claude-3.7-sonnet",
            defaultFastModel: "openai/gpt-4o-mini",
            keyUrl: "https://openrouter.ai/keys"
        ),
        AiProviderPreset(
            id: "anthropic",
            label: "Anthropic Claude",
            provider: .anthropic,
            baseUrl: "https://api.anthropic.com/v1",
            defaultModel: "claude-3-7-sonnet-latest",
            defaultFastModel: "claude-3-5-haiku-latest",
            keyUrl: "https://console.anthropic.com/settings/keys"
        ),
        AiProviderPreset(
            id: "google",
            label: "Google Gemini",
            provider: .google,
            baseUrl: "",
            defaultModel: "gemini-2.5-pro",
            defaultFastModel: "gemini-2.5-flash",
            keyUrl: "https://aistudio.google.com/app/apikey"
        )
    ]
}
