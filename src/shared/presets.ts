import type { AiCategory, AiProviderType, MailProviderId } from './types'

export interface MailProviderPreset {
  id: MailProviderId
  label: string
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  hint: string
}

export const MAIL_PROVIDER_PRESETS: MailProviderPreset[] = [
  {
    id: 'qq',
    label: 'QQ 邮箱',
    imapHost: 'imap.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需在 QQ 邮箱网页版 → 设置 → 账户中开启 IMAP/SMTP，密码填写 16 位授权码。'
  },
  {
    id: '163',
    label: '网易 163 邮箱',
    imapHost: 'imap.163.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.163.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需在 163 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。'
  },
  {
    id: '126',
    label: '网易 126 邮箱',
    imapHost: 'imap.126.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.126.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需在 126 邮箱网页版开启 IMAP/SMTP 服务，密码填写客户端授权密码。'
  },
  {
    id: 'gmail',
    label: 'Gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需开启 Google 两步验证并生成「应用专用密码 (App Password)」作为密码填入。'
  },
  {
    id: 'outlook',
    label: 'Outlook / Hotmail',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    hint: '支持应用密码或组织允许的 IMAP/SMTP 登录。'
  },
  {
    id: 'icloud',
    label: 'iCloud Mail',
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    smtpSecure: false,
    hint: '需前往 appleid.apple.com 生成「App 专用密码」。'
  },
  {
    id: 'tencent-exmail',
    label: '腾讯企业邮',
    imapHost: 'imap.exmail.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.exmail.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '开启微信安全登录后需在企业邮设置中生成客户端专用密码。'
  },
  {
    id: 'aliyun',
    label: '阿里企业邮',
    imapHost: 'imap.qiye.aliyun.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qiye.aliyun.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '使用阿里企业邮箱账号及密码或三方客户端安全密码。'
  },
  {
    id: 'custom',
    label: '自定义 IMAP / SMTP',
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    hint: '适用于自建邮局或任意标准 IMAP/SMTP 服务商。'
  }
]

export interface AiProviderPreset {
  id: string
  label: string
  provider: AiProviderType
  baseUrl: string
  defaultModel: string
  defaultFastModel: string
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    provider: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    defaultFastModel: 'deepseek-chat'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o',
    defaultFastModel: 'gpt-4o-mini'
  },
  {
    id: 'qwen',
    label: '通义千问 (DashScope)',
    provider: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    defaultFastModel: 'qwen-turbo'
  },
  {
    id: 'moonshot',
    label: 'Kimi (Moonshot)',
    provider: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    defaultFastModel: 'moonshot-v1-8k'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    provider: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-3.7-sonnet',
    defaultFastModel: 'openai/gpt-4o-mini'
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-7-sonnet-latest',
    defaultFastModel: 'claude-3-5-haiku-latest'
  },
  {
    id: 'google',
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
