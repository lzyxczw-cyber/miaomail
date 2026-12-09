import fs from 'fs'
import path from 'path'
import { cleanupConnectionFiles, configureAgent, type AgentTarget, type SetupAction } from './services/agent-setup'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import type {
  AccountInput,
  AiCategory,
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
import { removeStagedAttachments, resolveAttachmentPath, stageOutgoingAttachment } from './services/attachments'

export function registerIpcHandlers(
  db: DatabaseService,
  mail: MailService,
  ai: AiService,
  mcp: LocalMcpService
): void {
  const broadcast = (channel: string, payload: unknown): void => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(channel, payload)
    }
  }

  /** 本地标记变更后，去抖写回一次 IMAP，避免频繁连接 */
  const pendingFlagAccounts = new Set<string>()
  let flagTimer: NodeJS.Timeout | null = null
  const scheduleFlagPush = (accountId: string): void => {
    pendingFlagAccounts.add(accountId)
    if (flagTimer) return
    flagTimer = setTimeout(() => {
      flagTimer = null
      const accounts = [...pendingFlagAccounts]
      pendingFlagAccounts.clear()
      for (const id of accounts) {
        void mail
          .pushPendingFlags(id)
          .then((result) => {
            if (result.failed > 0) {
              broadcast('mail:flagSync', { accountId: id, ...result })
            }
          })
          .catch((err) => console.warn('[ipc] 写回邮件标记失败', err instanceof Error ? err.message : err))
      }
    }, 1500)
  }

  // ---------- Report ----------
  ipcMain.handle('report:state', () => db.getReportState())
  ipcMain.handle('report:configure', (_e, enabled: boolean, time: string) => db.configureReport(enabled, time))
  ipcMain.handle('report:preview', () => db.previewReport())

  // ---------- Accounts ----------
  ipcMain.handle('accounts:list', () => db.listAccounts())
  ipcMain.handle('accounts:save', (_e, input: AccountInput) => db.saveAccount(input))
  ipcMain.handle('accounts:delete', (_e, id: string) => {
    db.deleteAccount(id)
    return { ok: true }
  })
  ipcMain.handle('accounts:test', (_e, input: AccountInput) => mail.testConnection(input))
  ipcMain.handle('accounts:seedDemo', () => db.seedDemoData())

  // ---------- Sync ----------
  let lastBatch = Promise.resolve()
  function triage(accountId?: string, limit?: number) {
    const progressBroadcast = (failed: number) => broadcast('ai:progress', failed)
    const batch = lastBatch.then(async () => {
      let failed = 0
      const count = await ai.triageBatch(accountId, limit, (ok) => {
        if (!ok) failed++
        progressBroadcast(0)
      })
      if (failed) progressBroadcast(failed)
      return { count, failed }
    })
    lastBatch = batch.then(
      () => undefined,
      () => undefined
    )
    return batch
  }

  const activeSyncs = new Map<string, Promise<{ accountId: string; fetched: number; triaged: number; folders: Record<string, number> }>>()
  function sync(accountId: string) {
    const active = activeSyncs.get(accountId)
    if (active) return active
    const task = mail
      .syncAccount(accountId)
      .then(({ fetched, folders }) => {
        const cfg = db.getAiConfig(false)
        if (cfg.autoTriageOnSync) {
          void triage(accountId, cfg.maxEmailsPerSync).catch((err) =>
            console.warn('[ai] 分拣失败', err instanceof Error ? err.message : err)
          )
        }
        return { accountId, fetched, triaged: 0, folders }
      })
      .finally(() => activeSyncs.delete(accountId))
    activeSyncs.set(accountId, task)
    return task
  }

  let polling = false
  async function syncForTriage() {
    if (polling) return
    const cfg = db.getAiConfig(false)
    if (!cfg.autoTriageOnSync) return
    const localModel =
      cfg.provider === 'openai-compatible' &&
      /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(cfg.baseUrl || '')
    if (!cfg.hasApiKey && !localModel) return
    polling = true
    try {
      for (const account of db.listAccounts()) {
        if (account.imapHost === 'imap.demo.local') continue
        try {
          await sync(account.id)
          broadcast('ai:progress', 0)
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
    void syncForTriage().catch((err) => console.warn('[mail] 后台分类失败', err))
  }, 5 * 60_000)
  app.once('before-quit', () => clearInterval(pollTimer))

  // 写回服务器失败的已读/星标标记定时重试，避免偶发网络问题导致状态永久不一致
  const flagRetryTimer = setInterval(() => {
    for (const account of db.listAccounts()) {
      if (account.imapHost === 'imap.demo.local') continue
      if (db.listPendingFlagEmails(account.id, 1).length === 0) continue
      void mail.pushPendingFlags(account.id).catch((err) =>
        console.warn('[ipc] 重试写回邮件标记失败', err instanceof Error ? err.message : err)
      )
    }
  }, 2 * 60_000)
  app.once('before-quit', () => clearInterval(flagRetryTimer))

  ipcMain.handle('mail:syncAccount', (_e, id: string) => sync(id))
  ipcMain.handle('mail:syncAll', async () => {
    const results: Array<{ accountId: string; fetched: number; triaged: number; error?: string }> = []
    for (const { id } of db.listAccounts()) {
      try {
        results.push(await sync(id))
      } catch (err) {
        results.push({ accountId: id, fetched: 0, triaged: 0, error: err instanceof Error ? err.message : String(err) })
      }
    }
    return results
  })
  ipcMain.handle('mail:pushFlags', (_e, accountId: string) => mail.pushPendingFlags(accountId))
  ipcMain.handle('mail:backfill', (_e, accountId: string, folder: 'INBOX' | 'Sent' | 'Junk' | 'Trash') =>
    mail.backfillMore(accountId, folder)
  )

  // ---------- Emails ----------
  ipcMain.handle('emails:restoreSpam', (_e, id: string) => {
    db.restoreSpam(id)
    return db.getEmailById(id)
  })
  ipcMain.handle('emails:markSpam', (_e, id: string, reason: string) => db.markSpam(id, reason))
  ipcMain.handle('emails:list', (_e, filter?: EmailListFilter) => db.listEmails(filter))
  ipcMain.handle('emails:get', (_e, id: string) => db.getEmailById(id))
  ipcMain.handle('emails:counts', (_e, accountId?: string) => db.getFolderCounts(accountId))
  ipcMain.handle(
    'emails:updateFlags',
    (
      _e,
      id: string,
      patch: Partial<{ isRead: boolean; isStarred: boolean; isArchived: boolean; isDeleted: boolean; aiCategory: AiCategory | null }>
    ) => {
      const updated = db.updateEmailFlags(id, patch, 'user')
      if (updated) scheduleFlagPush(updated.accountId)
      return updated
    }
  )
  ipcMain.handle('emails:trash', (_e, id: string) => {
    const before = db.getEmailById(id)
    const updated = db.trashEmail(id, 'user')
    if (before && before.uid > 0 && before.folder !== 'Trash') {
      void mail
        .moveEmailToTrash(before.accountId, before.folder, before.uid)
        .catch((err) => console.warn('[ipc] 移动邮件到回收站失败', err instanceof Error ? err.message : err))
    }
    return updated
  })
  ipcMain.handle('emails:restore', (_e, id: string) => {
    const before = db.getEmailById(id)
    const updated = db.restoreEmail(id, 'user')
    if (before && before.uid > 0 && before.folder === 'Trash') {
      void mail
        .moveEmailToInbox(before.accountId, before.uid)
        .catch((err) => console.warn('[ipc] 恢复邮件到收件箱失败', err instanceof Error ? err.message : err))
    }
    return updated
  })
  ipcMain.handle('emails:deleteForever', (_e, id: string) => {
    db.deleteEmailPermanently(id)
    return { ok: true }
  })
  ipcMain.handle('emails:send', (_e, input: SendEmailInput) => mail.sendEmail(input, 'user'))

  // ---------- Attachments ----------
  ipcMain.handle('attachments:pick', async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) || undefined
    const result = await dialog.showOpenDialog(window!, {
      title: '选择要添加的附件',
      properties: ['openFile', 'multiSelections']
    })
    if (result.canceled || result.filePaths.length === 0) return []
    return result.filePaths.map((filePath) => stageOutgoingAttachment(filePath))
  })
  ipcMain.handle('attachments:open', async (_e, emailId: string, attachmentId: string) => {
    const resolved = resolveAttachmentPath(emailId, attachmentId)
    if (!resolved) return { ok: false, error: '附件文件不存在（可能已被清理）' }
    const error = await shell.openPath(resolved)
    return error ? { ok: false, error } : { ok: true }
  })
  ipcMain.handle('attachments:save', async (event, emailId: string, attachmentId: string, filename: string) => {
    const resolved = resolveAttachmentPath(emailId, attachmentId)
    if (!resolved) return { ok: false, error: '附件文件不存在（可能已被清理）' }
    const window = BrowserWindow.fromWebContents(event.sender) || undefined
    const result = await dialog.showSaveDialog(window!, {
      title: '保存附件',
      defaultPath: path.join(app.getPath('downloads'), filename || path.basename(resolved))
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    try {
      fs.copyFileSync(resolved, result.filePath)
      return { ok: true, path: result.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('attachments:reveal', async (_e, emailId: string, attachmentId: string) => {
    const resolved = resolveAttachmentPath(emailId, attachmentId)
    if (!resolved) return { ok: false, error: '附件文件不存在' }
    shell.showItemInFolder(resolved)
    return { ok: true }
  })
  ipcMain.handle('attachments:discard', (_e, attachments: Array<{ filename: string; contentType: string; size: number; path: string }>) => {
    removeStagedAttachments(attachments || [])
    return { ok: true }
  })

  // ---------- Drafts ----------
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
        bccAddresses?: string
        subject: string
        body: string
        bodyHtml?: string
        inReplyToEmailId?: string | null
        createdBy?: 'user' | 'ai' | 'mcp'
        attachments?: Array<{ id: string; filename: string; contentType: string; size: number; path?: string }>
      }
    ) => {
      const draft = db.saveDraft({ ...input, createdBy: input.createdBy || 'user' })
      void mail.syncDraftToServer(draft.id).catch(() => {})
      return draft
    }
  )
  ipcMain.handle('drafts:delete', (_e, id: string) => {
    db.deleteDraft(id)
    return { ok: true }
  })

  // ---------- AI ----------
  ipcMain.handle('ai:listModels', (_e, input: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>) => ai.listModels(input))
  ipcMain.handle('ai:getConfig', () => db.getAiConfig(false))
  ipcMain.handle('ai:saveConfig', (_e, input: Partial<AiConfig>) => db.saveAiConfig(input))
  ipcMain.handle('ai:testConnection', (_e, override?: Partial<AiConfig>) => ai.testConnection(override))
  ipcMain.handle('ai:triageEmail', (_e, emailId: string) => ai.triageEmail(emailId))
  ipcMain.handle('ai:triageBatch', (_e, accountId?: string, limit?: number) => triage(accountId, limit))
  ipcMain.handle(
    'ai:draftReply',
    (_e, emailId: string, tone: 'professional' | 'concise' | 'friendly', userHint?: string) =>
      ai.draftReply(emailId, tone, userHint)
  )
  ipcMain.handle(
    'ai:chatInbox',
    (_e, question: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
      ai.chatWithInbox(question, history)
  )

  // ---------- AI Rules ----------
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

  // ---------- MCP ----------
  ipcMain.handle('mcp:configureAgent', (event, target: AgentTarget, action: SetupAction) =>
    configureAgent(mcp.getStatus(), target, action, BrowserWindow.fromWebContents(event.sender))
  )
  ipcMain.handle('mcp:getStatus', () => mcp.getStatus())
  ipcMain.handle('mcp:updateConfig', async (_e, input: Partial<McpConfig>) => mcp.updateConfig(input))
  ipcMain.handle('mcp:rotateToken', async () => {
    const status = mcp.rotateToken()
    await cleanupConnectionFiles(status.token)
    return status
  })

  // ---------- Action logs ----------
  ipcMain.handle('logs:list', (_e, limit?: number) => db.listActionLogs(limit))

  // ---------- Utility ----------
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (typeof url !== 'string') return undefined
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
      return shell.openExternal(url)
    }
    return undefined
  })
  ipcMain.handle('app:flush', () => {
    db.flush()
    return { ok: true, saveError: db.getLastSaveError() }
  })
}
