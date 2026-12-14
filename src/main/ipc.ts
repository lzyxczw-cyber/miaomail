import fs from 'fs'
import path from 'path'
import {
  cleanupConnectionFiles,
  installAgent,
  listAgentIntegrations,
  revealAgentConfig,
  syncConfiguredAgents,
  testMcpConnection,
  uninstallAgent
} from './services/agent-setup'
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import type {
  AccountInput,
  AgentTarget,
  AiCategory,
  AiConfig,
  AiRule,
  AppPreferences,
  EmailListFilter,
  EmailMessage,
  EmailTranslationResult,
  HtmlTranslationBatchRequest,
  ICloudSyncConfig,
  McpConfig,
  SendEmailInput,
  SyncResult,
  TranslateTargetLang
} from '@shared/types'
import type { DatabaseService } from './services/db'
import type { MailService } from './services/mail'
import type { AiService } from './services/ai'
import type { LocalMcpService } from './services/mcp'
import type { ICloudSyncService } from './services/icloud-sync'
import {
  removeStagedAttachments,
  resolveAttachmentPath,
  stageOutgoingAttachment,
  stageOutgoingBuffers,
  stageOutgoingPaths
} from './services/attachments'

export interface IpcRuntimeHooks {
  updateDockBadge: () => void
  openEmailInWindow: (emailId: string) => void
}

const TRANSLATE_TARGET_LANGS: TranslateTargetLang[] = ['zh-CN', 'en', 'ja', 'ko', 'zh-TW', 'fr', 'de', 'es']
const MAX_HTML_TRANSLATION_SEGMENTS = 4000

/** 渲染进程回传的译文写入本地库前做边界检查，避免异常数据撑爆数据库 */
function sanitizeTranslationResult(input: EmailTranslationResult): EmailTranslationResult {
  const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')
  const emailId = text(input?.emailId, 200).trim()
  if (!emailId) throw new Error('缺少邮件 ID')
  const targetLang = input?.targetLang
  if (!TRANSLATE_TARGET_LANGS.includes(targetLang)) throw new Error('不支持的目标语言')

  const rawHtml = input?.html
  const rawSegments = rawHtml && Array.isArray(rawHtml.segments) ? rawHtml.segments : []
  const segments = rawSegments
    .filter((item) => item && Number.isFinite(Number(item.id)) && typeof item.target === 'string' && item.target)
    .slice(0, MAX_HTML_TRANSLATION_SEGMENTS)
    .map((item) => ({
      id: Number(item.id),
      source: text(item.source, 20000),
      target: text(item.target, 20000)
    }))
  const htmlHash = text(rawHtml?.htmlHash, 128)
  const html =
    rawHtml && htmlHash && segments.length > 0
      ? {
          version: Number.isFinite(Number(rawHtml.version)) ? Number(rawHtml.version) : 1,
          htmlHash,
          skipped: Math.max(0, Math.trunc(Number(rawHtml.skipped) || 0)),
          truncated: Boolean(rawHtml.truncated),
          translatedSubject: text(rawHtml.translatedSubject, 1000) || undefined,
          segments
        }
      : undefined

  return {
    emailId,
    targetLang,
    detectedSourceLang: text(input?.detectedSourceLang, 40) || undefined,
    translatedSubject: text(input?.translatedSubject, 1000),
    translatedBody: text(input?.translatedBody, 200000),
    truncated: Boolean(input?.truncated),
    translatedAt: text(input?.translatedAt, 40) || new Date().toISOString(),
    html
  }
}

