import type { AiCategory, AiProviderType, MailProviderId } from './types'

export interface MailProviderPreset {
  id: MailProviderId
  label: string
  badge: string
  domains: string[]
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  emailPlaceholder: string
  passwordLabel: string
  passwordPlaceholder: string
  hint: string
  guideSteps: string[]
  helpUrl?: string
  helpLabel?: string
}

export const MAIL_PROVIDER_PRESETS: MailProviderPreset[] = [
  {
    id: 'qq',
    label: 'QQ 邮箱',
    badge: '需 16 位授权码',
    domains: ['qq.com', 'foxmail.com'],
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: '123456@qq.com',
    passwordLabel: '16 位授权码',
    passwordPlaceholder: '粘贴 QQ 邮箱生成的 16 位授权码（非 QQ 密码）',
    hint: '需在 QQ 邮箱网页版 → 设置 → 账户中开启 IMAP/SMTP，密码填写 16 位授权码。',
    guideSteps: [
      '在浏览器登录 QQ 邮箱网页版，点击顶部「设置」→「账户」',
      '向下滚动找到「POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务」，开启「IMAP/SMTP 服务」',
      '按提示验证后点击「生成授权码」，将 16 位授权码粘贴到下方即可'
    ],
    helpUrl: 'https://mail.qq.com/',
    helpLabel: '前往 QQ 邮箱网页版'
  },
  {
    id: '163',
    label: '网易 163 邮箱',
    badge: '需客户端授权密码',
    domains: ['163.com'],
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'name@163.com',
    passwordLabel: '客户端授权密码',
    passwordPlaceholder: '粘贴 163 邮箱生成的授权密码（非网页登录密码）',
    hint: '需在 163 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。',
    guideSteps: [
      '登录 163 邮箱网页版，点击顶部「设置」→「POP3/SMTP/IMAP」',
      '开启「IMAP/SMTP 服务」，按短信验证提示完成授权',
      '点击「新增授权密码」并复制生成的密码粘贴到下方'
    ],
    helpUrl: 'https://mail.163.com/',
    helpLabel: '前往网易 163 邮箱'
  },
  {
    id: '126',
    label: '网易 126 邮箱',
    badge: '需客户端授权密码',
    domains: ['126.com'],
    imapHost: 'imap.126.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.126.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'name@126.com',
    passwordLabel: '客户端授权密码',
    passwordPlaceholder: '粘贴 126 邮箱生成的授权密码（非网页登录密码）',
    hint: '需在 126 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。',
    guideSteps: [
      '登录 126 邮箱网页版，点击顶部「设置」→「POP3/SMTP/IMAP」',
      '开启「IMAP/SMTP 服务」并通过短信验证',
      '复制生成的客户端授权密码粘贴到下方'
    ],
    helpUrl: 'https://mail.126.com/',
    helpLabel: '前往网易 126 邮箱'
  },
  {
    id: 'gmail',
    label: 'Gmail',
    badge: '需应用专用密码',
    domains: ['gmail.com', 'googlemail.com'],
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'you@gmail.com',
    passwordLabel: 'Google 应用专用密码',
    passwordPlaceholder: '16 位 App Password（可带空格，将自动清理）',
    hint: '需开启 Google 两步验证并生成「应用专用密码 (App Password)」作为密码填入。',
    guideSteps: [
      '确保你的 Google 账号已开启「两步验证 (2-Step Verification)」',
      '前往 Google 账号的「应用专用密码 (App Passwords)」页面，新建一个名为「喵邮」的密码',
      '将生成的 16 位应用专用密码粘贴到下方'
    ],
    helpUrl: 'https://myaccount.google.com/apppasswords',
    helpLabel: '打开 Google 应用专用密码'
  },
  {
    id: 'outlook',
    label: 'Outlook / Hotmail',
    badge: '个人邮箱需 OAuth2',
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'],
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    emailPlaceholder: 'you@outlook.com',
    passwordLabel: '密码 / 应用密码',
    passwordPlaceholder: '填入邮箱密码或 Microsoft 应用密码',
    hint: 'Outlook.com 和 Hotmail 个人邮箱要求 OAuth2，当前喵邮尚未实现。仅在组织明确允许密码方式接入 IMAP/SMTP 时使用下方设置。',
    guideSteps: [
      '个人 Outlook.com / Hotmail 账号请先使用微软官方客户端',
      '组织账号请向管理员确认允许的认证方式和邮件服务器地址',
      '仅在管理员确认支持密码方式时，展开高级设置并测试连接'
    ],
    helpUrl: 'https://support.microsoft.com/en-us/outlook/pop-imap-and-smtp-settings-for-outlook-com',
    helpLabel: '查看微软邮箱接入说明'
  },
  {
    id: 'icloud',
    label: 'iCloud Mail',
    badge: '需 App 专用密码',
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    smtpSecure: false,
    emailPlaceholder: 'you@icloud.com',
    passwordLabel: 'App 专用密码',
    passwordPlaceholder: '格式类似 xxxx-xxxx-xxxx-xxxx',
    hint: '需前往 account.apple.com 生成「App 专用密码」。',
    guideSteps: [
      '访问 Apple 账户管理页面并登录你的 Apple ID',
      '在「登录和安全性」中点击「App 专用密码」→「生成 App 专用密码」',
      '输入标签「喵邮」后，复制生成的 16 位专用密码粘贴到下方'
    ],
    helpUrl: 'https://account.apple.com/',
    helpLabel: '打开 Apple 账户管理'
  },
  {
    id: 'tencent-exmail',
    label: '腾讯企业邮',
    badge: '企业安全密码',
    domains: ['exmail.qq.com'],
    imapHost: 'imap.exmail.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.exmail.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'you@company.com',
    passwordLabel: '客户端专用密码',
    passwordPlaceholder: '填入企业邮密码或客户端专用密码',
    hint: '开启微信安全登录后需在企业邮设置中生成客户端专用密码。',
    guideSteps: [
      '登录腾讯企业邮网页版，进入「设置」→「邮箱绑定」/「账户安全」',
      '如已开启微信安全登录，点击「生成新密码」获取客户端专用密码',
      '填入企业邮箱完整地址和专用密码即可完成连接'
    ],
    helpUrl: 'https://exmail.qq.com/',
    helpLabel: '前往腾讯企业邮'
  },
  {
    id: 'aliyun',
    label: '阿里企业邮',
    badge: '企业邮密码/授权码',
    domains: ['aliyun.com'],
    imapHost: 'imap.qiye.aliyun.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qiye.aliyun.com',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'you@company.com',
    passwordLabel: '密码 / 客户端安全密码',
    passwordPlaceholder: '填入阿里企业邮密码或三方客户端安全密码',
    hint: '使用阿里企业邮箱账号及密码或三方客户端安全密码。',
    guideSteps: [
      '登录阿里企业邮网页版，在「设置」→「账户与安全」中确认已启用 IMAP/SMTP',
      '若开启了三方客户端安全密码，点击生成专用密码',
      '填入企业邮箱地址与密码，点击「测试连接」确认配置正确'
    ],
    helpUrl: 'https://qiye.aliyun.com/',
    helpLabel: '前往阿里企业邮'
  },
  {
    id: 'custom',
    label: '自定义 IMAP / SMTP',
    badge: '任意标准邮箱',
    domains: [],
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    emailPlaceholder: 'you@yourdomain.com',
    passwordLabel: '密码 / 授权码',
    passwordPlaceholder: '填入邮箱密码或授权码',
    hint: '适用于自建邮局或任意标准 IMAP/SMTP 服务商。',
    guideSteps: [
      '向你的邮箱服务商或公司 IT 获取 IMAP 收件服务器和 SMTP 发件服务器地址',
      '常见加密端口：IMAP SSL 为 993，SMTP SSL 为 465 或 STARTTLS 为 587',
      '填写下方服务器配置后，建议先点击「测试连接」验证连通性'
    ]
  }
]

