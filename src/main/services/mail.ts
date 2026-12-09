import { randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import nodemailer from 'nodemailer'
import type { AccountInput, EmailAttachment, EmailMessage, SendEmailInput } from '@shared/types'
import type { DatabaseService } from './db'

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

function makeSnippet(text: string, html: string): string {
  const raw = text || html.replace(/<[^>]+>/g, ' ')
  return raw.replace(/\s+/g, ' ').trim().slice(0, 180)
}

export class MailService {
  constructor(private db: DatabaseService) {}

  async testConnection(input: AccountInput): Promise<{ ok: boolean; error?: string }> {
    const password =
      input.password ||
      (input.id ? this.db.getAccountWithPassword(input.id)?.password : '') ||
      ''

    if (!password) {
      return { ok: false, error: '请输入邮箱密码或授权码' }
    }

    const imap = new ImapFlow({
      host: input.imapHost,
      port: input.imapPort,
      secure: input.imapSecure,
      auth: {
        user: input.username || input.email,
        pass: password
      },
      logger: false,
      connectionTimeout: 12000
    })

    try {
      await imap.connect()
      await imap.logout()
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
      connectionTimeout: 12000
    })

    try {
      await transporter.verify()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `IMAP 已通，但 SMTP 验证失败：${msg}` }
    }

    return { ok: true }
  }

  async syncAccount(accountId: string, maxFetch = 40): Promise<{ fetched: number; newEmails: EmailMessage[] }> {
    const account = this.db.getAccountWithPassword(accountId)
    if (!account) {
      throw new Error('找不到对应的邮箱账号')
    }

    if (account.imapHost === 'imap.demo.local') {
      this.db.updateAccountSyncState(accountId, 'idle', null, true)
      return { fetched: 0, newEmails: [] }
    }

    this.db.updateAccountSyncState(accountId, 'syncing', null, false)

    const client = new ImapFlow({
      host: account.imapHost,
      port: account.imapPort,
      secure: account.imapSecure,
      auth: {
        user: account.username || account.email,
        pass: account.password
      },
      logger: false,
      connectionTimeout: 15000
    })

    const newEmails: EmailMessage[] = []

    try {
      await client.connect()
      const lock = await client.getMailboxLock('INBOX')

      try {
        const mailbox = client.mailbox
        if (!mailbox || typeof mailbox === 'boolean' || mailbox.uidValidity == null) {
          throw new Error('无法获取收件箱 UIDVALIDITY')
        }
        const reconcile = this.db.prepareInbox(accountId, String(mailbox.uidValidity))
        const total = mailbox.exists
        if (total > 0) {
          const highestUid = this.db.getHighestUid(accountId, 'INBOX')
          let range: string
          let useUid = false

          if (highestUid > 0) {
            range = `${highestUid + 1}:*`
            useUid = true
          } else {
            const start = reconcile ? 1 : Math.max(1, total - maxFetch + 1)
            range = `${start}:${total}`
          }

          for await (const msg of client.fetch(
            range,
            { uid: true, flags: true, source: true, internalDate: true },
            useUid ? { uid: true } : undefined
          )) {
            if (useUid && msg.uid <= highestUid) continue
            if (!msg.source) continue

            const parsed = await simpleParser(msg.source)
            const fromEntry = parsed.from?.value?.[0]
            const textBody = parsed.text || ''
            const htmlBody = typeof parsed.html === 'string' ? parsed.html : ''
            const attachments: EmailAttachment[] = (parsed.attachments || []).map((att) => ({
              filename: att.filename || 'attachment',
              contentType: att.contentType || 'application/octet-stream',
              size: att.size || 0
            }))

            const flags = msg.flags || new Set<string>()
            if (reconcile && parsed.messageId) {
              this.db.rebindInboxMessage(accountId, parsed.messageId, msg.uid)
            }
            const saved = this.db.upsertEmail({
              accountId,
              folder: 'INBOX',
              uid: msg.uid,
              messageId: parsed.messageId || `<uid-${msg.uid}@${account.imapHost}>`,
              inReplyTo: parsed.inReplyTo || null,
              fromName: fromEntry?.name || fromEntry?.address || '未知发件人',
              fromAddress: fromEntry?.address || '',
              toAddresses: formatAddresses(parsed.to),
              ccAddresses: formatAddresses(parsed.cc),
              subject: parsed.subject || '(无主题)',
              snippet: makeSnippet(textBody, htmlBody),
              textBody,
              htmlBody,
              date: (parsed.date || (msg.internalDate instanceof Date ? msg.internalDate : new Date())).toISOString(),
              isRead: flags.has('\\Seen'),
              isStarred: flags.has('\\Flagged'),
              isArchived: false,
              hasAttachments: attachments.length > 0,
              attachments,
              aiCategory: null,
              aiPriority: null,
              aiSummary: null,
              aiActionItems: [],
              aiNeedsReply: false,
              aiProcessedAt: null
            })
            newEmails.push(saved)
          }
        }
      } finally {
        lock.release()
      }

      await client.logout()
      this.db.updateAccountSyncState(accountId, 'idle', null, true)
      return { fetched: newEmails.length, newEmails }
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

  async sendEmail(input: SendEmailInput, actor: 'user' | 'mcp' = 'user'): Promise<{ messageId: string }> {
    const account = this.db.getAccountWithPassword(input.accountId)
    if (!account) {
      throw new Error('找不到发件账号')
    }

    if (account.smtpHost === 'smtp.demo.local') {
      const fakeId = `<demo-sent-${randomUUID()}@mailagent.local>`
      this.saveSentCopy(account.id, account.name, account.email, input, fakeId)
      if (input.draftId) this.db.deleteDraft(input.draftId)
      this.db.logAction(actor, 'send_email', fakeId, `Demo send to ${input.to}`)
      return { messageId: fakeId }
    }

    const transporter = nodemailer.createTransport({
      host: account.smtpHost,
      port: account.smtpPort,
      secure: account.smtpSecure,
      auth: {
        user: account.username || account.email,
        pass: account.password
      }
    })

    const info = await transporter.sendMail({
      from: account.name ? `"${account.name}" <${account.email}>` : account.email,
      to: input.to,
      cc: input.cc || undefined,
      subject: input.subject,
      text: input.text,
      html: input.html || undefined,
      inReplyTo: input.inReplyTo || undefined
    })

    const messageId = info.messageId || `<sent-${Date.now()}@${account.smtpHost}>`
    this.saveSentCopy(account.id, account.name, account.email, input, messageId)
    if (input.draftId) {
      this.db.deleteDraft(input.draftId)
    }
    this.db.logAction(actor, 'send_email', messageId, `Sent to ${input.to}: ${input.subject}`)
    return { messageId }
  }

  private saveSentCopy(
    accountId: string,
    fromName: string,
    fromAddress: string,
    input: SendEmailInput,
    messageId: string
  ): void {
    const uid = this.db.getHighestUid(accountId, 'Sent') + 1
    this.db.upsertEmail({
      accountId,
      folder: 'Sent',
      uid,
      messageId,
      inReplyTo: input.inReplyTo || null,
      fromName,
      fromAddress,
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
      hasAttachments: false,
      attachments: [],
      aiCategory: null,
      aiPriority: null,
      aiSummary: null,
      aiActionItems: [],
      aiNeedsReply: false,
      aiProcessedAt: null
    })
  }
}
