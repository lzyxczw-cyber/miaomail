import { randomUUID } from 'node:crypto'
import { ImapFlow, type ListResponse } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
import type { AccountInput, EmailAttachment, EmailMessage, SendEmailInput } from '@shared/types'
import type { DatabaseService } from './db'
import { htmlToText, makeSnippet, truncate } from './text'
import { readAttachmentForSend, removeStagedAttachments, saveIncomingAttachment } from './attachments'

const FOLDER_ORDER = ['INBOX', 'Sent', 'Drafts', 'Trash', 'Junk'] as const
type SyncableFolder = (typeof FOLDER_ORDER)[number]

/** 真正需要从服务器拉取正文的文件夹（草稿用本地 drafts 表，只做 APPEND 不回读） */
const SYNC_FOLDERS: SyncableFolder[] = ['INBOX', 'Sent', 'Trash', 'Junk']

const SYNC_FOLDER_LABELS: Record<SyncableFolder, string> = {
  INBOX: '收件箱',
  Sent: '已发送',
  Drafts: '草稿箱',
  Trash: '回收站',
  Junk: '垃圾邮件'
}

const MAX_FETCH_PER_SYNC = 200
const MAX_PARSE_BYTES = 8 * 1024 * 1024

function formatAddresses(
  addrObj:
    | { value?: Array<{ name?: string; address?: string }>; text?: string }
    | Array<{ value?: Array<{ name?: string; address?: string }>; text?: string }>
    | undefined
): string {
  if (!addrObj) return ''
  const list = Array.isArray(addrObj) ? addrObj : [addrObj]
  return list
    .flatMap((entry) => entry.value || [])
    .map((v) => (v.name ? `${v.name} <${v.address}>` : v.address || ''))
    .filter(Boolean)
    .join(', ')
}

/** 把连续的 UID 合并成 IMAP range，避免 1:* 全量拉取 */
function buildUidRanges(uids: number[]): string[] {
  const sorted = [...new Set(uids.filter((uid) => Number.isFinite(uid) && uid > 0))].sort((a, b) => a - b)
  const ranges: string[] = []
  let start = 0
  let prev = 0
  for (const uid of sorted) {
    if (start === 0) {
      start = uid
      prev = uid
      continue
    }
    if (uid === prev + 1) {
      prev = uid
      continue
    }
    ranges.push(start === prev ? String(start) : `${start}:${prev}`)
    start = uid
    prev = uid
  }
  if (start !== 0) ranges.push(start === prev ? String(start) : `${start}:${prev}`)
  return ranges
}

export class MailService {
  constructor(private db: DatabaseService) {}

