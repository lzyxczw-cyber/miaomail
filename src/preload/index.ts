import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  Account,
  AccountInput,
  ActionLog,
  AgentIntegrationInfo,
  AgentSetupResult,
  AgentTarget,
  AiConfig,
  AiRule,
  AppPreferences,
  ContactListResult,
  ContactSuggestion,
  Draft,
  EmailListFilter,
  EmailListResult,
  EmailMessage,
  EmailTranslationResult,
  FolderCounts,
  HtmlTranslationBatchRequest,
  HtmlTranslationBatchResult,
  ICloudSyncConfig,
  ICloudSyncResult,
  ICloudSyncStatus,
  McpActivityLog,
  McpConfig,
  McpStatus,
  ReportState,
  MailReport,
  SendEmailInput,
  SyncResult,
  TranslateTargetLang
} from '@shared/types'

export interface PickedAttachment {
  id: string
  filename: string
  contentType: string
  size: number
  path: string
}

export interface StageAttachmentsResult {
  attachments: PickedAttachment[]
  errors: string[]
}

/** 拖拽进来的虚拟文件（没有磁盘路径）改用内容上传 */
export interface DroppedFilePayload {
  filename: string
  contentType?: string
  base64: string
}

export const mailAgentApi = {
  report: {
    state: (): Promise<ReportState> => ipcRenderer.invoke('report:state'),
    configure: (enabled: boolean, time: string): Promise<ReportState> =>
      ipcRenderer.invoke('report:configure', enabled, time),
    preview: (): Promise<MailReport> => ipcRenderer.invoke('report:preview')
  },
  accounts: {
    list: (): Promise<Account[]> => ipcRenderer.invoke('accounts:list'),
    save: (input: AccountInput): Promise<Account> => ipcRenderer.invoke('accounts:save', input),
    delete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('accounts:delete', id),
    test: (input: AccountInput): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('accounts:test', input),
    seedDemo: (): Promise<{ account: Account; count: number }> => ipcRenderer.invoke('accounts:seedDemo')
  },
  mail: {
    syncAccount: (accountId: string, retryFailedOnly = false): Promise<SyncResult> =>
      ipcRenderer.invoke('mail:syncAccount', accountId, retryFailedOnly),
    syncAll: (): Promise<SyncResult[]> => ipcRenderer.invoke('mail:syncAll'),
    pushFlags: (accountId: string): Promise<{ pushed: number; failed: number }> =>
      ipcRenderer.invoke('mail:pushFlags', accountId),
    backfill: (
      accountId: string,
      folder: 'INBOX' | 'Sent' | 'Junk' | 'Trash'
    ): Promise<{ fetched: number; hasMore: boolean }> => ipcRenderer.invoke('mail:backfill', accountId, folder),
    onFlagSync: (cb: (payload: { accountId: string; pushed: number; failed: number }) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, payload: { accountId: string; pushed: number; failed: number }) =>
        cb(payload)
      ipcRenderer.on('mail:flagSync', listener)
      return () => ipcRenderer.removeListener('mail:flagSync', listener)
    },
    onOpenEmail: (cb: (emailId: string) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, emailId: string) => cb(emailId)
      ipcRenderer.on('mail:openEmail', listener)
      return () => ipcRenderer.removeListener('mail:openEmail', listener)
    },
    onSynced: (cb: () => void): (() => void) => {
      const listener = () => cb()
      ipcRenderer.on('mail:synced', listener)
      return () => ipcRenderer.removeListener('mail:synced', listener)
    }
  },
  prefs: {
    get: (): Promise<AppPreferences> => ipcRenderer.invoke('prefs:get'),
    save: (patch: Partial<AppPreferences>): Promise<AppPreferences> => ipcRenderer.invoke('prefs:save', patch)
  },
  icloud: {
    status: (): Promise<ICloudSyncStatus> => ipcRenderer.invoke('icloud:status'),
    configure: (patch: Partial<ICloudSyncConfig>): Promise<ICloudSyncStatus> =>
      ipcRenderer.invoke('icloud:configure', patch),
    syncNow: (): Promise<ICloudSyncResult> => ipcRenderer.invoke('icloud:syncNow'),
    openFolder: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('icloud:openFolder')
  },
  emails: {
    restoreSpam: (id: string): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:restoreSpam', id),
    markSpam: (id: string, reason: string): Promise<EmailMessage | null> =>
      ipcRenderer.invoke('emails:markSpam', id, reason),
    list: (filter?: EmailListFilter): Promise<EmailListResult> => ipcRenderer.invoke('emails:list', filter),
    get: (id: string): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:get', id),
    counts: (accountId?: string): Promise<FolderCounts> => ipcRenderer.invoke('emails:counts', accountId),
    updateFlags: (
      id: string,
      patch: Partial<{ isRead: boolean; isStarred: boolean; isArchived: boolean; isDeleted: boolean; aiCategory: string | null }>
    ): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:updateFlags', id, patch),
    trash: (id: string): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:trash', id),
    restore: (id: string): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:restore', id),
    deleteForever: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('emails:deleteForever', id),
    send: (input: SendEmailInput): Promise<{ messageId: string }> => ipcRenderer.invoke('emails:send', input)
  },
  attachments: {
    pick: (): Promise<PickedAttachment[]> => ipcRenderer.invoke('attachments:pick'),
    /** 拖拽添加：按本地路径暂存 */
    stagePaths: (paths: string[]): Promise<StageAttachmentsResult> =>
      ipcRenderer.invoke('attachments:stagePaths', paths),
    /** 拖拽添加：按文件内容暂存（网页图片、照片等没有本地路径的拖拽） */
    stageFiles: (files: DroppedFilePayload[]): Promise<StageAttachmentsResult> =>
      ipcRenderer.invoke('attachments:stageFiles', files),
    /**
     * 取拖拽文件在磁盘上的真实路径（Electron 32 起不再提供 File.path）。
     * 拿不到路径时返回空字符串，渲染进程会改用 stageFiles 传内容。
     */
    pathsForFiles: (files: unknown[]): string[] => {
      if (!Array.isArray(files)) return []
      return files.map((file) => {
        try {
          return webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]) || ''
        } catch {
          return ''
        }
      })
    },
    open: (emailId: string, attachmentId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('attachments:open', emailId, attachmentId),
    save: (
      emailId: string,
      attachmentId: string,
      filename: string
    ): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }> =>
      ipcRenderer.invoke('attachments:save', emailId, attachmentId, filename),
    reveal: (emailId: string, attachmentId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('attachments:reveal', emailId, attachmentId),
    discard: (attachments: Array<{ path: string }>): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('attachments:discard', attachments)
  },
  drafts: {
    list: (accountId?: string): Promise<Draft[]> => ipcRenderer.invoke('drafts:list', accountId),
    save: (input: {
      id?: string
      accountId: string
      toAddresses: string
      ccAddresses?: string
      bccAddresses?: string
      subject: string
      body: string
      bodyHtml?: string
      inReplyToEmailId?: string | null
      createdBy?: 'user' | 'ai' | 'mcp'
      attachments?: Array<{ id?: string; filename: string; contentType: string; size: number; path?: string }>
    }): Promise<Draft> => ipcRenderer.invoke('drafts:save', input),
    delete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('drafts:delete', id)
  },
  contacts: {
    /** 收件人联想：空查询返回最近联系人 */
    search: (query: string, limit?: number): Promise<ContactSuggestion[]> =>
      ipcRenderer.invoke('contacts:search', query, limit),
    /** 通讯录管理页：支持搜索与分页 */
    list: (query?: string, limit?: number, offset?: number): Promise<ContactListResult> =>
      ipcRenderer.invoke('contacts:list', query, limit, offset),
    remove: (email: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('contacts:remove', email)
  },
  ai: {
    listModels: (input: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>): Promise<string[]> =>
      ipcRenderer.invoke('ai:listModels', input),
    onProgress: (cb: (failed: number) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, failed: number) => cb(failed)
      ipcRenderer.on('ai:progress', listener)
      return () => {
        ipcRenderer.removeListener('ai:progress', listener)
      }
    },
    getConfig: (): Promise<AiConfig> => ipcRenderer.invoke('ai:getConfig'),
    saveConfig: (input: Partial<AiConfig>): Promise<AiConfig> => ipcRenderer.invoke('ai:saveConfig', input),
    testConnection: (override?: Partial<AiConfig>): Promise<{ ok: boolean; reply?: string; error?: string }> =>
      ipcRenderer.invoke('ai:testConnection', override),
    triageEmail: (emailId: string): Promise<EmailMessage> => ipcRenderer.invoke('ai:triageEmail', emailId),
    triageBatch: (accountId?: string, limit?: number): Promise<{ count: number; failed: number }> =>
      ipcRenderer.invoke('ai:triageBatch', accountId, limit),
    draftReply: (
      emailId: string,
      tone: 'professional' | 'concise' | 'friendly',
      userHint?: string
    ): Promise<{ subject: string; body: string }> => ipcRenderer.invoke('ai:draftReply', emailId, tone, userHint),
    chatInbox: (
      question: string,
      history: Array<{ role: 'user' | 'assistant'; content: string }>
    ): Promise<{
      answer: string
      referencedEmails: Array<{ id: string; subject: string; fromName: string; date: string }>
    }> => ipcRenderer.invoke('ai:chatInbox', question, history),
    getTranslation: (emailId: string, targetLang: TranslateTargetLang): Promise<EmailTranslationResult | null> =>
      ipcRenderer.invoke('ai:getTranslation', emailId, targetLang),
    translateEmail: (
      emailId: string,
      targetLang: TranslateTargetLang,
      force?: boolean
    ): Promise<EmailTranslationResult> => ipcRenderer.invoke('ai:translateEmail', emailId, targetLang, force),
    /** 分批翻译 HTML 正文片段（保留 [[n]] 内联标记），用于「在 HTML 里直接翻译」 */
    translateHtmlBatch: (
      targetLang: TranslateTargetLang,
      request: HtmlTranslationBatchRequest
    ): Promise<HtmlTranslationBatchResult> => ipcRenderer.invoke('ai:translateHtmlBatch', targetLang, request),
    /** 保存 HTML 分段译文缓存，下次打开邮件无需重新请求模型 */
    saveHtmlTranslation: (result: EmailTranslationResult): Promise<EmailTranslationResult> =>
      ipcRenderer.invoke('ai:saveHtmlTranslation', result)
  },
  rules: {
    list: (): Promise<AiRule[]> => ipcRenderer.invoke('rules:list'),
    save: (input: {
      id?: string
      name: string
      instruction: string
      action: AiRule['action']
      targetCategory?: AiRule['targetCategory']
      enabled?: boolean
    }): Promise<AiRule> => ipcRenderer.invoke('rules:save', input),
    delete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('rules:delete', id)
  },
  mcp: {
    listAgents: (): Promise<AgentIntegrationInfo[]> => ipcRenderer.invoke('mcp:listAgents'),
    installAgent: (target: AgentTarget): Promise<AgentSetupResult> => ipcRenderer.invoke('mcp:installAgent', target),
    uninstallAgent: (target: AgentTarget): Promise<AgentSetupResult> => ipcRenderer.invoke('mcp:uninstallAgent', target),
    syncAgents: (): Promise<{ updated: AgentTarget[]; failed: Array<{ target: AgentTarget; error: string }> }> =>
      ipcRenderer.invoke('mcp:syncAgents'),
    revealAgentConfig: (target: AgentTarget): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('mcp:revealAgentConfig', target),
    testConnection: (): Promise<{ ok: boolean; toolCount?: number; error?: string }> =>
      ipcRenderer.invoke('mcp:testConnection'),
    getStatus: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:getStatus'),
    updateConfig: (input: Partial<McpConfig>): Promise<McpStatus> => ipcRenderer.invoke('mcp:updateConfig', input),
    rotateToken: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:rotateToken'),
    onActivity: (cb: (log: McpActivityLog) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, log: McpActivityLog) => cb(log)
      ipcRenderer.on('mcp:activity', listener)
      return () => ipcRenderer.removeListener('mcp:activity', listener)
    }
  },
  logs: {
    list: (limit?: number): Promise<ActionLog[]> => ipcRenderer.invoke('logs:list', limit)
  },
  shell: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url)
  },
  app: {
    flush: (): Promise<{ ok: boolean; saveError: string | null }> => ipcRenderer.invoke('app:flush')
  }
}

export type MailAgentApi = typeof mailAgentApi

contextBridge.exposeInMainWorld('mailAgent', mailAgentApi)
