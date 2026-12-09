import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { app, safeStorage } from 'electron'
import initSqlJs, { type Database, type SqlValue } from 'sql.js'
import type {
  Account,
  AccountInput,
  ActionLog,
  MailReport,
  ReportState,
  AiCategory,
  AiConfig,
  AiPriority,
  AiRule,
  AiTriageResult,
  Draft,
  EmailAttachment,
  EmailListFilter,
  EmailMessage,
  FolderCounts,
  McpConfig
} from '@shared/types'
import { decryptSecret, encryptSecret } from './secret'

type RowObject = Record<string, SqlValue>

export class DatabaseService {
  private db!: Database
  private dbPath = ''
  private saveTimer: NodeJS.Timeout | null = null
  private dirty = false

  async init(): Promise<void> {
    const userDataDir = app.getPath('userData')
    fs.mkdirSync(userDataDir, { recursive: true })
    this.dbPath = path.join(userDataDir, 'miaomail.db')

    if (!fs.existsSync(this.dbPath)) {
      const legacyCandidates = [
        path.join(userDataDir, 'mail-agent.db'),
        path.join(app.getPath('appData'), 'MailAgent', 'mail-agent.db')
      ]
      for (const legacyPath of legacyCandidates) {
        if (fs.existsSync(legacyPath)) {
          fs.copyFileSync(legacyPath, this.dbPath)
          break
        }
      }
    }

    const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm')
    const SQL = await initSqlJs({
      locateFile: () => wasmPath
    })

    if (fs.existsSync(this.dbPath)) {
      const buffer = fs.readFileSync(this.dbPath)
      this.db = new SQL.Database(buffer)
    } else {
      this.db = new SQL.Database()
    }

    this.createSchema()
    if (!this.queryAll('PRAGMA table_info(emails)').some(column => column.name === 'spam_reason')) {
      // NULL is unflagged. An empty string records an explicit user restoration.
      this.db.run('ALTER TABLE emails ADD COLUMN spam_reason TEXT')
    }
    this.ensureDefaults()
    const legacyAccounts = this.queryAll("SELECT id, password_enc FROM accounts WHERE password_enc LIKE 'plain:v1:%'")
    const config = JSON.parse(this.getSettingRaw('ai_config')!)
    if ((legacyAccounts.length || config.apiKey?.startsWith('plain:v1:')) && safeStorage.isEncryptionAvailable()) {
      for (const row of legacyAccounts) {
        this.runSql('UPDATE accounts SET password_enc = ? WHERE id = ?', [
          encryptSecret(decryptSecret(String(row.password_enc))), row.id
        ])
      }
      if (config.apiKey?.startsWith('plain:v1:')) {
        config.apiKey = encryptSecret(decryptSecret(config.apiKey))
        this.setSettingRaw('ai_config', JSON.stringify(config))
      }
    }
    this.flush()
  }

  private createSchema(): void {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        provider TEXT NOT NULL,
        imap_host TEXT NOT NULL,
        imap_port INTEGER NOT NULL,
        imap_secure INTEGER NOT NULL DEFAULT 1,
        smtp_host TEXT NOT NULL,
        smtp_port INTEGER NOT NULL,
        smtp_secure INTEGER NOT NULL DEFAULT 1,
        username TEXT NOT NULL,
        password_enc TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_sync_at TEXT,
        sync_status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT
      );

      CREATE TABLE IF NOT EXISTS emails (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        folder TEXT NOT NULL DEFAULT 'INBOX',
        uid INTEGER NOT NULL,
        message_id TEXT NOT NULL,
        in_reply_to TEXT,
        from_name TEXT NOT NULL DEFAULT '',
        from_address TEXT NOT NULL DEFAULT '',
        to_addresses TEXT NOT NULL DEFAULT '',
        cc_addresses TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '(无主题)',
        snippet TEXT NOT NULL DEFAULT '',
        text_body TEXT NOT NULL DEFAULT '',
        html_body TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        is_starred INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        has_attachments INTEGER NOT NULL DEFAULT 0,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        ai_category TEXT,
        ai_priority TEXT,
        ai_summary TEXT,
        ai_action_items_json TEXT NOT NULL DEFAULT '[]',
        ai_needs_reply INTEGER NOT NULL DEFAULT 0,
        ai_processed_at TEXT,
        UNIQUE(account_id, folder, uid)
      );

      CREATE INDEX IF NOT EXISTS idx_emails_account_date ON emails(account_id, date DESC);
      CREATE INDEX IF NOT EXISTS idx_emails_folder_archived ON emails(folder, is_archived, date DESC);
      CREATE INDEX IF NOT EXISTS idx_emails_category ON emails(ai_category);