  private createClient(account: {
    imapHost: string
    imapPort: number
    imapSecure: boolean
    username: string
    email: string
  }, password: string): ImapFlow {
    return new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: account.imapSecure,
      auth: {
        user: account.username || account.email,
        pass: password
      },
      logger: false,
      connectionTimeout: 15000,
      socketTimeout: 120_000,
      greetingTimeout: 15_000
    })
  }

  async testConnection(input: AccountInput): Promise<{ ok: boolean; error?: string }> {
    const password =
      input.password ||
      (input.id ? this.db.getAccountWithPassword(input.id)?.password : '') ||
      ''

    if (!password) {
      return { ok: false, error: '请输入邮箱密码或授权码' }
    }

    if (input.id && !input.password) {
      // 仅在复用已保存密码时校验服务器地址未改，防止渲染进程把已存授权码发往任意主机
      const stored = this.db.getAccountWithPassword(input.id)
      if (!stored) return { ok: false, error: '账号不存在' }
      const sameHost =
        stored.imapHost === input.imapHost &&
        stored.smtpHost === input.smtpHost &&
        stored.imapPort === input.imapPort &&
        stored.smtpPort === input.smtpPort
      if (!sameHost) {
        return { ok: false, error: '修改服务器地址时请重新填写授权码后再测试' }
      }
    }

    const imap = this.createClient(input, password)

    try {
      await imap.connect()
      await imap.logout().catch(() => {})
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `IMAP 连接失败：${msg}` }
    }

    const transporter = nodemailer.createTransport({
      host: input.smtpHost,
      port: input.smtpPort,
      secure: input.smtpSecure,
      auth: {
        user: input.username || input.email,
        pass: password
      },
      connectionTimeout: 15000
    })

    try {
      await transporter.verify()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `IMAP 已通，但 SMTP 验证失败：${msg}` }
    }

    return { ok: true }
  }

  /** 把服务器 mailbox 映射成应用内文件夹角色 */
  private resolveFolderPaths(mailboxes: ListResponse[]): Partial<Record<SyncableFolder, string>> {
    const result: Partial<Record<SyncableFolder, string>> = {}
    for (const box of mailboxes) {
      const special = String(box.specialUse || '').toLowerCase()
      if (box.path.toUpperCase() === 'INBOX' || special === '\\inbox') {
        result.INBOX = box.path
        continue
      }
      if (special === '\\sent' || special === '\\sentmail') result.Sent = result.Sent || box.path
      else if (special === '\\drafts') result.Drafts = result.Drafts || box.path
      else if (special === '\\trash') result.Trash = result.Trash || box.path
      else if (special === '\\junk' || special === '\\spam') result.Junk = result.Junk || box.path
    }
    // 部分服务商不返回 specialUse，按常见名称兜底
    if (!result.Sent) {
      const guess = mailboxes.find((b) => /(^|[./])(sent|已发送)/i.test(b.path))
      if (guess) result.Sent = guess.path
    }
    if (!result.Drafts) {
      const guess = mailboxes.find((b) => /(^|[./])(drafts|草稿)/i.test(b.path))
      if (guess) result.Drafts = guess.path
    }
    if (!result.Trash) {
      const guess = mailboxes.find((b) => /(^|[./])(trash|deleted|已删除|回收站)/i.test(b.path))
      if (guess) result.Trash = guess.path
    }
    if (!result.Junk) {
      const guess = mailboxes.find((b) => /(^|[./])(junk|spam|垃圾)/i.test(b.path))
      if (guess) result.Junk = guess.path
    }
    return result
  }

  private async parseAndStore(
    accountId: string,
    folder: string,
    uid: number,
    uidValidity: string,
    source: Buffer,
    flags: Set<string>,
    internalDate: Date | undefined
  ): Promise<{ email: EmailMessage; created: boolean } | null> {
    if (!source || source.length === 0) return null
    const truncatedSource = source.length > MAX_PARSE_BYTES ? source.subarray(0, MAX_PARSE_BYTES) : source
    const parsed = await simpleParser(truncatedSource)
    const fromEntry = parsed.from?.value?.[0]
    const textBody = parsed.text || ''
    const htmlBody = typeof parsed.html === 'string' ? parsed.html : ''
    const visibleText = textBody.trim() ? textBody : htmlToText(htmlBody)

    const result = this.db.insertServerEmail({
      accountId,
      folder,
      uid,
      uidValidity,
      // 服务器垃圾箱的邮件直接按垃圾邮件入库，回收站的直接标记删除，保证在对应视图中可见可管理
      spamReason: folder === 'Junk' ? '服务器垃圾邮件箱' : null,
      isDeleted: folder === 'Trash',
      messageId: parsed.messageId || `<uid-${uid}@${accountId}>`,
      inReplyTo: parsed.inReplyTo || null,
      fromName: fromEntry?.name || fromEntry?.address || '',
      fromAddress: fromEntry?.address || '',
      toAddresses: formatAddresses(parsed.to),
      ccAddresses: formatAddresses(parsed.cc),
      subject: parsed.subject || '(无主题)',
      snippet: makeSnippet(visibleText, htmlBody),
      textBody: truncate(visibleText, 200_000),
      htmlBody: truncate(htmlBody, 500_000),
      date: (parsed.date || (internalDate instanceof Date ? internalDate : new Date())).toISOString(),
      isRead: flags.has('\\Seen'),
      isStarred: flags.has('\\Flagged'),
      isArchived: false,
      hasAttachments: (parsed.attachments || []).length > 0,
      attachments: [],
      aiCategory: null,
      aiPriority: null,
      aiSummary: null,
      aiActionItems: [],
      aiNeedsReply: false,
      aiProcessedAt: null
    })

    if (result.created && folder !== 'Sent' && fromEntry?.address) {
      // 收件人/发件人自动进通讯录；自己发出的邮件（Sent）不收录自己的地址
      this.db.recordContact(fromEntry.address, fromEntry.name || '', 'received')
    }

    const attachments = parsed.attachments || []
    if (attachments.length > 0) {
      const saved: EmailAttachment[] = []
      for (let index = 0; index < attachments.length; index++) {
        const att = attachments[index]
        if (!att?.content) continue
        const stored = saveIncomingAttachment(
          result.email.id,
          index,
          att.filename || `attachment-${index + 1}`,
          att.contentType || 'application/octet-stream',
          att.content
        )
        if (stored) saved.push(stored)
      }
      if (saved.length > 0) {
        this.db.updateEmailAttachments(result.email.id, saved)
        const refreshed = this.db.getEmailById(result.email.id)
        if (refreshed) return { email: refreshed, created: result.created }
      }
    }

    return result
  }

  async syncAccount(
    accountId: string,
    options: { maxFetchPerFolder?: number; retryFailedOnly?: boolean } = {}
  ): Promise<{ fetched: number; newEmails: EmailMessage[]; folders: Record<string, number>; isInitialInboxSync: boolean; error?: string }> {
    const account = this.db.getAccountWithPassword(accountId)
    if (!account) {
      throw new Error('找不到对应的邮箱账号')
    }

    if (account.imapHost === 'imap.demo.local') {
      this.db.updateAccountSyncState(accountId, 'idle', null, true)
      return { fetched: 0, newEmails: [], folders: {}, isInitialInboxSync: false }
    }

    if (!account.password) {
      const error = '来自 iCloud 同步，请编辑并补充授权码'
      this.db.updateAccountSyncState(accountId, 'error', error)
      return { fetched: 0, newEmails: [], folders: {}, isInitialInboxSync: false, error }
    }

    this.db.updateAccountSyncState(accountId, 'syncing', null, false)

    const client = this.createClient(account, account.password)
    const newEmails: EmailMessage[] = []
    const folders: Record<string, number> = {}
    const maxFetch = Math.min(Math.max(options.maxFetchPerFolder ?? 40, 1), MAX_FETCH_PER_SYNC)
    let isInitialInboxSync = false

    try {
      await client.connect()
      const mailboxes = await client.list()
      const folderPaths = this.resolveFolderPaths(mailboxes)
      const targets: Array<{ appFolder: SyncableFolder; path: string }> = []
      for (const folder of SYNC_FOLDERS) {
        const path = folderPaths[folder]
        if (path) targets.push({ appFolder: folder, path })
      }
      if (!folderPaths.INBOX) targets.unshift({ appFolder: 'INBOX', path: 'INBOX' })

      const previousFailures = targets.filter(({ appFolder }) => this.db.getSyncState(accountId, appFolder).lastError)
      const retryingFolders = Boolean(options.retryFailedOnly && previousFailures.length)
      const selected = retryingFolders ? previousFailures : targets
      for (const target of selected) {
        try {
          const lock = await client.getMailboxLock(target.path)
          try {
            const mailbox = client.mailbox
            if (!mailbox || typeof mailbox === 'boolean' || mailbox.uidValidity == null) {
              throw new Error('服务器未返回文件夹同步信息')
            }
            const uidValidity = String(mailbox.uidValidity)
            const prepared = this.db.prepareFolder(accountId, target.appFolder, uidValidity)
            if (target.appFolder === 'INBOX' && prepared.highestUid === 0) {
              isInitialInboxSync = true
            }
            const total = mailbox.exists
            if (total <= 0) {
              this.db.setSyncState(accountId, target.appFolder, {
                lastSyncAt: new Date().toISOString(),
                lastError: null,
                backfillTop: 0
              })
              continue
            }

            const ranges: Array<{ range: string; useUid: boolean }> = []
            if (prepared.uidValidityChanged || prepared.hasNegativeUids) {
              // UIDVALIDITY 变更：重新对齐最近一段邮件（按 Message-ID 回绑，不丢本地标注）
              const start = Math.max(1, total - maxFetch + 1)
              ranges.push({ range: `${start}:${total}`, useUid: false })
            } else {
              if (prepared.highestUid > 0) {
                ranges.push({ range: `${prepared.highestUid + 1}:*`, useUid: true })
              }
              // 第一次同步某个文件夹时取最近一段；更早的历史由用户点击「载入更早的邮件」按需回填
              const knownLowest = this.db.getLowestUid(accountId, target.appFolder)
              if (knownLowest === 0) {
                const start = Math.max(1, total - maxFetch + 1)
                ranges.push({ range: `${start}:${total}`, useUid: false })
              }
            }

            const seenUids = new Set<number>()
            for (const item of ranges) {
              for await (const msg of client.fetch(
                item.range,
                { uid: true, flags: true, source: true, internalDate: true },
                item.useUid ? { uid: true } : undefined
              )) {
                if (!msg || !msg.uid || seenUids.has(msg.uid)) continue
                if (item.useUid && msg.uid <= prepared.highestUid) continue
                seenUids.add(msg.uid)
                const flags = msg.flags || new Set<string>()
                const parsed = await this.parseAndStore(
                  accountId,
                  target.appFolder,
                  msg.uid,
                  uidValidity,
                  msg.source as Buffer,
                  flags,
                  msg.internalDate instanceof Date ? msg.internalDate : undefined
                )
                if (!parsed) continue
                if (parsed.created) {
                  newEmails.push(parsed.email)
                  folders[target.appFolder] = (folders[target.appFolder] || 0) + 1
                } else {
                  // 已存在：只同步服务器 flag（本地有未同步标记时跳过）
                  this.db.updateFlagsFromServer(
                    accountId,
                    target.appFolder,
                    msg.uid,
                    flags.has('\\Seen'),
                    flags.has('\\Flagged')
                  )
                }
              }
            }

            const lowestNow = this.db.getLowestUid(accountId, target.appFolder)
            const nextBackfillTop = lowestNow > 1 ? lowestNow - 1 : 0
            this.db.setSyncState(accountId, target.appFolder, {
              highestUid: this.db.getHighestUid(accountId, target.appFolder),
              backfillTop: nextBackfillTop,
              lastSyncAt: new Date().toISOString(),
              lastError: null
            })
            if (prepared.uidValidityChanged) {
              this.db.purgeOrphanNegativeUids(accountId, target.appFolder)
            }
          } finally {
            lock.release()
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          this.db.setSyncState(accountId, target.appFolder, { lastError: message })
          console.warn(`[mail] 同步文件夹 ${target.appFolder} 失败`, message)
        }
      }

      if (!retryingFolders) await this.syncFlags(client, accountId, folderPaths)
      await client.logout().catch(() => {})
      const failed = targets
        .map(({ appFolder }) => ({ folder: appFolder, reason: this.db.getSyncState(accountId, appFolder).lastError }))
        .filter(({ reason }) => Boolean(reason))
      const status =
        failed.some(({ folder }) => folder === 'INBOX') || failed.length === targets.length
          ? 'error'
          : failed.length ? 'partial' : 'idle'
      const error = failed.length
        ? `${failed.map(({ folder }) => SYNC_FOLDER_LABELS[folder]).join('、')}同步失败：${failed[0].reason}`
        : undefined
      this.db.updateAccountSyncState(accountId, status, error, status === 'idle')
      return { fetched: newEmails.length, newEmails, folders, isInitialInboxSync, error }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.db.updateAccountSyncState(accountId, 'error', msg, false)
      try {
        client.close()
      } catch {
        // ignore close error
      }
      throw new Error(`同步 ${account.email} 失败：${msg}`)
    }
  }

  /** 按需向前回填一页更早的邮件（列表底部「载入更早的邮件」触发） */
  async backfillMore(accountId: string, appFolder: 'INBOX' | 'Sent' | 'Junk' | 'Trash' = 'INBOX', pageSize = 40): Promise<{ fetched: number; hasMore: boolean }> {
    const account = this.db.getAccountWithPassword(accountId)
    if (!account || account.imapHost === 'imap.demo.local') return { fetched: 0, hasMore: false }

    const client = this.createClient(account, account.password)
    let fetched = 0
    try {
      await client.connect()
      const mailboxes = await client.list()
      const folderPaths = this.resolveFolderPaths(mailboxes)
      const path = folderPaths[appFolder]
      if (!path) return { fetched: 0, hasMore: false }

      const lock = await client.getMailboxLock(path)
      try {
        const mailbox = client.mailbox
        if (!mailbox || typeof mailbox === 'boolean' || mailbox.uidValidity == null) return { fetched: 0, hasMore: false }
        const uidValidity = String(mailbox.uidValidity)
        this.db.prepareFolder(accountId, appFolder, uidValidity)
        const state = this.db.getSyncState(accountId, appFolder)
        const lowest = this.db.getLowestUid(accountId, appFolder)
        const upper = state.backfillTop > 0 ? Math.min(state.backfillTop, Math.max(1, lowest - 1)) : Math.max(0, lowest - 1)
        if (upper <= 0) {
          this.db.setSyncState(accountId, appFolder, { backfillTop: 0 })
          return { fetched: 0, hasMore: false }
        }
        const start = Math.max(1, upper - pageSize + 1)
        for await (const msg of client.fetch(
          `${start}:${upper}`,
          { uid: true, flags: true, source: true, internalDate: true },
          { uid: true }
        )) {
          if (!msg?.uid) continue
          const flags = msg.flags || new Set<string>()
          const parsed = await this.parseAndStore(
            accountId,
            appFolder,
            msg.uid,
            uidValidity,
            msg.source as Buffer,
            flags,
            msg.internalDate instanceof Date ? msg.internalDate : undefined
          )
          if (parsed?.created) fetched++
        }
        const nextTop = start - 1
        this.db.setSyncState(accountId, appFolder, { backfillTop: nextTop > 0 ? nextTop : 0 })
        return { fetched, hasMore: nextTop > 0 }
      } finally {
        lock.release()
      }
    } finally {
      await client.logout().catch(() => {})
    }
  }

  /** 只拉 flag（不拉正文），把服务器端的已读/星标变化同步回来 */
  private async syncFlags(
    client: ImapFlow,
    accountId: string,
    folderPaths: Partial<Record<SyncableFolder, string>>
  ): Promise<void> {
    for (const folder of FOLDER_ORDER) {
      const path = folderPaths[folder]
      if (!path) continue
      const localUids = this.db
        .listLocalUids(accountId, folder)
        .filter((uid) => uid > 0)
      if (localUids.length === 0) continue
      const ranges = buildUidRanges(localUids)
      try {
        const lock = await client.getMailboxLock(path)
        try {
          for (const range of ranges) {
            for await (const msg of client.fetch(range, { uid: true, flags: true }, { uid: true })) {
              if (!msg?.uid) continue
              const flags = msg.flags || new Set<string>()
              this.db.updateFlagsFromServer(
                accountId,
                folder,
                msg.uid,
                flags.has('\\Seen'),
                flags.has('\\Flagged')
              )
            }
          }
        } finally {
          lock.release()
        }
      } catch (err) {
        console.warn('[mail] 同步邮件标记失败', folder, err instanceof Error ? err.message : err)
      }
    }
  }

  /** 把本地待同步的已读/星标/删除写回 IMAP */
  async pushPendingFlags(accountId: string): Promise<{ pushed: number; failed: number }> {
    const account = this.db.getAccountWithPassword(accountId)
    if (!account || account.imapHost === 'imap.demo.local') return { pushed: 0, failed: 0 }
    const pending = this.db.listPendingFlagEmails(accountId)
    if (pending.length === 0) return { pushed: 0, failed: 0 }

    const client = this.createClient(account, account.password)
    let pushed = 0
    let failed = 0
    try {
      await client.connect()
      const mailboxes = await client.list()
      const folderPaths = this.resolveFolderPaths(mailboxes)

      const grouped = new Map<string, typeof pending>()
      for (const item of pending) {
        const key = item.folder
        const list = grouped.get(key) || []
        list.push(item)
        grouped.set(key, list)
      }

      for (const [folder, items] of grouped) {
        const path = (folderPaths as Record<string, string | undefined>)[folder]
        if (!path) {
          for (const item of items) this.db.clearFlagsDirty(item.id)
          continue
        }
        try {
          const lock = await client.getMailboxLock(path)
          try {
            for (const item of items) {
              try {
                if (item.isRead) {
                  await client.messageFlagsAdd(String(item.uid), ['\\Seen'], { uid: true })
                } else {
                  await client.messageFlagsRemove(String(item.uid), ['\\Seen'], { uid: true })
                }
                if (item.isStarred) {
                  await client.messageFlagsAdd(String(item.uid), ['\\Flagged'], { uid: true })
                } else {
                  await client.messageFlagsRemove(String(item.uid), ['\\Flagged'], { uid: true })
                }
                this.db.clearFlagsDirty(item.id)
                pushed++
              } catch (err) {
                failed++
                console.warn('[mail] 写回邮件标记失败', item.id, err instanceof Error ? err.message : err)
              }
            }
          } finally {
            lock.release()
          }
        } catch (err) {
          failed += items.length
          console.warn('[mail] 打开文件夹写回标记失败', folder, err instanceof Error ? err.message : err)
        }
      }
      await client.logout().catch(() => {})
    } catch (err) {
      console.warn('[mail] 写回标记连接失败', err instanceof Error ? err.message : err)
      return { pushed, failed: failed + pending.length }
    }
    return { pushed, failed }
  }

  /** 将指定邮件在 IMAP 服务器上移动到回收站 */
  async moveEmailToTrash(accountId: string, fromFolder: string, uid: number): Promise<void> {
    if (!uid || uid <= 0 || fromFolder === 'Trash') return
    const account = this.db.getAccountWithPassword(accountId)
    if (!account || account.imapHost === 'imap.demo.local') return
    const client = this.createClient(account, account.password)
    await client.connect()
    try {
      const mailboxes = await client.list()
      const folderPaths = this.resolveFolderPaths(mailboxes)
      const sourcePath = (folderPaths as Record<string, string | undefined>)[fromFolder]
      const trashPath = folderPaths.Trash
      if (!sourcePath || !trashPath || sourcePath === trashPath) return
      const lock = await client.getMailboxLock(sourcePath)
      try {
        await client.messageMove(String(uid), trashPath, { uid: true })
      } finally {
        lock.release()
      }
    } finally {
      await client.logout().catch(() => {})
    }
  }

  /** 将回收站中的邮件在 IMAP 服务器上移回收件箱 */
  async moveEmailToInbox(accountId: string, uid: number): Promise<void> {
    if (!uid || uid <= 0) return
    const account = this.db.getAccountWithPassword(accountId)
    if (!account || account.imapHost === 'imap.demo.local') return
    const client = this.createClient(account, account.password)
    await client.connect()
    try {
      const mailboxes = await client.list()
      const folderPaths = this.resolveFolderPaths(mailboxes)
      const trashPath = folderPaths.Trash
      const inboxPath = folderPaths.INBOX || 'INBOX'
      if (!trashPath || trashPath === inboxPath) return
      const lock = await client.getMailboxLock(trashPath)
      try {
        await client.messageMove(String(uid), inboxPath, { uid: true })
      } finally {
        lock.release()
      }
    } finally {
      await client.logout().catch(() => {})
    }
  }

  async sendEmail(input: SendEmailInput, actor: 'user' | 'ai' | 'mcp' = 'user'): Promise<{ messageId: string }> {
    const account = this.db.getAccountWithPassword(input.accountId)
    if (!account) {
      throw new Error('找不到发件账号')
    }

    let resolvedInReplyTo = input.inReplyTo
    let resolvedReferences = input.references
    if (!resolvedInReplyTo && input.draftId) {
      const draft = this.db.getDraft(input.draftId)
      if (draft?.inReplyToEmailId) {
        const origin = this.db.getEmailById(draft.inReplyToEmailId)
        if (origin?.messageId) {
          resolvedInReplyTo = origin.messageId
          resolvedReferences = resolvedReferences || origin.messageId
        }
      }
    }
    const normalizedInput: SendEmailInput = {
      ...input,
      inReplyTo: resolvedInReplyTo,
      references: resolvedReferences || resolvedInReplyTo
    }

    const attachments = (normalizedInput.attachments || []).map((attachment) => readAttachmentForSend(attachment))

    if (account.smtpHost === 'smtp.demo.local') {
      const fakeId = `<demo-sent-${randomUUID()}@miaomail.local>`
      this.saveSentCopy(account, normalizedInput, fakeId)
      this.recordOutgoingContacts(normalizedInput)
      if (normalizedInput.draftId) this.db.deleteDraft(normalizedInput.draftId)
      removeStagedAttachments(normalizedInput.attachments || [])
      this.db.logAction(actor, 'send_email', fakeId, `Demo send to ${normalizedInput.to}`)
      return { messageId: fakeId }
    }

    const transporter = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: account.smtpSecure,
      auth: {
        user: account.username || account.email,
        pass: account.password
      },
      connectionTimeout: 20_000,
      socketTimeout: 60_000
    })

    const from = account.name ? `"${account.name}" <${account.email}>` : account.email
    const info = await transporter.sendMail({
      from,
      to: normalizedInput.to,
      cc: normalizedInput.cc || undefined,
      bcc: normalizedInput.bcc || undefined,
      subject: normalizedInput.subject,
      text: normalizedInput.text,
      html: normalizedInput.html || undefined,
      inReplyTo: normalizedInput.inReplyTo || undefined,
      references: normalizedInput.references || normalizedInput.inReplyTo || undefined,
      attachments: attachments.length > 0 ? attachments : undefined
    })

    const messageId = info.messageId || `<sent-${Date.now()}@${account.smtpHost}>`
    this.saveSentCopy(account, normalizedInput, messageId)
    this.recordOutgoingContacts(normalizedInput)
    if (normalizedInput.draftId) this.db.deleteDraft(normalizedInput.draftId)
    removeStagedAttachments(normalizedInput.attachments || [])
    await this.appendToSent(account, normalizedInput, attachments, messageId)
    this.db.logAction(actor, 'send_email', messageId, `Sent to ${normalizedInput.to}: ${normalizedInput.subject}`)
    return { messageId }
  }

  /** 发信成功后把收件人/抄送/密送写入通讯录，供下次输入联想 */
  private recordOutgoingContacts(input: SendEmailInput): void {
    try {
      const raw = [input.to, input.cc, input.bcc].filter(Boolean).join(', ')
      this.db.recordContacts(raw, 'sent')
    } catch (err) {
      console.warn('[mail] 通讯录写入失败', err)
    }
  }

  /** 发送成功后 APPEND 到服务器「已发送」，让其它客户端也能看到 */
  /** Gmail / Outlook / iCloud 会自动把发出邮件存进「已发送」，再 APPEND 会造成重复 */
  private providerAutoSavesSent(provider: string): boolean {
    return provider === 'gmail' || provider === 'outlook' || provider === 'icloud'
  }

  private async appendToSent(
    account: {
      id: string
      imapHost: string
      imapPort: number
      imapSecure: boolean
      username: string
      email: string
      password: string
      name: string
      provider: string
    },
    input: SendEmailInput,
    attachments: Array<{ filename: string; content: Buffer; contentType: string }>,
    messageId: string
  ): Promise<void> {
    if (this.providerAutoSavesSent(account.provider)) return
    try {
      const from = account.name ? `"${account.name}" <${account.email}>` : account.email
      const raw = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
        from,
        to: input.to,
        cc: input.cc || undefined,
        bcc: input.bcc || undefined,
        subject: input.subject,
        text: input.text,
        html: input.html || undefined,
        inReplyTo: input.inReplyTo || undefined,
        references: input.references || input.inReplyTo || undefined,
        messageId,
        attachments: attachments.length > 0 ? attachments : undefined
      })
      const buffer: Buffer = Buffer.isBuffer(raw.message) ? raw.message : Buffer.from(String(raw.message))

      const client = this.createClient(account, account.password)
      await client.connect()
      try {
        const mailboxes = await client.list()
        const folderPaths = this.resolveFolderPaths(mailboxes)
        const sentPath = folderPaths.Sent
        if (sentPath) {
          await client.append(sentPath, buffer, ['\\Seen'])
        }
      } finally {
        await client.logout().catch(() => {})
      }
    } catch (err) {
      console.warn('[mail] 追加服务器已发送失败（本地副本已保存）', err instanceof Error ? err.message : err)
    }
  }

  /** 草稿写入服务器 Drafts（失败不影响本地保存） */
  async syncDraftToServer(draftId: string): Promise<void> {
    const draft = this.db.getDraft(draftId)
    if (!draft) return
    const account = this.db.getAccountWithPassword(draft.accountId)
    if (!account || account.imapHost === 'imap.demo.local') return

    try {
      const draftAttachments = (draft.attachments || []).flatMap((item) => {
        const staged = item as EmailAttachment & { path?: string }
        if (!staged.path) return []
        try {
          return [readAttachmentForSend({ ...item, path: staged.path })]
        } catch (err) {
          console.warn('[mail] 跳过无效草稿附件', item.filename, err instanceof Error ? err.message : err)
          return []
        }
      })

      const raw = await nodemailer
        .createTransport({ streamTransport: true, buffer: true })
        .sendMail({
          from: account.email,
          to: draft.toAddresses || undefined,
          cc: draft.ccAddresses || undefined,
          bcc: draft.bccAddresses || undefined,
          subject: draft.subject || '(无主题)',
          text: draft.body,
          html: draft.bodyHtml || undefined,
          attachments: draftAttachments.length > 0 ? draftAttachments : undefined
        })
      const buffer: Buffer = Buffer.isBuffer(raw.message) ? raw.message : Buffer.from(String(raw.message))

      const client = this.createClient(account, account.password)
      await client.connect()
      try {
        const mailboxes = await client.list()
        const folderPaths = this.resolveFolderPaths(mailboxes)
        const draftsPath = folderPaths.Drafts
        if (!draftsPath) return
        const ref = this.db.getDraftServerRef(draft.id)
        if (ref.folder && ref.uid) {
          try {
            const lock = await client.getMailboxLock(ref.folder)
            try {
              await client.messageDelete(String(ref.uid), { uid: true })
            } finally {
              lock.release()
            }
          } catch {
            // 旧草稿删除失败不阻塞新草稿写入
          }
        }
        const appendResult = await client.append(draftsPath, buffer, ['\\Draft'])
        const uid = typeof appendResult === 'object' && appendResult ? Number(appendResult.uid) : null
        if (uid && Number.isFinite(uid)) this.db.setDraftServerUid(draft.id, draftsPath, uid)
      } finally {
        await client.logout().catch(() => {})
      }
    } catch (err) {
      console.warn('[mail] 草稿同步到服务器失败（本地已保存）', err instanceof Error ? err.message : err)
    }
  }

  private saveSentCopy(
    account: { id: string; name: string; email: string },
    input: SendEmailInput,
    messageId: string
  ): void {
    const existing = this.db.getEmailByMessageId(account.id, messageId)
    if (existing) return
    // 用负数占位 UID：服务器真实 UID 空间里没有负数，后续同步时再按 Message-ID 回绑成真实 UID
    const uid = -(Date.now() * 1000 + Math.floor(Math.random() * 1000))
    this.db.upsertEmail({
      accountId: account.id,
      folder: 'Sent',
      uid,
      messageId,
      inReplyTo: input.inReplyTo || null,
      fromName: account.name,
      fromAddress: account.email,
      toAddresses: input.to,
      ccAddresses: input.cc || '',
      subject: input.subject || '(无主题)',
      snippet: input.text.replace(/\s+/g, ' ').trim().slice(0, 180),
      textBody: input.text,
      htmlBody: input.html || '',
      date: new Date().toISOString(),
      isRead: true,
      isStarred: false,
      isArchived: false,
      isDeleted: false,
      hasAttachments: (input.attachments || []).length > 0,
      attachments: (input.attachments || []).map((att) => ({
        id: att.id || att.filename,
        filename: att.filename,
        contentType: att.contentType,
        size: att.size
      })),
      aiCategory: null,
      aiPriority: null,
      aiSummary: null,
      aiActionItems: [],
      aiNeedsReply: false,
      aiProcessedAt: null
    })
  }
}