export function registerIpcHandlers(
  db: DatabaseService,
  mail: MailService,
  ai: AiService,
  mcp: LocalMcpService,
  icloudSync: ICloudSyncService,
  hooks: IpcRuntimeHooks
): { onRemoteConfigSynced: () => void } {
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
  ipcMain.handle('report:configure', (_e, enabled: boolean, time: string) => {
    const state = db.configureReport(enabled, time)
    db.setPreferencesMetaUpdatedAt(new Date().toISOString())
    icloudSync.schedulePush()
    return state
  })
  ipcMain.handle('report:preview', () => db.previewReport())

  // ---------- Preferences & iCloud Sync ----------
  ipcMain.handle('prefs:get', () => db.getAppPreferences())
  ipcMain.handle('prefs:save', (_e, patch: Partial<AppPreferences>) => {
    const saved = db.saveAppPreferences(patch)
    db.setPreferencesMetaUpdatedAt(saved.updatedAt || new Date().toISOString())
    hooks.updateDockBadge()
    resetBackgroundSyncTimer()
    icloudSync.schedulePush()
    return saved
  })
  ipcMain.handle('icloud:status', () => icloudSync.getStatus())
  ipcMain.handle('icloud:configure', (_e, patch: Partial<ICloudSyncConfig>) => icloudSync.configure(patch))
  ipcMain.handle('icloud:syncNow', () => icloudSync.syncNow(true))
  ipcMain.handle('icloud:openFolder', () => icloudSync.openSyncFolder())

  // ---------- Accounts ----------
  ipcMain.handle('accounts:list', () => db.listAccounts())
  ipcMain.handle('accounts:save', (_e, input: AccountInput) => {
    const saved = db.saveAccount(input)
    icloudSync.schedulePush()
    return saved
  })
  ipcMain.handle('accounts:delete', (_e, id: string) => {
    db.deleteAccount(id)
    hooks.updateDockBadge()
    icloudSync.schedulePush()
    return { ok: true }
  })
  ipcMain.handle('accounts:test', (_e, input: AccountInput) => mail.testConnection(input))
  ipcMain.handle('accounts:seedDemo', () => {
    const res = db.seedDemoData()
    hooks.updateDockBadge()
    return res
  })

  // ---------- Sync & Notifications ----------
  const isAiConfigured = (cfg: AiConfig): boolean => {
    const localModel =
      cfg.provider === 'openai-compatible' &&
      /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(cfg.baseUrl || '')
    return Boolean(cfg.hasApiKey || localModel)
  }

  const notifyNewEmails = (emails: EmailMessage[]): void => {
    if (!Notification.isSupported() || emails.length === 0) return
    const unread = emails.filter((e) => e.folder === 'INBOX' && !e.isRead && !e.isDeleted && !e.spamReason)
    if (unread.length === 0) return

    const target = unread[0]
    const notif =
      unread.length === 1
        ? new Notification({
            title: target.fromName || target.fromAddress || '新邮件',
            body: target.aiSummary ? `${target.subject} — ${target.aiSummary}` : target.subject
          })
        : new Notification({
            title: `收到 ${unread.length} 封新邮件`,
            body: unread
              .slice(0, 2)
              .map((item) => `${item.fromName || item.fromAddress || '未知'}: ${item.subject}`)
              .join('\n')
          })
    notif.on('click', () => {
      hooks.openEmailInWindow(target.id)
    })
    notif.show()
  }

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
      hooks.updateDockBadge()
      if (count > 0) icloudSync.schedulePush()
      return { count, failed }
    })
    lastBatch = batch.then(
      () => undefined,
      () => undefined
    )
    return batch
  }

  const activeSyncs = new Map<string, Promise<SyncResult>>()
  function sync(accountId: string, retryFailedOnly = false) {
    const active = activeSyncs.get(accountId)
    if (active) return active
    const task = mail
      .syncAccount(accountId, { retryFailedOnly })
      .then(({ fetched, newEmails, folders, isInitialInboxSync, error }) => {
        hooks.updateDockBadge()

        const prefs = db.getAppPreferences()
        const newInboxUnread = isInitialInboxSync
          ? []
          : newEmails.filter((item) => item.folder === 'INBOX' && !item.isRead && !item.spamReason)

        if (prefs.newMailNotify === 'all' && newInboxUnread.length > 0) {
          notifyNewEmails(newInboxUnread)
        }

        const cfg = db.getAiConfig(false)
        if (cfg.autoTriageOnSync && isAiConfigured(cfg)) {
          const watchedIds = newInboxUnread.map((item) => item.id)
          void triage(accountId, cfg.maxEmailsPerSync)
            .then(() => {
              if (db.getAppPreferences().newMailNotify === 'important' && watchedIds.length > 0) {
                const importantOnes = watchedIds
                  .map((id) => db.getEmailById(id))
                  .filter(
                    (item): item is EmailMessage =>
                      Boolean(item) &&
                      !item!.isRead &&
                      !item!.isDeleted &&
                      !item!.spamReason &&
                      (item!.aiCategory === 'important' || item!.aiPriority === 'high')
                  )
                if (importantOnes.length > 0) notifyNewEmails(importantOnes)
              }
            })
            .catch((err) => console.warn('[ai] 分拣失败', err instanceof Error ? err.message : err))
        }
        return { accountId, fetched, triaged: 0, folders, error }
      })
      .then((result) => {
        broadcast('mail:synced', { accountId, fetched: result.fetched })
        return result
      }, (error) => {
        broadcast('mail:synced', { accountId, fetched: 0 })
        throw error
      })
      .finally(() => activeSyncs.delete(accountId))
    activeSyncs.set(accountId, task)
    return task
  }

  // 后台定时收信与 AI 开关解耦：只要开启 autoSyncEnabled 且账号已授权，即使没配 AI 也会定时收信与提醒
  let polling = false
  async function syncInBackground() {
    if (polling) return
    const prefs = db.getAppPreferences()
    if (!prefs.autoSyncEnabled) return
    polling = true
    try {
      for (const account of db.listAccounts()) {
        if (!db.getAppPreferences().autoSyncEnabled) break
        if (account.imapHost === 'imap.demo.local' || !account.hasPassword) continue
        try {
          await sync(account.id)
        } catch (err) {
          console.warn('[mail] 后台同步失败', err instanceof Error ? err.message : String(err))
        }
      }
      await lastBatch
    } finally {
      polling = false
    }
  }

  let pollTimer: NodeJS.Timeout | null = null
  const resetBackgroundSyncTimer = (): void => {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    const prefs = db.getAppPreferences()
    if (!prefs.autoSyncEnabled) return
    const intervalMs = Math.min(60, Math.max(1, prefs.syncIntervalMinutes)) * 60_000
    pollTimer = setInterval(() => {
      void syncInBackground().catch((err) => console.warn('[mail] 后台同步失败', err))
    }, intervalMs)
  }
  resetBackgroundSyncTimer()
  const initialSyncTimer = setTimeout(() => {
    void syncInBackground().catch(() => {})
  }, 15_000)
  app.once('before-quit', () => {
    clearTimeout(initialSyncTimer)
    if (pollTimer) clearInterval(pollTimer)
  })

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

  ipcMain.handle('mail:syncAccount', (_e, id: string, retryFailedOnly?: boolean) => sync(id, retryFailedOnly === true))
  ipcMain.handle('mail:syncAll', async () => {
    const results: SyncResult[] = []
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
    hooks.updateDockBadge()
    icloudSync.schedulePush()
    return db.getEmailById(id)
  })
  ipcMain.handle('emails:markSpam', (_e, id: string, reason: string) => {
    const updated = db.markSpam(id, reason)
    hooks.updateDockBadge()
    icloudSync.schedulePush()
    return updated
  })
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
      if (updated) {
        scheduleFlagPush(updated.accountId)
        hooks.updateDockBadge()
        if (patch.isArchived !== undefined || patch.aiCategory !== undefined) {
          icloudSync.schedulePush()
        }
      }
      return updated
    }
  )
  ipcMain.handle('emails:trash', (_e, id: string) => {
    const before = db.getEmailById(id)
    const updated = db.trashEmail(id, 'user')
    hooks.updateDockBadge()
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
    hooks.updateDockBadge()
    if (before && before.uid > 0 && before.folder === 'Trash') {
      void mail
        .moveEmailToInbox(before.accountId, before.uid)
        .catch((err) => console.warn('[ipc] 恢复邮件到收件箱失败', err instanceof Error ? err.message : err))
    }
    return updated
  })
  ipcMain.handle('emails:deleteForever', (_e, id: string) => {
    db.deleteEmailPermanently(id)
    hooks.updateDockBadge()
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
  // 拖拽添加附件：按本地路径暂存（Drop 进来的真实文件）
  ipcMain.handle('attachments:stagePaths', (_e, paths: unknown) =>
    stageOutgoingPaths(Array.isArray(paths) ? paths.map((item) => String(item ?? '')) : [])
  )
  // 拖拽添加附件：按内容暂存（网页/照片等没有磁盘路径的虚拟文件）
  ipcMain.handle('attachments:stageFiles', (_e, files: unknown) =>
    stageOutgoingBuffers(
      Array.isArray(files)
        ? (files as Array<{ filename?: string; contentType?: string; base64?: string }>)
        : []
    )
  )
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

  // ---------- Contacts（本地通讯录） ----------
  ipcMain.handle('contacts:search', (_e, query: string, limit?: number) =>
    db.searchContacts(String(query ?? ''), Number(limit) || 8)
  )
  ipcMain.handle('contacts:list', (_e, query?: string, limit?: number, offset?: number) =>
    db.listContacts(String(query ?? ''), Number(limit) || 200, Number(offset) || 0)
  )
  ipcMain.handle('contacts:remove', (_e, email: string) => ({ ok: db.deleteContact(String(email ?? '')) }))

  // ---------- AI ----------
  ipcMain.handle('ai:listModels', (_e, input: Pick<AiConfig, 'provider' | 'baseUrl' | 'apiKey'>) => ai.listModels(input))
  ipcMain.handle('ai:getConfig', () => db.getAiConfig(false))
  ipcMain.handle('ai:saveConfig', (_e, input: Partial<AiConfig>) => {
    const saved = db.saveAiConfig(input)
    db.setPreferencesMetaUpdatedAt(new Date().toISOString())
    icloudSync.schedulePush()
    return saved
  })
  ipcMain.handle('ai:testConnection', (_e, override?: Partial<AiConfig>) => ai.testConnection(override))
  ipcMain.handle('ai:triageEmail', async (_e, emailId: string) => {
    const updated = await ai.triageEmail(emailId)
    hooks.updateDockBadge()
    icloudSync.schedulePush()
    return updated
  })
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
  ipcMain.handle('ai:getTranslation', (_e, emailId: string, targetLang: TranslateTargetLang) =>
    db.getEmailTranslation(emailId, targetLang)
  )
  ipcMain.handle(
    'ai:translateEmail',
    (_e, emailId: string, targetLang: TranslateTargetLang, force?: boolean) =>
      ai.translateEmail(emailId, targetLang, { force: Boolean(force) })
  )
  ipcMain.handle(
    'ai:translateHtmlBatch',
    (_e, targetLang: TranslateTargetLang, request: HtmlTranslationBatchRequest) => {
      if (!TRANSLATE_TARGET_LANGS.includes(targetLang)) throw new Error('不支持的目标语言')
      return ai.translateHtmlBatch(targetLang, request)
    }
  )
  ipcMain.handle('ai:saveHtmlTranslation', (_e, result: EmailTranslationResult) =>
    db.saveEmailTranslation(sanitizeTranslationResult(result))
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
    ) => {
      const saved = db.saveRule(input)
      icloudSync.schedulePush()
      return saved
    }
  )
  ipcMain.handle('rules:delete', (_e, id: string) => {
    db.deleteRule(id)
    icloudSync.schedulePush()
    return { ok: true }
  })

  // ---------- MCP ----------
  ipcMain.handle('mcp:listAgents', () => listAgentIntegrations(mcp.getStatus()))
  ipcMain.handle('mcp:installAgent', (_e, target: AgentTarget) => installAgent(mcp.getStatus(), target))
  ipcMain.handle('mcp:uninstallAgent', (_e, target: AgentTarget) => uninstallAgent(target))
  ipcMain.handle('mcp:syncAgents', () => syncConfiguredAgents(mcp.getStatus()))
  ipcMain.handle('mcp:revealAgentConfig', (_e, target: AgentTarget) => revealAgentConfig(target))
  ipcMain.handle('mcp:testConnection', () => testMcpConnection(mcp.getStatus()))
  ipcMain.handle('mcp:getStatus', () => mcp.getStatus())
  ipcMain.handle('mcp:updateConfig', async (_e, input: Partial<McpConfig>) => {
    const status = await mcp.updateConfig(input)
    await syncConfiguredAgents(status).catch(() => {})
    return status
  })
  ipcMain.handle('mcp:rotateToken', async () => {
    const status = mcp.rotateToken()
    await cleanupConnectionFiles(status.token, status)
    await syncConfiguredAgents(status).catch(() => {})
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

  return {
    onRemoteConfigSynced: () => {
      resetBackgroundSyncTimer()
      broadcast('mail:synced', { source: 'icloud' })
    }
  }
}