      CREATE TABLE IF NOT EXISTS drafts (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        to_addresses TEXT NOT NULL DEFAULT '',
        cc_addresses TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        in_reply_to_email_id TEXT,
        created_by TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        instruction TEXT NOT NULL,
        action TEXT NOT NULL,
        target_category TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS action_logs (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
  }

  private ensureDefaults(): void {
    const existingMcp = this.getSettingRaw('mcp_config')
    if (!existingMcp) {
      const defaultMcp: McpConfig = {
        enabled: true,
        port: 3847,
        token: crypto.randomBytes(24).toString('hex'),
        allowSendEmail: false
      }
      this.setSettingRaw('mcp_config', JSON.stringify(defaultMcp))
    }

    const existingAi = this.getSettingRaw('ai_config')
    if (!existingAi) {
      const defaultAi: AiConfig = {
        provider: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
        fastModel: 'deepseek-chat',
        autoTriageOnSync: true,
        maxEmailsPerSync: 15
      }
      this.setSettingRaw('ai_config', JSON.stringify(defaultAi))
    }
  }

  private scheduleSave(): void {
    this.dirty = true
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.flush()
    }, 300)
  }

  flush(): void {
    if (!this.db || !this.dbPath) return
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
    const data = this.db.export()
    const tmpPath = `${this.dbPath}.tmp`
    fs.writeFileSync(tmpPath, Buffer.from(data))
    fs.renameSync(tmpPath, this.dbPath)
    this.dirty = false
  }

  private queryAll(sql: string, params: SqlValue[] = []): RowObject[] {
    const stmt = this.db.prepare(sql)
    try {
      stmt.bind(params)
      const rows: RowObject[] = []
      while (stmt.step()) {
        rows.push(stmt.getAsObject())
      }
      return rows
    } finally {
      stmt.free()
    }
  }

  private queryOne(sql: string, params: SqlValue[] = []): RowObject | null {
    const rows = this.queryAll(sql, params)
    return rows.length > 0 ? rows[0] : null
  }

  private runSql(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params)
    this.scheduleSave()
  }

  private getSettingRaw(key: string): string | null {
    const row = this.queryOne('SELECT value FROM settings WHERE key = ?', [key])
    return row ? String(row.value) : null
  }

  private setSettingRaw(key: string, value: string): void {
    this.runSql(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value]
    )
  }

  // ---------- Accounts ----------

  private mapAccount(row: RowObject): Account {
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      provider: String(row.provider) as Account['provider'],
      imapHost: String(row.imap_host),
      imapPort: Number(row.imap_port),
      imapSecure: Boolean(row.imap_secure),
      smtpHost: String(row.smtp_host),
      smtpPort: Number(row.smtp_port),
      smtpSecure: Boolean(row.smtp_secure),
      username: String(row.username),
      createdAt: String(row.created_at),
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
      syncStatus: String(row.sync_status) as Account['syncStatus'],
      lastError: row.last_error ? String(row.last_error) : null
    }
  }

  listAccounts(): Account[] {
    return this.queryAll('SELECT * FROM accounts ORDER BY created_at ASC').map((r) =>
      this.mapAccount(r)
    )
  }

  getAccountWithPassword(id: string): (Account & { password: string }) | null {
    const row = this.queryOne('SELECT * FROM accounts WHERE id = ?', [id])
    if (!row) return null
    return {
      ...this.mapAccount(row),
      password: decryptSecret(String(row.password_enc))
    }
  }

  saveAccount(input: AccountInput): Account {
    const now = new Date().toISOString()
    if (input.id) {
      const existing = this.queryOne('SELECT * FROM accounts WHERE id = ?', [input.id])
      if (existing) {
        const passwordEnc = input.password
          ? encryptSecret(input.password)
          : String(existing.password_enc)
        this.runSql(
          `UPDATE accounts SET
            name = ?, email = ?, provider = ?,
            imap_host = ?, imap_port = ?, imap_secure = ?,
            smtp_host = ?, smtp_port = ?, smtp_secure = ?,
            username = ?, password_enc = ?
          WHERE id = ?`,
          [
            input.name,
            input.email,
            input.provider,
            input.imapHost,
            input.imapPort,
            input.imapSecure ? 1 : 0,
            input.smtpHost,
            input.smtpPort,
            input.smtpSecure ? 1 : 0,
            input.username,
            passwordEnc,
            input.id
          ]
        )
        return this.mapAccount(this.queryOne('SELECT * FROM accounts WHERE id = ?', [input.id])!)
      }
    }

    const id = input.id || crypto.randomUUID()
    const passwordEnc = encryptSecret(input.password || '')
    this.runSql(
      `INSERT INTO accounts (
        id, name, email, provider,
        imap_host, imap_port, imap_secure,
        smtp_host, smtp_port, smtp_secure,
        username, password_enc, created_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle')`,
      [
        id,
        input.name,
        input.email,
        input.provider,
        input.imapHost,
        input.imapPort,
        input.imapSecure ? 1 : 0,
        input.smtpHost,
        input.smtpPort,
        input.smtpSecure ? 1 : 0,
        input.username,
        passwordEnc,
        now
      ]
    )
    return this.mapAccount(this.queryOne('SELECT * FROM accounts WHERE id = ?', [id])!)
  }

  deleteAccount(id: string): void {
    this.runSql('DELETE FROM emails WHERE account_id = ?', [id])
    this.runSql('DELETE FROM drafts WHERE account_id = ?', [id])
    this.runSql('DELETE FROM accounts WHERE id = ?', [id])
  }

  updateAccountSyncState(
    id: string,
    status: Account['syncStatus'],
    lastError: string | null = null,
    updateLastSync = false
  ): void {
    if (updateLastSync) {
      this.runSql(
        'UPDATE accounts SET sync_status = ?, last_error = ?, last_sync_at = ? WHERE id = ?',
        [status, lastError, new Date().toISOString(), id]
      )
    } else {
      this.runSql('UPDATE accounts SET sync_status = ?, last_error = ? WHERE id = ?', [
        status,
        lastError,
        id
      ])
    }
  }

  // ---------- Emails ----------

  private mapEmail(row: RowObject): EmailMessage {
    let attachments: EmailAttachment[] = []
    let aiActionItems: string[] = []
    try {
      attachments = JSON.parse(String(row.attachments_json || '[]'))
    } catch {
      attachments = []
    }
    try {
      aiActionItems = JSON.parse(String(row.ai_action_items_json || '[]'))
    } catch {
      aiActionItems = []
    }
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      folder: String(row.folder),
      uid: Number(row.uid),
      messageId: String(row.message_id),
      inReplyTo: row.in_reply_to ? String(row.in_reply_to) : null,
      fromName: String(row.from_name || ''),
      fromAddress: String(row.from_address || ''),
      toAddresses: String(row.to_addresses || ''),
      ccAddresses: String(row.cc_addresses || ''),
      subject: String(row.subject || '(无主题)'),
      snippet: String(row.snippet || ''),
      textBody: String(row.text_body || ''),
      htmlBody: String(row.html_body || ''),
      date: String(row.date),
      isRead: Boolean(row.is_read),
      isStarred: Boolean(row.is_starred),
      spamReason: row.spam_reason ? String(row.spam_reason) : null,
      isArchived: Boolean(row.is_archived),
      hasAttachments: Boolean(row.has_attachments),
      attachments,
      aiCategory: row.ai_category ? (String(row.ai_category) as AiCategory) : null,
      aiPriority: row.ai_priority ? (String(row.ai_priority) as AiPriority) : null,
      aiSummary: row.ai_summary ? String(row.ai_summary) : null,
      aiActionItems,
      aiNeedsReply: Boolean(row.ai_needs_reply),
      aiProcessedAt: row.ai_processed_at ? String(row.ai_processed_at) : null
    }
  }

  prepareInbox(accountId: string, validity: string): boolean {
    const key = 'uidvalidity:INBOX:' + accountId
    if (this.getSettingRaw(key) !== validity) {
      // Keep cached mail and annotations while detaching obsolete remote IDs.
      this.runSql("UPDATE emails SET uid = -rowid WHERE account_id = ? AND folder = 'INBOX' AND uid > 0", [accountId])
      this.setSettingRaw(key, validity)
    }
    return Boolean(this.queryOne("SELECT 1 FROM emails WHERE account_id = ? AND folder = 'INBOX' AND uid < 0 LIMIT 1", [accountId]))
  }

  rebindInboxMessage(accountId: string, messageId: string, uid: number): void {
    this.runSql(`UPDATE emails SET uid = ? WHERE id = (
      SELECT id FROM emails WHERE account_id = ? AND folder = 'INBOX'
      AND message_id = ? AND uid < 0 ORDER BY rowid LIMIT 1)`, [uid, accountId, messageId])
  }

  getHighestUid(accountId: string, folder = 'INBOX'): number {
    const row = this.queryOne(
      'SELECT MAX(uid) as max_uid FROM emails WHERE account_id = ? AND folder = ? AND uid > 0',
      [accountId, folder]
    )
    return row && row.max_uid !== null ? Number(row.max_uid) : 0
  }

  upsertEmail(email: Omit<EmailMessage, 'id'> & { id?: string }): EmailMessage {
    const existing = this.queryOne(
      'SELECT id FROM emails WHERE account_id = ? AND folder = ? AND uid = ?',
      [email.accountId, email.folder, email.uid]
    )
    const id = existing ? String(existing.id) : email.id || crypto.randomUUID()

    this.runSql(
      `INSERT INTO emails (
        id, account_id, folder, uid, message_id, in_reply_to,
        from_name, from_address, to_addresses, cc_addresses,
        subject, snippet, text_body, html_body, date,
        is_read, is_starred, is_archived, has_attachments, attachments_json,
        ai_category, ai_priority, ai_summary, ai_action_items_json, ai_needs_reply, ai_processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, folder, uid) DO UPDATE SET
        is_read = excluded.is_read,
        is_starred = excluded.is_starred`,
      [
        id,
        email.accountId,
        email.folder,
        email.uid,
        email.messageId,
        email.inReplyTo,
        email.fromName,
        email.fromAddress,
        email.toAddresses,
        email.ccAddresses,
        email.subject,
        email.snippet,
        email.textBody,
        email.htmlBody,
        email.date,
        email.isRead ? 1 : 0,
        email.isStarred ? 1 : 0,
        email.isArchived ? 1 : 0,
        email.hasAttachments ? 1 : 0,
        JSON.stringify(email.attachments || []),
        email.aiCategory,
        email.aiPriority,
        email.aiSummary,
        JSON.stringify(email.aiActionItems || []),
        email.aiNeedsReply ? 1 : 0,
        email.aiProcessedAt
      ]
    )
    return this.getEmailById(id)!
  }

  getEmailById(id: string): EmailMessage | null {
    const row = this.queryOne('SELECT * FROM emails WHERE id = ?', [id])
    return row ? this.mapEmail(row) : null
  }

  listEmails(filter: EmailListFilter = {}): EmailMessage[] {
    const where: string[] = []
    const params: SqlValue[] = []

    if (filter.accountId) {
      where.push('account_id = ?')
      params.push(filter.accountId)
    }

    const folder = filter.folder || 'inbox'
    where.push(folder === 'spam' ? "COALESCE(spam_reason, '') <> ''" : "COALESCE(spam_reason, '') = ''")
    if (folder === 'inbox') {
      where.push("folder = 'INBOX' AND is_archived = 0")
    } else if (folder === 'starred') {
      where.push('is_starred = 1')
    } else if (folder === 'archive') {
      where.push('is_archived = 1')
    } else if (folder === 'sent') {
      where.push("folder = 'Sent'")
    }

    if (filter.aiCategory) {
      where.push('ai_category = ?')
      params.push(filter.aiCategory)
    }

    if (filter.needsReply) {
      where.push('ai_needs_reply = 1 AND is_archived = 0')
    }

    if (filter.unreadOnly) {
      where.push('is_read = 0')
    }

    if (filter.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`
      where.push(
        '(subject LIKE ? OR from_name LIKE ? OR from_address LIKE ? OR snippet LIKE ? OR text_body LIKE ? OR ai_summary LIKE ?)'
      )
      params.push(q, q, q, q, q, q)
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const limit = filter.limit || 100
    const offset = filter.offset || 0

    const rows = this.queryAll(
      `SELECT * FROM emails ${whereClause} ORDER BY date DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )
    return rows.map((r) => this.mapEmail(r))
  }

  listUntriagedEmails(accountId?: string, limit = 15): EmailMessage[] {
    if (accountId) {
      return this.queryAll(
        `SELECT * FROM emails
         WHERE account_id = ? AND folder = 'INBOX' AND ai_processed_at IS NULL
         ORDER BY date DESC LIMIT ?`,
        [accountId, limit]
      ).map((r) => this.mapEmail(r))
    }
    return this.queryAll(
      `SELECT * FROM emails
       WHERE folder = 'INBOX' AND ai_processed_at IS NULL
       ORDER BY date DESC LIMIT ?`,
      [limit]
    ).map((r) => this.mapEmail(r))
  }

  updateEmailFlags(
    id: string,
    patch: Partial<{
      isRead: boolean
      isStarred: boolean
      isArchived: boolean
      aiCategory: AiCategory | null
    }>,
    actor: ActionLog['actor'] = 'user'
  ): EmailMessage | null {
    const sets: string[] = []
    const params: SqlValue[] = []
    if (patch.isRead !== undefined) {
      sets.push('is_read = ?')
      params.push(patch.isRead ? 1 : 0)
    }
    if (patch.isStarred !== undefined) {
      sets.push('is_starred = ?')
      params.push(patch.isStarred ? 1 : 0)
    }
    if (patch.isArchived !== undefined) {
      sets.push('is_archived = ?')
      params.push(patch.isArchived ? 1 : 0)
    }
    if (patch.aiCategory !== undefined) {
      sets.push('ai_category = ?')
      params.push(patch.aiCategory)
    }
    if (sets.length === 0) return this.getEmailById(id)

    this.runSql(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
    this.logAction(actor, 'update_email', id, JSON.stringify(patch))
    return this.getEmailById(id)
  }

  restoreSpam(id: string): void {
    this.runSql("UPDATE emails SET spam_reason = '', is_archived = 0 WHERE id = ? AND COALESCE(spam_reason, '') <> ''", [id])
  }

  saveEmailTriage(id: string, triage: AiTriageResult): EmailMessage | null {
    this.runSql(
      `UPDATE emails SET
        ai_category = ?,
        ai_priority = ?,
        ai_summary = ?,
        ai_action_items_json = ?,
        ai_needs_reply = ?,
        spam_reason = CASE WHEN folder = 'INBOX' AND spam_reason IS NOT '' THEN ? ELSE spam_reason END,
        ai_processed_at = ?
      WHERE id = ?`,
      [
        triage.category,
        triage.priority,
        triage.summary,
        JSON.stringify(triage.actionItems || []),
        triage.needsReply ? 1 : 0,
        triage.spamReason,
        new Date().toISOString(),
        id
      ]
    )
    return this.getEmailById(id)
  }

  getFolderCounts(accountId?: string): FolderCounts {
    const accFilter = accountId ? 'AND account_id = ?' : ''
    const params: SqlValue[] = accountId ? [accountId] : []

    const countQuery = (sql: string, p: SqlValue[] = params): number => {
      const row = this.queryOne(sql, p)
      return row ? Number(row.cnt || 0) : 0
    }

    const spam = countQuery(`SELECT COUNT(*) AS cnt FROM emails WHERE COALESCE(spam_reason, '') <> '' ${accFilter}`)
    const inbox = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 ${accFilter}`)
    const unread = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_read = 0 ${accFilter}`)
    const starred = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND is_starred = 1 ${accFilter}`)
    const needsReply = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND ai_needs_reply = 1 ${accFilter}`)
    const archive = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND is_archived = 1 ${accFilter}`)
    const drafts = countQuery(
      accountId ? 'SELECT COUNT(*) as cnt FROM drafts WHERE account_id = ?' : 'SELECT COUNT(*) as cnt FROM drafts',
      params
    )

    const catRows = this.queryAll(
      `SELECT ai_category, COUNT(*) as cnt FROM emails
       WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND ai_category IS NOT NULL ${accFilter}
       GROUP BY ai_category`,
      params
    )
    const categories: Record<string, number> = {}
    for (const r of catRows) {
      if (r.ai_category) {
        categories[String(r.ai_category)] = Number(r.cnt || 0)
      }
    }

    return { spam, inbox, unread, starred, needsReply, archive, drafts, categories }
  }

  // ---------- Drafts ----------

  private mapDraft(row: RowObject): Draft {
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      toAddresses: String(row.to_addresses || ''),
      ccAddresses: String(row.cc_addresses || ''),
      subject: String(row.subject || ''),
      body: String(row.body || ''),
      inReplyToEmailId: row.in_reply_to_email_id ? String(row.in_reply_to_email_id) : null,
      createdBy: String(row.created_by) as Draft['createdBy'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    }
  }

  listDrafts(accountId?: string): Draft[] {
    if (accountId) {
      return this.queryAll('SELECT * FROM drafts WHERE account_id = ? ORDER BY updated_at DESC', [
        accountId
      ]).map((r) => this.mapDraft(r))
    }
    return this.queryAll('SELECT * FROM drafts ORDER BY updated_at DESC').map((r) =>
      this.mapDraft(r)
    )
  }

  saveDraft(input: {
    id?: string
    accountId: string
    toAddresses: string
    ccAddresses?: string
    subject: string
    body: string
    inReplyToEmailId?: string | null
    createdBy?: Draft['createdBy']
  }): Draft {
    const now = new Date().toISOString()
    const id = input.id || crypto.randomUUID()
    const existing = this.queryOne('SELECT id FROM drafts WHERE id = ?', [id])
    if (existing) {
      this.runSql(
        `UPDATE drafts SET to_addresses = ?, cc_addresses = ?, subject = ?, body = ?, updated_at = ? WHERE id = ?`,
        [input.toAddresses, input.ccAddresses || '', input.subject, input.body, now, id]
      )
    } else {
      this.runSql(
        `INSERT INTO drafts (id, account_id, to_addresses, cc_addresses, subject, body, in_reply_to_email_id, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.accountId,
          input.toAddresses,
          input.ccAddresses || '',
          input.subject,
          input.body,
          input.inReplyToEmailId || null,
          input.createdBy || 'user',
          now,
          now
        ]
      )
    }
    return this.mapDraft(this.queryOne('SELECT * FROM drafts WHERE id = ?', [id])!)
  }

  deleteDraft(id: string): void {
    this.runSql('DELETE FROM drafts WHERE id = ?', [id])
  }

  // ---------- AI Rules ----------

  private mapRule(row: RowObject): AiRule {
    return {
      id: String(row.id),
      name: String(row.name),
      instruction: String(row.instruction),
      action: String(row.action) as AiRule['action'],
      targetCategory: row.target_category ? (String(row.target_category) as AiCategory) : null,
      enabled: Boolean(row.enabled),
      createdAt: String(row.created_at)
    }
  }

  listRules(): AiRule[] {
    return this.queryAll('SELECT * FROM ai_rules ORDER BY created_at DESC').map((r) =>
      this.mapRule(r)
    )
  }

  saveRule(input: {
    id?: string
    name: string
    instruction: string
    action: AiRule['action']
    targetCategory?: AiCategory | null
    enabled?: boolean
  }): AiRule {
    const id = input.id || crypto.randomUUID()
    const existing = this.queryOne('SELECT id FROM ai_rules WHERE id = ?', [id])
    if (existing) {
      this.runSql(
        'UPDATE ai_rules SET name = ?, instruction = ?, action = ?, target_category = ?, enabled = ? WHERE id = ?',
        [
          input.name,
          input.instruction,
          input.action,
          input.targetCategory || null,
          input.enabled === false ? 0 : 1,
          id
        ]
      )
    } else {
      this.runSql(
        'INSERT INTO ai_rules (id, name, instruction, action, target_category, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          input.name,
          input.instruction,
          input.action,
          input.targetCategory || null,
          input.enabled === false ? 0 : 1,
          new Date().toISOString()
        ]
      )
    }
    return this.mapRule(this.queryOne('SELECT * FROM ai_rules WHERE id = ?', [id])!)
  }

  deleteRule(id: string): void {
    this.runSql('DELETE FROM ai_rules WHERE id = ?', [id])
  }

  // ---------- Configs ----------

  getAiConfig(includeSecret = false): AiConfig {
    const raw = this.getSettingRaw('ai_config')
    const parsed: AiConfig = raw
      ? JSON.parse(raw)
      : {
          provider: 'openai-compatible',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: '',
          model: 'deepseek-chat',
          fastModel: 'deepseek-chat',
          autoTriageOnSync: true,
          maxEmailsPerSync: 15
        }
    return {
      ...parsed,
      apiKey: includeSecret ? decryptSecret(parsed.apiKey || '') : '',
      hasApiKey: Boolean(parsed.apiKey)
    }
  }

  saveAiConfig(input: Partial<AiConfig>): AiConfig {
    const current = this.getAiConfig(true)
    const nextApiKey =
      input.apiKey === '__CLEAR__'
        ? ''
        : input.apiKey !== undefined && input.apiKey !== ''
          ? input.apiKey
          : current.apiKey

    const next: AiConfig = {
      provider: input.provider ?? current.provider,
      baseUrl: input.baseUrl ?? current.baseUrl,
      apiKey: encryptSecret(nextApiKey),
      model: input.model ?? current.model,
      fastModel: input.fastModel ?? current.fastModel,
      autoTriageOnSync: input.autoTriageOnSync ?? current.autoTriageOnSync,
      maxEmailsPerSync: input.maxEmailsPerSync ?? current.maxEmailsPerSync
    }
    this.setSettingRaw('ai_config', JSON.stringify(next))
    return this.getAiConfig(false)
  }

  private nextReportTime(time: string, now: Date): string {
    const [hour, minute] = time.split(':').map(Number)
    const next = new Date(now)
    next.setHours(hour, minute, 0, 0)
    if (next <= now) next.setDate(next.getDate() + 1)
    return next.toISOString()
  }

  getReportState(now = new Date()): ReportState {
    const raw = this.getSettingRaw('daily_report')
    if (raw) return JSON.parse(raw)
    const state = { enabled: true, time: '18:00', nextDue: this.nextReportTime('18:00', now), last: null }
    this.setSettingRaw('daily_report', JSON.stringify(state))
    return state
  }

  configureReport(enabled: boolean, time: string): ReportState {
    if (typeof enabled !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new Error('请选择有效的汇报时间')
    }
    const state = { ...this.getReportState(), enabled, time, nextDue: this.nextReportTime(time, new Date()) }
    this.setSettingRaw('daily_report', JSON.stringify(state))
    return state
  }

  previewReport(now = new Date()): MailReport {
    const from = new Date(now.getTime() - 24 * 3600000).toISOString()
    const through = now.toISOString()
    const row = this.queryOne(`SELECT COUNT(*) AS received,
      COUNT(CASE WHEN ai_category = 'important' OR ai_priority = 'high' THEN 1 END) AS important
      FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND date > ? AND date <= ?`, [from, through])!
    const pendingFilter = "COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND ai_needs_reply = 1"
    const pending = Number(this.queryOne('SELECT COUNT(*) AS n FROM emails WHERE ' + pendingFilter)!.n)
    const subjects = this.queryAll('SELECT subject FROM emails WHERE ' + pendingFilter +
      ' ORDER BY date DESC, id LIMIT 5').map(r => String(r.subject))
    return { from, through, received: Number(row.received), important: Number(row.important), pending, subjects }
  }

  takeDueReport(now = new Date()): MailReport | null {
    const state = this.getReportState(now)
    if (!state.enabled || now < new Date(state.nextDue)) return null
    state.last = this.previewReport(now)
    state.nextDue = this.nextReportTime(state.time, now)
    this.setSettingRaw('daily_report', JSON.stringify(state))
    this.flush()
    return state.last
  }

  getMcpConfig(): McpConfig {
    const raw = this.getSettingRaw('mcp_config')
    if (raw) return JSON.parse(raw)
    return {
      enabled: true,
      port: 3847,
      token: crypto.randomBytes(24).toString('hex'),
      allowSendEmail: false
    }
  }

  saveMcpConfig(input: Partial<McpConfig>): McpConfig {
    const current = this.getMcpConfig()
    const next: McpConfig = {
      enabled: input.enabled ?? current.enabled,
      port: input.port ?? current.port,
      token: input.token ?? current.token,
      allowSendEmail: input.allowSendEmail ?? current.allowSendEmail
    }
    this.setSettingRaw('mcp_config', JSON.stringify(next))
    return next
  }

  // ---------- Action Logs ----------

  logAction(actor: ActionLog['actor'], action: string, targetId: string, detail: string): void {
    this.runSql(
      'INSERT INTO action_logs (id, actor, action, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), actor, action, targetId, detail, new Date().toISOString()]
    )
  }

  // ---------- Demo Data ----------

  seedDemoData(): { account: Account; count: number } {
    const existingDemo = this.listAccounts().find(
      (a) => a.email === 'demo@miaomail.local' || a.email === 'demo@mailagent.local'
    )
    const account =
      existingDemo ||
      this.saveAccount({
        name: '喵邮演示账号 (Demo)',
        email: 'demo@miaomail.local',
        provider: 'custom',
        imapHost: 'imap.demo.local',
        imapPort: 993,
        imapSecure: true,
        smtpHost: 'smtp.demo.local',
        smtpPort: 465,
        smtpSecure: true,
        username: 'demo@miaomail.local',
        password: ''
      })

    const now = Date.now()
    const samples: Array<Omit<EmailMessage, 'id'>> = [
      {
        accountId: account.id,
        folder: 'INBOX',
        uid: 1001,
        messageId: '<demo-1001@miaomail.local>',
        inReplyTo: null,
        fromName: '林致远 · 产品总监',
        fromAddress: 'lin@acme-studio.cn',
        toAddresses: account.email,
        ccAddresses: 'tech@acme-studio.cn',
        subject: 'Q4 客户端架构评审与下周三发版排期确认',
        snippet: '你好，附件是我们整理的 Q4 版本里程碑，麻烦在周四下午 5 点前确认最终接口范围…',
        textBody:
          '你好，\n\n附件是我们整理的 Q4 客户端架构评审结论和下周三发版排期。\n\n有两件事需要你在本周四（12月11日）17:00 前回复确认：\n1. 本地 MCP 接口是否包含发送邮件的二次确认弹窗；\n2. macOS 打包签名证书是否已经就绪。\n\n祝好，\n林致远',
        htmlBody: '',
        date: new Date(now - 1000 * 60 * 35).toISOString(),
        isRead: false,
        isStarred: true,
        isArchived: false,
        hasAttachments: true,
        attachments: [
          { filename: 'Q4_Release_Schedule.pdf', contentType: 'application/pdf', size: 284120 }
        ],
        aiCategory: 'important',
        aiPriority: 'high',
        aiSummary: '产品总监请求在周四 17:00 前确认 MCP 发件二次确认方案及 macOS 签名证书状态。',
        aiActionItems: ['周四 17:00 前回复确认 MCP 发件确认机制', '确认 macOS 打包签名证书状态'],
        aiNeedsReply: true,
        aiProcessedAt: new Date(now - 1000 * 60 * 30).toISOString()
      },
      {
        accountId: account.id,
        folder: 'INBOX',
        uid: 1002,
        messageId: '<demo-1002@miaomail.local>',
        inReplyTo: null,
        fromName: '阿里云账单中心',
        fromAddress: 'billing@notice.aliyun.com',
        toAddresses: account.email,
        ccAddresses: '',
        subject: '【电子发票】2026年11月云服务账单与电子发票已开具（¥368.50）',
        snippet: '尊敬的用户，您 2026 年 11 月的云服务账单金额为 ¥368.50，电子发票 PDF 已随邮件附上…',
        textBody:
          '尊敬的用户：\n\n您 2026 年 11 月的云服务消费账单已出，总计金额 ¥368.50，已完成自动扣款。\n电子发票（增值税普通发票）已附在邮件中，可用于财务报销。\n\n阿里云账单中心',
        htmlBody: '',
        date: new Date(now - 1000 * 60 * 180).toISOString(),
        isRead: false,
        isStarred: false,
        isArchived: false,
        hasAttachments: true,
        attachments: [
          { filename: 'Aliyun_Invoice_202611.pdf', contentType: 'application/pdf', size: 96420 }
        ],
        aiCategory: 'finance',
        aiPriority: 'medium',
        aiSummary: '阿里云 2026 年 11 月账单 ¥368.50 已扣款，附电子发票 PDF。',
        aiActionItems: ['下载电子发票用于月度报销'],
        aiNeedsReply: false,
        aiProcessedAt: new Date(now - 1000 * 60 * 170).toISOString()
      },
      {
        accountId: account.id,
        folder: 'INBOX',
        uid: 1003,
        messageId: '<demo-1003@miaomail.local>',
        inReplyTo: null,
        fromName: 'GitHub',
        fromAddress: 'noreply@github.com',
        toAddresses: account.email,
        ccAddresses: '',
        subject: '[miaomail] Pull Request #12: Add Streamable HTTP MCP transport',
        snippet: '@alex-dev requested your review on #12: Adds local bearer-token auth for MCP…',
        textBody:
          '@alex-dev requested your review on Pull Request #12.\n\nChanges:\n- Implement Streamable HTTP MCP endpoint on 127.0.0.1\n- Add stdio bridge script for Claude Desktop and Cursor\n- Add unit tests for search_emails tool',
        htmlBody: '',
        date: new Date(now - 1000 * 60 * 420).toISOString(),
        isRead: true,
        isStarred: false,
        isArchived: false,
        hasAttachments: false,
        attachments: [],
        aiCategory: 'work',
        aiPriority: 'medium',
        aiSummary: 'GitHub PR #12 请求代码评审：新增本地 Streamable HTTP MCP 接口和 stdio 桥接脚本。',
        aiActionItems: ['Review PR #12 代码变更'],
        aiNeedsReply: false,
        aiProcessedAt: new Date(now - 1000 * 60 * 400).toISOString()
      },
      {
        accountId: account.id,
        folder: 'INBOX',
        uid: 1004,
        messageId: '<demo-1004@miaomail.local>',
        inReplyTo: null,
        fromName: 'Hacker Newsletter',
        fromAddress: 'digest@hackernewsletter.com',
        toAddresses: account.email,
        ccAddresses: '',
        subject: 'Issue #742: Local-first AI tools & MCP ecosystem roundup',
        snippet: 'This week: Why local-first apps are winning back developer trust, MCP server patterns…',
        textBody:
          'Top stories this week:\n1. Local-first software architecture in 2026\n2. Building interoperable desktop apps with MCP\n3. SQLite tricks for fast personal search',
        htmlBody: '',
        date: new Date(now - 1000 * 60 * 960).toISOString(),
        isRead: true,
        isStarred: false,
        isArchived: false,
        hasAttachments: false,
        attachments: [],
        aiCategory: 'newsletter',
        aiPriority: 'low',
        aiSummary: '技术周刊：本期聚焦本地优先架构、MCP 生态实践与 SQLite 搜索技巧。',
        aiActionItems: [],
        aiNeedsReply: false,
        aiProcessedAt: new Date(now - 1000 * 60 * 950).toISOString()
      }
    ]

    for (const s of samples) {
      this.upsertEmail(s)
    }

    return { account, count: samples.length }
  }
}
