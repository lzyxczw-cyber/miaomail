import { ipcMain, shell } from 'electron'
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
  // Accounts
  ipcMain.handle('accounts:list', () => db.listAccounts())
  ipcMain.handle('accounts:save', (_e, input: AccountInput) => db.saveAccount(input))
  ipcMain.handle('accounts:delete', (_e, id: string) => {
    db.deleteAccount(id)
    return { ok: true }
  })
  ipcMain.handle('accounts:test', (_e, input: AccountInput) => mail.testConnection(input))
  ipcMain.handle('accounts:seedDemo', () => db.seedDemoData())

  // Sync
  ipcMain.handle('mail:syncAccount', async (_e, accountId: string) => {
    const { fetched } = await mail.syncAccount(accountId)
    let triaged = 0
    const aiCfg = db.getAiConfig(true)
    if (aiCfg.autoTriageOnSync && fetched > 0) {
      triaged = await ai.triageBatch(accountId, aiCfg.maxEmailsPerSync)
    }
    return { accountId, fetched, triaged }
  })

  ipcMain.handle('mail:syncAll', async () => {
    const accounts = db.listAccounts()
    const results = []
    for (const acc of accounts) {
      try {
        const { fetched } = await mail.syncAccount(acc.id)
        let triaged = 0
        const aiCfg = db.getAiConfig(true)
        if (aiCfg.autoTriageOnSync && fetched > 0) {
          triaged = await ai.triageBatch(acc.id, aiCfg.maxEmailsPerSync)
        }
        results.push({ accountId: acc.id, fetched, triaged })
      } catch (err) {
        results.push({
          accountId: acc.id,
          fetched: 0,
          triaged: 0,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }
    return results
  })

  // Emails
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
  ipcMain.handle('ai:getConfig', () => db.getAiConfig(false))
  ipcMain.handle('ai:saveConfig', (_e, input: Partial<AiConfig>) => db.saveAiConfig(input))
  ipcMain.handle('ai:testConnection', (_e, override?: Partial<AiConfig>) =>
    ai.testConnection(override)
  )
  ipcMain.handle('ai:triageEmail', (_e, emailId: string) => ai.triageEmail(emailId))
  ipcMain.handle('ai:triageBatch', (_e, accountId?: string, limit?: number) =>
    ai.triageBatch(accountId, limit)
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
