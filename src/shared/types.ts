export type MailProviderId =
  | 'qq'
  | '163'
  | '126'
  | 'gmail'
  | 'outlook'
  | 'icloud'
  | 'tencent-exmail'
  | 'aliyun'
  | 'custom'

export type AiCategory =
  | 'important'
  | 'work'
  | 'personal'
  | 'finance'
  | 'notification'
  | 'newsletter'
  | 'other'

export type AiPriority = 'high' | 'medium' | 'low'

/** 邮件所在文件夹（本地视图分类） */
export type MailFolder = 'INBOX' | 'Sent' | 'Drafts' | 'Trash' | 'Junk' | 'Archive'

export interface Account {
  id: string
  name: string
  email: string
  provider: MailProviderId
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  username: string
  hasPassword?: boolean
  createdAt: string
  lastSyncAt: string | null
  syncStatus: 'idle' | 'syncing' | 'partial' | 'error'
  lastError: string | null
}

export interface AccountInput {
  id?: string
  name: string
  email: string
  provider: MailProviderId
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  username: string
  password?: string
}

/** 通讯录联系人：来自收发邮件自动积累，也可手动添加 */
export interface Contact {
  email: string
  name: string
  /** 累计出现次数，用于联想排序 */
  useCount: number
  lastUsedAt: string
  source: 'sent' | 'received' | 'manual'
}

export interface ContactInput {
  email: string
  name?: string
}

export interface EmailAttachment {
  /** 稳定的附件标识（用于下载/打开） */
  id: string
  filename: string
  contentType: string
  size: number
}

export interface EmailMessage {
  id: string
  accountId: string
  folder: string
  uid: number
  messageId: string
  inReplyTo: string | null
  fromName: string
  fromAddress: string
  toAddresses: string
  ccAddresses: string
  subject: string
  snippet: string
  textBody: string
  htmlBody: string
  date: string
  isRead: boolean
  isStarred: boolean
  spamReason?: string | null
  isArchived: boolean
  isDeleted: boolean
  hasAttachments: boolean
  attachments: EmailAttachment[]
  aiCategory: AiCategory | null
  aiPriority: AiPriority | null
  aiSummary: string | null
  aiActionItems: string[]
  aiNeedsReply: boolean
  aiProcessedAt: string | null
}

/** 列表视图只需要摘要字段，避免把整封正文序列化到渲染进程 */
export type EmailSummary = Omit<EmailMessage, 'textBody' | 'htmlBody'>

export interface EmailListFilter {
  accountId?: string
  folder?: 'inbox' | 'starred' | 'archive' | 'spam' | 'sent' | 'drafts' | 'trash' | 'all'
  aiCategory?: AiCategory
  needsReply?: boolean
  unreadOnly?: boolean
  search?: string
  limit?: number
  offset?: number
}

export interface EmailListResult {
  emails: EmailSummary[]
  total: number
  hasMore: boolean
}

export interface Draft {
  id: string
  accountId: string
  toAddresses: string
  ccAddresses: string
  bccAddresses: string
  subject: string
  /** 纯文本正文（用于搜索/摘要与纯文本客户端） */
  body: string
  /** 富文本正文（HTML），为空时回退到 body */
  bodyHtml: string
  inReplyToEmailId: string | null
  createdBy: 'user' | 'ai' | 'mcp'
  attachments: EmailAttachment[]
  createdAt: string
  updatedAt: string
}

export type AiProviderType = 'openai-compatible' | 'anthropic' | 'google'

export interface AiConfig {
  provider: AiProviderType
  baseUrl: string
  apiKey: string
  hasApiKey?: boolean
  model: string
  fastModel: string
  autoTriageOnSync: boolean
  maxEmailsPerSync: number
}

export type AiRuleAction = 'archive' | 'star' | 'mark_read' | 'categorize'

export interface AiRule {
  id: string
  name: string
  instruction: string
  action: AiRuleAction
  targetCategory: AiCategory | null
  enabled: boolean
  createdAt: string
  updatedAt?: string
}

