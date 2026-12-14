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

/**
 * HTML 正文中的一条翻译片段。
 * 同一段可见文字常被内联标签切成多个文本节点，source / target 用 [[n]] 标记分隔这些文本节点，
 * 渲染进程按标记把译文精确回填到原来的 DOM 节点上，因此不会改动邮件排版。
 */
export interface HtmlTranslationSegment {
  /** 同一封邮件内稳定序号，从 1 开始递增（0 号保留给主题） */
  id: number
  /** 送给模型翻译的原文；多个文本节点时形如 `Hello [[1]]world[[2]]` */
  source: string
  /** 模型返回的译文；多文本节点时保留相同数量的 [[n]] 标记 */
  target: string
}

/** 缓存在 email_translations.html_translation_json 字段里的 HTML 译文数据 */
export interface HtmlTranslationCache {
  /** 分段算法版本，版本不一致时旧缓存自动失效并重新翻译 */
  version: number
  /** 净化后正文的指纹，不一致时说明邮件正文或净化规则已变化 */
  htmlHash: string
  /** 已跳过（本来就是目标语言、或纯数字/符号）的片段数 */
  skipped: number
  /** 正文较长，只翻译了前 12,000 字 */
  truncated?: boolean
  /** 主题译文（HTML 路径下主题和正文一起翻译） */
  translatedSubject?: string
  segments: HtmlTranslationSegment[]
}

export interface EmailTranslationResult {
  emailId: string
  targetLang: TranslateTargetLang
  detectedSourceLang?: string
  translatedSubject: string
  translatedBody: string
  truncated?: boolean
  translatedAt: string
  /** HTML 分段译文缓存；老版本缓存或纯文本邮件没有这个字段 */
  html?: HtmlTranslationCache
}

/** 一批待翻译片段的请求（渲染进程 → 主进程 AI） */
export interface HtmlTranslationBatchRequest {
  /** 给模型参考的上下文（主题、收件人、正文开头），可为空 */
  context?: string
  segments: Array<{ id: number; text: string }>
}

export interface HtmlTranslationBatchResult {
  detectedSourceLang?: string
  translations: Array<{ id: number; text: string }>
}

/** 通讯录里的一个地址（渲染进程做收件人联想） */
export interface ContactSuggestion {
  email: string
  name: string
  /** 作为收件人发送过多少次 */
  sentCount: number
  /** 作为来信发件人出现过多少次 */
  receivedCount: number
  lastUsedAt: string
}

/** 通讯录管理页使用的完整记录 */
export interface ContactRecord extends ContactSuggestion {
  createdAt: string
  updatedAt: string
}

export interface ContactListResult {
  contacts: ContactRecord[]
  total: number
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
