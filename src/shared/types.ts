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
  createdAt: string
  lastSyncAt: string | null
  syncStatus: 'idle' | 'syncing' | 'error'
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
  hasAttachments: boolean
  attachments: EmailAttachment[]
  aiCategory: AiCategory | null
  aiPriority: AiPriority | null
  aiSummary: string | null
  aiActionItems: string[]
  aiNeedsReply: boolean
  aiProcessedAt: string | null
}

export interface EmailListFilter {
  accountId?: string
  folder?: 'inbox' | 'starred' | 'archive' | 'spam' | 'sent' | 'all'
  aiCategory?: AiCategory
  needsReply?: boolean
  unreadOnly?: boolean
  search?: string
  limit?: number
  offset?: number
}

export interface Draft {
  id: string
  accountId: string
  toAddresses: string
  ccAddresses: string
  subject: string
  body: string
  inReplyToEmailId: string | null
  createdBy: 'user' | 'ai' | 'mcp'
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
}

export interface McpConfig {
  enabled: boolean
  port: number
  token: string
  allowSendEmail: boolean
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
  bridgeScriptPath: string
  recentLogs: McpActivityLog[]
}

export interface ActionLog {
  id: string
  actor: 'user' | 'ai' | 'mcp'
  action: string
  targetId: string
  detail: string
  createdAt: string
}

export interface SendEmailInput {
  accountId: string
  to: string
  cc?: string
  subject: string
  text: string
  html?: string
  inReplyTo?: string
  draftId?: string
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