export interface McpConfig {
  enabled: boolean
  port: number
  token: string
  allowSendEmail: boolean
  readOnly: boolean
}

export interface McpActivityLog {
  id: string
  timestamp: string
  tool: string
  summary: string
  status: 'ok' | 'error'
}

export interface McpStatus {
  running: boolean
  port: number
  endpointUrl: string
  token: string
  allowSendEmail: boolean
  readOnly: boolean
  bridgeScriptPath: string
  recentLogs: McpActivityLog[]
  /** 最近一次启动/切换失败的原因（成功启动后清空） */
  lastError?: string | null
}

export interface ActionLog {
  id: string
  actor: 'user' | 'ai' | 'mcp'
  action: string
  targetId: string
  detail: string
  createdAt: string
}

export interface OutgoingAttachmentInput {
  id?: string
  filename: string
  contentType: string
  size: number
  /** 本地暂存文件绝对路径（由主进程在发送/存草稿时读取） */
  path: string
}

export interface SendEmailInput {
  accountId: string
  to: string
  cc?: string
  bcc?: string
  subject: string
  text: string
  html?: string
  inReplyTo?: string
  references?: string
  draftId?: string
  attachments?: OutgoingAttachmentInput[]
}

export interface AiTriageResult {
  spamReason: string | null
  category: AiCategory
  priority: AiPriority
  summary: string
  actionItems: string[]
  needsReply: boolean
}

export interface SyncResult {
  accountId: string
  fetched: number
  triaged: number
  folders?: Record<string, number>
  error?: string
}

export type NewMailNotifyMode = 'all' | 'important' | 'off'

export interface AppPreferences {
  newMailNotify: NewMailNotifyMode
  dockBadgeEnabled: boolean
  autoSyncEnabled: boolean
  syncIntervalMinutes: number
  updatedAt?: string
}

export interface ICloudSyncConfig {
  enabled: boolean
  syncPreferences: boolean
  syncRules: boolean
  syncAccountsMeta: boolean
  syncTriage: boolean
}

export interface ICloudSyncStatus extends ICloudSyncConfig {
  available: boolean
  syncDir: string
  lastSyncAt: string | null
  lastError: string | null
  syncing: boolean
}

export interface ICloudSyncResult {
  ok: boolean
  pulled: { rules: number; accounts: number; triage: number; preferences: boolean }
  pushed: { rules: number; accounts: number; triage: number; preferences: boolean }
  error?: string
}

export interface FolderCounts {
  spam: number
  inbox: number
  unread: number
  starred: number
  needsReply: number
  archive: number
  drafts: number
  trash: number
  sent: number
  categories: Record<string, number>
}

export interface MailReport {
  from: string
  through: string
  received: number
  important: number
  pending: number
  subjects: string[]
}

export interface ReportState {
  enabled: boolean
  time: string
  nextDue: string
  last: MailReport | null
}

export type TranslateTargetLang = 'zh-CN' | 'en' | 'ja' | 'ko' | 'zh-TW' | 'fr' | 'de' | 'es'

export interface EmailTranslationResult {
  emailId: string
  targetLang: TranslateTargetLang
  detectedSourceLang?: string
  translatedSubject: string
  translatedBody: string
  truncated?: boolean
  translatedAt: string
}

export type AgentTarget =
  | 'cursor'
  | 'claude-code'
  | 'claude'
  | 'codex'
  | 'antigravity'
  | 'windsurf'
  | 'workbuddy'
  | 'dsh'

export interface AgentIntegrationInfo {
  id: AgentTarget
  name: string
  transport: 'http' | 'stdio'
  configPath: string
  detected: boolean
  configured: boolean
  needsUpdate: boolean
  reloadHint: string
}

export interface AgentSetupResult {
  ok: boolean
  target: AgentTarget
  configPath: string
  message: string
}