export function detectMailProviderByEmail(email: string): MailProviderPreset | undefined {
  const at = email.trim().toLowerCase().lastIndexOf('@')
  if (at === -1) return undefined
  const domain = email.trim().toLowerCase().slice(at + 1)
  if (!domain) return undefined
  return MAIL_PROVIDER_PRESETS.find((p) => p.domains.includes(domain))
}

export interface AiProviderPreset {
  id: string
  label: string
  provider: AiProviderType
  baseUrl: string
  defaultModel: string
  defaultFastModel: string
  keyUrl?: string
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'deepseek',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    label: 'DeepSeek',
    provider: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    defaultFastModel: 'deepseek-chat'
  },
  {
    id: 'openai',
    keyUrl: 'https://platform.openai.com/api-keys',
    label: 'OpenAI',
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    defaultFastModel: 'gpt-4o-mini'
  },
  {
    id: 'qwen',
    keyUrl: 'https://bailian.console.aliyun.com/',
    label: '通义千问 (DashScope)',
    provider: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    defaultFastModel: 'qwen-turbo'
  },
  {
    id: 'moonshot',
    keyUrl: 'https://platform.moonshot.cn/',
    label: 'Kimi (Moonshot)',
    provider: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    defaultFastModel: 'moonshot-v1-8k'
  },
  {
    id: 'openrouter',
    keyUrl: 'https://openrouter.ai/keys',
    label: 'OpenRouter',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    defaultFastModel: 'openai/gpt-4o-mini'
  },
  {
    id: 'anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    label: 'Anthropic Claude',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-7-sonnet-latest',
    defaultFastModel: 'claude-3-5-haiku-latest'
  },
  {
    id: 'google',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    label: 'Google Gemini',
    provider: 'google',
    baseUrl: '',
    defaultModel: 'gemini-2.5-pro',
    defaultFastModel: 'gemini-2.5-flash'
  },
  {
    id: 'ollama',
    label: 'Ollama (本地模型)',
    provider: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    defaultFastModel: 'qwen2.5:7b'
  }
]

export const AI_CATEGORY_META: Record<
  AiCategory,
  { label: string; colorClass: string; dotClass: string }
> = {
  important: {
    label: '重要',
    colorClass: 'bg-red-500/10 text-red-600 dark:text-red-400',
    dotClass: 'bg-red-500'
  },
  work: {
    label: '工作',
    colorClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    dotClass: 'bg-blue-500'
  },
  personal: {
    label: '个人',
    colorClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    dotClass: 'bg-emerald-500'
  },
  finance: {
    label: '账单财务',
    colorClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
    dotClass: 'bg-amber-500'
  },
  notification: {
    label: '系统通知',
    colorClass: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    dotClass: 'bg-purple-500'
  },
  newsletter: {
    label: '订阅推广',
    colorClass: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400',
    dotClass: 'bg-zinc-400'
  },
  other: {
    label: '其他',
    colorClass: 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-400',
    dotClass: 'bg-zinc-400'
  }
}
