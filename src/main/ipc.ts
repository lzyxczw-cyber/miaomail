import { configureAgent, type AgentTarget, type SetupAction } from './services/agent-setup'
import { app, BrowserWindow, ipcMain, shell } from 'electron'
import crypto from 'crypto'
import type {
  AccountInput,
  AiConfig,
  AiRule,
  EmailListFilter,
  McpConfig,
  SendEmailInput
} from '@shared/types'
import type { DatabaseService } from './services/db'
import type { MailService } from './services/mail'
import type { AiService } from './services/ai'
import type { LocalMcpService } from './services/mcp'

export function registerIpcHandlers(
  db: DatabaseService,
  mail: MailService,
  ai: AiService,
  mcp: LocalMcpService
): void {
  ipcMain.handle('report:state', () => db.getReportState())
  ipcMain.handle('report:configure', (_e, enabled: boolean, time: string) => db.configureReport(enabled, time))
  ipcMain.handle('report:preview', () => db.previewReport())

  // Accounts
  ipcMain.handle('accounts:list', () => db.listAccounts())
  ipcMain.handle('accounts:save', (_e, input: AccountInput) => db.saveAccount(input))
  ipcMain.handle('accounts:delete', (_e, id: string) => {
    db.deleteAccount(id)
    return { ok: true }
  })
  ipcMain.handle('accounts:test', (_e, input: AccountInput) => mail.testConnection(input))
  ipcMain.handle('accounts:seedDemo', () => db.seedDemoData())

  let lastBatch = Promise.resolve()
  function triage(accountId?: string, limit?: number) {
    const broadcast = (failed: number) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('ai:progress', failed)
      }
    }
    const batch = lastBatch.then(async () => {
      let failed = 0
      const count = await ai.triageBatch(accountId, limit, ok => {
        if (!ok) failed++
        broadcast(0)
      })
      if (failed) broadcast(failed)
      return { count, failed }
    })
    lastBatch = batch.then(() => {}, () => {})
    return batch
  }

  const activeSyncs = new Map<string, Promise<{ accountId: string; fetched: number; triaged: number }>>()
  function sync(accountId: string) {
    const active = activeSyncs.get(accountId)
    if (active) return active
    const task = mail.syncAccount(accountId).then(({ fetched }) => {
      const cfg = db.getAiConfig(false)
      if (cfg.autoTriageOnSync) {
        void triage(accountId, cfg.maxEmailsPerSync).catch(err => console.warn('[ai] 分拣失败', err))
      }
      return { accountId, fetched, triaged: 0 }
    }).finally(() => activeSyncs.delete(accountId))
    activeSyncs.set(accountId, task)
    return task
  }
  let polling = false
  async function syncForTriage() {
    if (polling) return
    const cfg = db.getAiConfig(false)
    if (!cfg.autoTriageOnSync) return
    const localModel = cfg.provider === 'openai-compatible' &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.baseUrl)
    if (!cfg.hasApiKey && !localModel) return
    polling = true
    try {
      for (const account of db.listAccounts()) {
        if (!db.getAiConfig(false).autoTriageOnSync) break
        if (account.imapHost === 'imap.demo.local') continue
        try {
          await sync(account.id)
          for (const window of BrowserWindow.getAllWindows()) window.webContents.send('ai:progress', 0)
        } catch (err) {
          console.warn('[mail] 后台同步失败', err instanceof Error ? err.message : String(err))
        }
      }
      await lastBatch
    } finally {
      polling = false
    }
  }
  const pollTimer = setInterval(() => {
    void syncForTriage().catch(err => console.warn('[mail] 后台分类失败', err))
  }, 5 * 60_000)
  app.once('before-quit', () => clearInterval(pollTimer))
  ipcMain.handle('mail:syncAccount', (_e, id: string) => sync(id))
  ipcMain.handle('mail:syncAll', async () => {
    const results = []
    for (const { id } of db.listAccounts()) {
      try {
        results.push(await sync(id))
      } catch (err) {
        results.push({ accountId: id, fetched: 0, triaged: 0, error: String(err) })
      }
    }
    return results
  })

  // Emails
  ipcMain.handle('emails:restoreSpam', (_e, id: string) => db.restoreSpam(id))
  ipcMain.handle('emails:list', (_e, filter?: EmailListFilter) => db.listEmails(filter))
  ipcMain.handle('emails:get', (_e, id: string) => db.getEmailById(id))
  ipcMain.handle('emails:counts', (_e, accountId?: string) => db.getFolderCounts(accountId))
  ipcMain.handle(
    'emails:updateFlags',
    (
      _e,
      id: string,
      patch: Partial<{ isRead: boolean; isStarred: boolean; isArchived: boolean }>
    ) => db.updateEmailFlags(id, patch, 'user')
  )
  ipcMain.handle('emails:send', (_e, input: SendEmailInput) => mail.sendEmail(input, 'user'))

  // Drafts
  ipcMain.handle('drafts:list', (_e, accountId?: string) => db.listDrafts(accountId))
  ipcMain.handle(
    'drafts:save',
    (
      _e,
      input: {
        id?: string
        accountId: string
        toAddresses: string
        ccAddresses?: string
        subject: string
        body: string
        inReplyToEmailId?: string | null
      }
    ) => db.saveDraft({ ...input, createdBy: 'user' })
  )
  ipcMain.handle('drafts:delete', (_e, id: string) => {
    db.deleteDraft(id)
    return { ok: true }
  })

  // AI
  ipcMain.handle('ai:listModels', (_e, input: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>) => ai.listModels(input))
  ipcMain.handle('ai:getConfig', () => db.getAiConfig(false))
  ipcMain.handle('ai:saveConfig', (_e, input: Partial<AiConfig>) => db.saveAiConfig(input))
  ipcMain.handle('ai:testConnection', (_e, override?: Partial<AiConfig>) =>
    ai.testConnection(override)
  )
  ipcMain.handle('ai:triageEmail', (_e, emailId: string) => ai.triageEmail(emailId))
  ipcMain.handle('ai:triageBatch', (_e, accountId?: string, limit?: number) =>
    triage(accountId, limit)
  )
  ipcMain.handle(
    'ai:draftReply',
    (
      _e,
      emailId: string,
      tone: 'professional' | 'concise' | 'friendly',
      userHint?: string
    ) => ai.draftReply(emailId, tone, userHint)
  )
  ipcMain.handle(
    'ai:chatInbox',
    (
      _e,
      question: string,
      history: Array<{ role: 'user' | 'assistant'; content: string }>
    ) => ai.chatWithInbox(question, history)
  )

  // AI Rules
  ipcMain.handle('rules:list', () => db.listRules())
  ipcMain.handle(
    'rules:save',
    (
      _e,
      input: {
        id?: string
        name: string
        instruction: string
        action: AiRule['action']
        targetCategory?: AiRule['targetCategory']
        enabled?: boolean
      }
    ) => db.saveRule(input)
  )
  ipcMain.handle('rules:delete', (_e, id: string) => {
    db.deleteRule(id)
    return { ok: true }
  })

  // MCP
  ipcMain.handle('mcp:configureAgent', (event, target: AgentTarget, action: SetupAction) =>
    configureAgent(mcp.getStatus(), target, action, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('mcp:getStatus', () => mcp.getStatus())
  ipcMain.handle('mcp:updateConfig', async (_e, input: Partial<McpConfig>) => {
    db.saveMcpConfig(input)
    await mcp.start()
    return mcp.getStatus()
  })
  ipcMain.handle('mcp:rotateToken', async () => {
    const newToken = crypto.randomBytes(24).toString('hex')
    db.saveMcpConfig({ token: newToken })
    return mcp.getStatus()
  })

  // Utility
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
      return shell.openExternal(url)
    }
    return undefined
  })
}
