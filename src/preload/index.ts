import { contextBridge, ipcRenderer } from 'electron'
import type {
  Account,
  AccountInput,
  AiConfig,
  AiRule,
  Draft,
  EmailListFilter,
  EmailMessage,
  FolderCounts,
  McpActivityLog,
  McpConfig,
  McpStatus,
  ReportState,
  MailReport,
  SendEmailInput,
  SyncResult
} from '@shared/types'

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
    test: (input: AccountInput): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke('accounts:test', input),
    seedDemo: (): Promise<{ account: Account; count: number }> =>
      ipcRenderer.invoke('accounts:seedDemo')
  },
  mail: {
    syncAccount: (accountId: string): Promise<SyncResult> =>
      ipcRenderer.invoke('mail:syncAccount', accountId),
    syncAll: (): Promise<SyncResult[]> => ipcRenderer.invoke('mail:syncAll')
  },
  emails: {
    restoreSpam: (id: string): Promise<void> => ipcRenderer.invoke('emails:restoreSpam', id),
    list: (filter?: EmailListFilter): Promise<EmailMessage[]> =>
      ipcRenderer.invoke('emails:list', filter),
    get: (id: string): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:get', id),
    counts: (accountId?: string): Promise<FolderCounts> =>
      ipcRenderer.invoke('emails:counts', accountId),
    updateFlags: (
      id: string,
      patch: Partial<{ isRead: boolean; isStarred: boolean; isArchived: boolean }>
    ): Promise<EmailMessage | null> => ipcRenderer.invoke('emails:updateFlags', id, patch),
    send: (input: SendEmailInput): Promise<{ messageId: string }> =>
      ipcRenderer.invoke('emails:send', input)
  },
  drafts: {
    list: (accountId?: string): Promise<Draft[]> => ipcRenderer.invoke('drafts:list', accountId),
    save: (input: {
      id?: string
      accountId: string
      toAddresses: string
      ccAddresses?: string
      subject: string
      body: string
      inReplyToEmailId?: string | null
    }): Promise<Draft> => ipcRenderer.invoke('drafts:save', input),
    delete: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('drafts:delete', id)
  },
  ai: {
    listModels: (input: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>): Promise<string[]> =>
      ipcRenderer.invoke('ai:listModels', input),
    onProgress: (cb: (failed: number) => void) => {
      const listener = (_e: Electron.IpcRendererEvent, failed: number) => cb(failed)
      ipcRenderer.on('ai:progress', listener)
      return () => { ipcRenderer.removeListener('ai:progress', listener) }
    },
    getConfig: (): Promise<AiConfig> => ipcRenderer.invoke('ai:getConfig'),
    saveConfig: (input: Partial<AiConfig>): Promise<AiConfig> =>
      ipcRenderer.invoke('ai:saveConfig', input),
    testConnection: (
      override?: Partial<AiConfig>
    ): Promise<{ ok: boolean; reply?: string; error?: string }> =>
      ipcRenderer.invoke('ai:testConnection', override),
    triageEmail: (emailId: string): Promise<EmailMessage> =>
      ipcRenderer.invoke('ai:triageEmail', emailId),
    triageBatch: (accountId?: string, limit?: number): Promise<{ count: number; failed: number }> =>
      ipcRenderer.invoke('ai:triageBatch', accountId, limit),
    draftReply: (
      emailId: string,
      tone: 'professional' | 'concise' | 'friendly',
      userHint?: string
    ): Promise<{ subject: string; body: string }> =>
      ipcRenderer.invoke('ai:draftReply', emailId, tone, userHint),
    chatInbox: (
      question: string,
      history: Array<{ role: 'user' | 'assistant'; content: string }>
    ): Promise<{
      answer: string
      referencedEmails: Array<{ id: string; subject: string; fromName: string; date: string }>
    }> => ipcRenderer.invoke('ai:chatInbox', question, history)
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
    configureAgent: (target: 'codex' | 'cursor' | 'claude', action: 'install' | 'share' | 'copy'): Promise<void> =>
      ipcRenderer.invoke('mcp:configureAgent', target, action),
    getStatus: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:getStatus'),
    updateConfig: (input: Partial<McpConfig>): Promise<McpStatus> =>
      ipcRenderer.invoke('mcp:updateConfig', input),
    rotateToken: (): Promise<McpStatus> => ipcRenderer.invoke('mcp:rotateToken'),
    onActivity: (cb: (log: McpActivityLog) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, log: McpActivityLog) => cb(log)
      ipcRenderer.on('mcp:activity', listener)
      return () => ipcRenderer.removeListener('mcp:activity', listener)
    }
  },
  shell: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:openExternal', url)
  }
}

export type MailAgentApi = typeof mailAgentApi

contextBridge.exposeInMainWorld('mailAgent', mailAgentApi)
