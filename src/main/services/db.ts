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
  AppPreferences,
  Draft,
  EmailAttachment,
  EmailListFilter,
  EmailListResult,
  EmailMessage,
  EmailSummary,
  ContactListResult,
  ContactRecord,
  ContactSuggestion,
  EmailTranslationResult,
  FolderCounts,
  HtmlTranslationCache,
  HtmlTranslationSegment,
  ICloudSyncConfig,
  McpConfig,
  TranslateTargetLang
} from '@shared/types'
import { decryptSecret, encryptSecret } from './secret'
import { htmlToText, makeSnippet, toLikePattern } from './text'
import { cleanContactName, formatRecipient, isValidEmail, normalizeEmail, parseAddressList } from '@shared/contacts'
import { removeEmailAttachments } from './attachments'

type RowObject = Record<string, SqlValue>

const SCHEMA_VERSION = 2

/** HTML 分段译文缓存的上限：超大邮件只保留精简数据，避免撑爆本地数据库 */
const MAX_HTML_TRANSLATION_JSON = 4 * 1024 * 1024
const MAX_HTML_TRANSLATION_SEGMENTS = 4000

/** 反序列化 HTML 分段译文缓存；坏数据或超限数据直接视为无缓存，重新翻译即可 */
function parseHtmlTranslationCache(raw: SqlValue | undefined | null): HtmlTranslationCache | undefined {
  const text = typeof raw === 'string' ? raw : ''
  if (!text) return undefined
  try {
    const parsed = JSON.parse(text) as {
      version?: unknown
      htmlHash?: unknown
      skipped?: unknown
      truncated?: unknown
      translatedSubject?: unknown
      segments?: unknown
    } | null
    if (!parsed || typeof parsed !== 'object') return undefined
    if (typeof parsed.version !== 'number' || !Number.isFinite(parsed.version)) return undefined
    if (typeof parsed.htmlHash !== 'string' || !parsed.htmlHash) return undefined
    if (!Array.isArray(parsed.segments)) return undefined
    const segments: HtmlTranslationSegment[] = []
    for (const item of parsed.segments) {
      if (!item || typeof item !== 'object') continue
      const row = item as { id?: unknown; source?: unknown; target?: unknown }
      const id = Number(row.id)
      const target = typeof row.target === 'string' ? row.target : ''
      if (!Number.isFinite(id) || id < 0 || !target) continue
      segments.push({
        id,
        source: typeof row.source === 'string' ? row.source : '',
        target
      })
    }
    if (segments.length === 0) return undefined
    return {
      version: parsed.version,
      htmlHash: parsed.htmlHash,
      skipped: typeof parsed.skipped === 'number' && Number.isFinite(parsed.skipped) ? parsed.skipped : 0,
      truncated: Boolean(parsed.truncated),
      translatedSubject:
        typeof parsed.translatedSubject === 'string' && parsed.translatedSubject.trim()
          ? parsed.translatedSubject
          : undefined,
      segments: segments.slice(0, MAX_HTML_TRANSLATION_SEGMENTS)
    }
  } catch {
    return undefined
  }
}

/** 序列化 HTML 分段译文缓存；超限时先丢掉 source 原文，仍然超限就放弃保存分段缓存 */
function serializeHtmlTranslationCache(cache: HtmlTranslationCache | undefined): string | null {
  if (!cache || !Array.isArray(cache.segments) || cache.segments.length === 0) return null
  const segments = cache.segments.slice(0, MAX_HTML_TRANSLATION_SEGMENTS)
  const full: HtmlTranslationCache = { ...cache, segments }
  let json = JSON.stringify(full)
  if (json.length > MAX_HTML_TRANSLATION_JSON) {
    json = JSON.stringify({ ...full, segments: segments.map((item) => ({ ...item, source: '' })) })
  }
  if (json.length > MAX_HTML_TRANSLATION_JSON) {
    return null
  }
  return json
}

/** 让 LIKE 查询里的用户输入按字面量匹配 */
function escapeLikeText(value: string): string {
  return value.replace(/[\\%_]/g, (char) => '\\' + char)
}

/** 联系人时间统一成 ISO；坏值按当前时间处理，避免排序时比较失败 */
function normalizeContactTime(value?: string | null): string {
  const text = String(value || '').trim()
  if (text) {
    const time = Date.parse(text)
    if (Number.isFinite(time)) return new Date(time).toISOString()
  }
  return new Date().toISOString()
}

function clampLimit(value: unknown, fallback: number, min: number, max: number): number {
  const num = Math.trunc(Number(value))
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.min(max, Math.max(min, num))
}

export interface SyncedRuleRecord extends AiRule {
  updatedAt: string
  deletedAt: string | null
}

export interface SyncedAccountMeta {
  email: string
  name: string
  provider: Account['provider']
  imapHost: string
  imapPort: number
  imapSecure: boolean
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  username: string
  updatedAt: string
  deletedAt: string | null
}

export interface SyncedTriageRecord {
  messageId: string
  date: string
  aiCategory: AiCategory | null
  aiPriority: AiPriority | null
  aiSummary: string | null
  aiActionItems: string[]
  aiNeedsReply: boolean
  isArchived: boolean
  spamReason: string | null
  updatedAt: string
}

export interface SyncFolderState {
  uidValidity: string | null
  highestUid: number
  /** 历史回填游标：下一次要向前回填的结束 UID（0 表示已回填到底） */
  backfillTop: number
  lastSyncAt: string | null
  lastError?: string | null
}

export interface FolderPrepareResult {
  uidValidityChanged: boolean
  highestUid: number
  backfillTop: number
  hasNegativeUids: boolean
}

export class DatabaseService {
  private db!: Database
  private dbPath = ''
  private saveTimer: NodeJS.Timeout | null = null
  private dirty = false
  private lastSaveError: string | null = null
  /** MCP Token 明文缓存：钥匙串解密较慢且可能触发系统授权，进程内只解密一次 */
  private mcpTokenCache: string | null = null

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
      this.backupBeforeMigrate()
      const buffer = fs.readFileSync(this.dbPath)
      this.db = new SQL.Database(buffer)
    } else {
      this.db = new SQL.Database()
    }

    this.createSchema()
    this.migrate()
    this.ensureDefaults()
    this.encryptLegacySecrets()
    this.backfillVisibleText()
    this.normalizeFolderFlags()
    this.repairStuckSyncState()
    this.ensureContactIndex()
    this.flush()
  }

  /** 迁移前留一份备份，避免 schema 升级失败导致数据不可用 */
  private backupBeforeMigrate(): void {
    try {
      if (!fs.existsSync(this.dbPath)) return
      const version = this.dbPath + '.bak'
      const stat = fs.statSync(this.dbPath)
      if (stat.size < 4096) return
      if (fs.existsSync(version) && Date.now() - fs.statSync(version).mtimeMs < 86_400_000) return
      fs.copyFileSync(this.dbPath, version)
    } catch {
      // 备份失败不应阻塞启动
    }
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
        spam_reason TEXT,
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

      CREATE TABLE IF NOT EXISTS email_translations (
        email_id TEXT NOT NULL,
        target_lang TEXT NOT NULL,
        detected_source_lang TEXT,
        translated_subject TEXT NOT NULL,
        translated_body TEXT NOT NULL,
        truncated INTEGER NOT NULL DEFAULT 0,
        translated_at TEXT NOT NULL,
        PRIMARY KEY (email_id, target_lang)
      );

      CREATE TABLE IF NOT EXISTS contacts (
        email TEXT PRIMARY KEY,
        name TEXT NOT NULL DEFAULT '',
        sent_count INTEGER NOT NULL DEFAULT 0,
        received_count INTEGER NOT NULL DEFAULT 0,
        last_used_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_contacts_last_used ON contacts(last_used_at DESC);
      CREATE INDEX IF NOT EXISTS idx_contacts_usage ON contacts(sent_count, received_count);
    `)
  }

  private columnNames(table: string): string[] {
    return this.queryAll(`PRAGMA table_info(${table})`).map((row) => String(row.name))
  }

  private addColumnIfMissing(table: string, column: string, definition: string): void {
    if (this.columnNames(table).includes(column)) return
    this.db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }

  private migrate(): void {
    this.addColumnIfMissing('emails', 'spam_reason', 'TEXT')
    this.addColumnIfMissing('emails', 'is_deleted', 'INTEGER NOT NULL DEFAULT 0')
    this.addColumnIfMissing('emails', 'flags_dirty', 'INTEGER NOT NULL DEFAULT 0')
    this.addColumnIfMissing('emails', 'uid_validity', 'TEXT')
    this.addColumnIfMissing('emails', 'triage_updated_at', 'TEXT')
    this.addColumnIfMissing('accounts', 'updated_at', 'TEXT')
    this.addColumnIfMissing('ai_rules', 'updated_at', 'TEXT')
    this.addColumnIfMissing('ai_rules', 'deleted_at', 'TEXT')
    this.addColumnIfMissing('drafts', 'bcc_addresses', "TEXT NOT NULL DEFAULT ''")
    this.addColumnIfMissing('drafts', 'attachments_json', "TEXT NOT NULL DEFAULT '[]'")
    this.addColumnIfMissing('drafts', 'body_html', "TEXT NOT NULL DEFAULT ''")
    this.addColumnIfMissing('drafts', 'imap_uid', 'INTEGER')
    this.addColumnIfMissing('drafts', 'imap_folder', 'TEXT')
    this.addColumnIfMissing('email_translations', 'html_translation_json', 'TEXT')
    this.db.run('UPDATE accounts SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL')
    this.db.run('UPDATE ai_rules SET updated_at = COALESCE(updated_at, created_at) WHERE updated_at IS NULL')
    this.db.run('CREATE INDEX IF NOT EXISTS idx_emails_deleted ON emails(is_deleted, folder)')
    this.db.run('CREATE INDEX IF NOT EXISTS idx_emails_message_id ON emails(account_id, message_id)')
    this.setSettingRaw('schema_version', String(SCHEMA_VERSION))
  }

  private ensureDefaults(): void {
    const existingMcp = this.getSettingRaw('mcp_config')
    if (!existingMcp) {
      const defaultMcp: McpConfig = {
        enabled: true,
        port: 3847,
        token: crypto.randomBytes(24).toString('hex'),
        allowSendEmail: false,
        readOnly: true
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

  private encryptLegacySecrets(): void {
    try {
      // 只有确实存在明文旧数据时才访问钥匙串：否则首次启动会卡在系统授权弹窗上
      // （safeStorage 一旦被调用，新签名的应用会弹钥匙串授权，窗口还没出现就像"打不开"）
      const legacyAccounts = this.queryAll("SELECT id, password_enc FROM accounts WHERE password_enc LIKE 'plain:v1:%'")
      const config = this.readSettingJson<AiConfig>('ai_config', null as unknown as AiConfig)
      const needsMigration = legacyAccounts.length > 0 || Boolean(config?.apiKey?.startsWith('plain:v1:'))
      if (!needsMigration) return
      if (!safeStorage.isEncryptionAvailable()) return
      for (const row of legacyAccounts) {
        this.db.run('UPDATE accounts SET password_enc = ? WHERE id = ?', [
          encryptSecret(decryptSecret(String(row.password_enc))),
          String(row.id)
        ])
      }
      if (config?.apiKey?.startsWith('plain:v1:')) {
        config.apiKey = encryptSecret(decryptSecret(config.apiKey))
        this.setSettingRaw('ai_config', JSON.stringify(config))
      }
    } catch (err) {
      console.warn('[db] 旧凭据迁移失败', err)
    }
  }

  /**
   * 历史数据里 HTML-only 邮件的 text_body 为空、snippet 是 CSS/JS，
   * 这里做一次性回填，让 AI 摘要与搜索都能看到可见正文。
   */
  private backfillVisibleText(): void {
    const doneKey = 'backfill_visible_text_v2'
    if (this.getSettingRaw(doneKey) === '1') return
    try {
      const rows = this.queryAll(
        "SELECT id, html_body, snippet FROM emails WHERE (text_body IS NULL OR text_body = '') AND html_body <> ''"
      )
      for (const row of rows) {
        const visible = htmlToText(String(row.html_body || ''))
        if (!visible) continue
        this.db.run('UPDATE emails SET text_body = ?, snippet = ? WHERE id = ?', [
          visible.slice(0, 200_000),
          makeSnippet(visible, ''),
          String(row.id)
        ])
      }
      // 已有 text_body 但 snippet 里混入 CSS/JS 的，也重新生成一次
      const noisy = this.queryAll(
        "SELECT id, text_body, snippet FROM emails WHERE snippet LIKE '%{ %' OR snippet LIKE '%function %' OR snippet LIKE '%@media%'"
      )
      for (const row of noisy) {
        const clean = makeSnippet(String(row.text_body || ''), '')
        if (clean && clean !== row.snippet) {
          this.db.run('UPDATE emails SET snippet = ? WHERE id = ?', [clean, String(row.id)])
        }
      }
      this.setSettingRaw(doneKey, '1')
    } catch (err) {
      console.warn('[db] 正文回填失败', err)
    }
  }

  /** 服务器垃圾箱/回收站的邮件要能在对应视图中看到 */
  private normalizeFolderFlags(): void {
    try {
      this.db.run("UPDATE emails SET spam_reason = '服务器垃圾邮件箱' WHERE folder = 'Junk' AND COALESCE(spam_reason, '') = ''")
      this.db.run("UPDATE emails SET is_deleted = 1 WHERE folder = 'Trash' AND is_deleted = 0")
      this.db.run("UPDATE emails SET is_deleted = 1 WHERE folder = 'Drafts'")
    } catch (err) {
      console.warn('[db] 文件夹状态补正失败', err)
    }
  }

  /** 上次异常退出可能把账号留在 syncing，启动时重置 */
  private repairStuckSyncState(): void {
    this.db.run("UPDATE accounts SET sync_status = 'idle' WHERE sync_status = 'syncing'")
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
    try {
      const data = this.db.export()
      const tmpPath = `${this.dbPath}.tmp`
      const fd = fs.openSync(tmpPath, 'w')
      try {
        fs.writeFileSync(fd, Buffer.from(data))
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(tmpPath, this.dbPath)
      this.dirty = false
      this.lastSaveError = null
    } catch (err) {
      this.lastSaveError = err instanceof Error ? err.message : String(err)
      console.error('[db] 写入数据库失败', err)
    }
  }

  getLastSaveError(): string | null {
    return this.lastSaveError
  }

  hasUnsavedWork(): boolean {
    return this.dirty || Boolean(this.saveTimer && this.dirty)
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

  /** 设置项一律容错解析，损坏时回退默认值而不是让应用起不来 */
  private readSettingJson<T>(key: string, fallback: T): T {
    const raw = this.getSettingRaw(key)
    if (!raw) return fallback
    try {
      const parsed = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object') return fallback
      return { ...(fallback as object), ...(parsed as object) } as T
    } catch (err) {
      console.warn(`[db] 设置 ${key} 解析失败，已回退默认值`, err)
      return fallback
    }
  }

  // ---------- Accounts ----------

  private mapAccount(row: RowObject): Account {
    const imapHost = String(row.imap_host)
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      provider: String(row.provider) as Account['provider'],
      imapHost,
      imapPort: Number(row.imap_port),
      imapSecure: Boolean(row.imap_secure),
      smtpHost: String(row.smtp_host),
      smtpPort: Number(row.smtp_port),
      smtpSecure: Boolean(row.smtp_secure),
      username: String(row.username),
      hasPassword: imapHost === 'imap.demo.local' || Boolean(row.password_enc),
      createdAt: String(row.created_at),
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
      syncStatus: String(row.sync_status) as Account['syncStatus'],
      lastError: row.last_error ? String(row.last_error) : null
    }
  }

  listAccounts(): Account[] {
    return this.queryAll('SELECT * FROM accounts ORDER BY created_at ASC').map((r) => this.mapAccount(r))
  }

  getAccount(id: string): Account | null {
    const row = this.queryOne('SELECT * FROM accounts WHERE id = ?', [id])
    return row ? this.mapAccount(row) : null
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
            username = ?, password_enc = ?, updated_at = ?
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
            now,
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
        username, password_enc, created_at, updated_at, sync_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle')`,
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
        now,
        now
      ]
    )
    return this.mapAccount(this.queryOne('SELECT * FROM accounts WHERE id = ?', [id])!)
  }

  /** 删除账号时清理其邮件正文、附件文件、草稿、同步状态与相关日志 */
  deleteAccount(id: string): void {
    const existing = this.getAccount(id)
    if (existing && existing.imapHost !== 'imap.demo.local') {
      this.recordDeletedAccountEmail(existing.email)
    }
    const rows = this.queryAll('SELECT id FROM emails WHERE account_id = ?', [id])
    for (const row of rows) {
      removeEmailAttachments(String(row.id))
    }
    const stagedDrafts = this.queryAll('SELECT attachments_json FROM drafts WHERE account_id = ?', [id])
    for (const row of stagedDrafts) {
      try {
        const list = JSON.parse(String(row.attachments_json || '[]')) as Array<{ path?: string }>
        for (const item of list) {
          if (item?.path && fs.existsSync(item.path)) fs.rmSync(item.path, { force: true })
        }
      } catch {
        // ignore
      }
    }
    this.runSql('DELETE FROM emails WHERE account_id = ?', [id])
    this.runSql('DELETE FROM drafts WHERE account_id = ?', [id])
    this.runSql("DELETE FROM settings WHERE key LIKE 'syncstate:%' AND key LIKE ?", ['%' + id])
    this.runSql("DELETE FROM settings WHERE key LIKE 'uidvalidity:%' AND key LIKE ?", ['%' + id])
    this.runSql('DELETE FROM action_logs WHERE target_id = ?', [id])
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
      this.runSql('UPDATE accounts SET sync_status = ?, last_error = ? WHERE id = ?', [status, lastError, id])
    }
  }

  // ---------- Sync state ----------

  private syncStateKey(accountId: string, folder: string): string {
    return 'syncstate:' + accountId + ':' + folder
  }

  getSyncState(accountId: string, folder: string): SyncFolderState {
    const fallback: SyncFolderState = { uidValidity: null, highestUid: 0, backfillTop: 0, lastSyncAt: null }
    return this.readSettingJson<SyncFolderState>(this.syncStateKey(accountId, folder), fallback)
  }

  setSyncState(accountId: string, folder: string, patch: Partial<SyncFolderState>): SyncFolderState {
    const next = { ...this.getSyncState(accountId, folder), ...patch }
    this.setSettingRaw(this.syncStateKey(accountId, folder), JSON.stringify(next))
    return next
  }

  /**
   * 同步前对齐 UIDVALIDITY：
   * - 变更时把旧 UID 标记为负数（等待按 Message-ID 回绑），而不是直接丢数据
   * - 返回是否需要全量回绑
   */
  prepareFolder(accountId: string, folder: string, uidValidity: string): FolderPrepareResult {
    const state = this.getSyncState(accountId, folder)
    const changed = Boolean(state.uidValidity && state.uidValidity !== uidValidity)
    if (changed) {
      this.runSql(
        'UPDATE emails SET uid = -rowid, flags_dirty = 0 WHERE account_id = ? AND folder = ? AND uid > 0',
        [accountId, folder]
      )
      this.setSyncState(accountId, folder, {
        uidValidity,
        highestUid: 0,
        backfillTop: 0
      })
    } else if (!state.uidValidity) {
      this.setSyncState(accountId, folder, { uidValidity })
    }
    const hasNegativeUids = Boolean(
      this.queryOne(
        'SELECT 1 FROM emails WHERE account_id = ? AND folder = ? AND uid < 0 LIMIT 1',
        [accountId, folder]
      )
    )
    const highestRow = this.queryOne(
      'SELECT MAX(uid) AS max_uid FROM emails WHERE account_id = ? AND folder = ? AND uid > 0',
      [accountId, folder]
    )
    return {
      uidValidityChanged: changed,
      highestUid: highestRow && highestRow.max_uid !== null ? Number(highestRow.max_uid) : 0,
      backfillTop: this.getSyncState(accountId, folder).backfillTop,
      hasNegativeUids
    }
  }

  rebindByMessageId(accountId: string, folder: string, messageId: string, uid: number): boolean {
    if (!messageId) return false
    const row = this.queryOne(
      `SELECT id FROM emails WHERE account_id = ? AND folder = ? AND message_id = ? AND uid < 0
       ORDER BY rowid LIMIT 1`,
      [accountId, folder, messageId]
    )
    if (!row) return false
    this.runSql('UPDATE emails SET uid = ? WHERE id = ?', [uid, String(row.id)])
    return true
  }

  /** UIDVALIDITY 变更后仍无法回绑的幽灵邮件，标记为删除（不展示） */
  purgeOrphanNegativeUids(accountId: string, folder: string): number {
    const rows = this.queryAll(
      'SELECT id FROM emails WHERE account_id = ? AND folder = ? AND uid < 0',
      [accountId, folder]
    )
    for (const row of rows) {
      this.runSql('UPDATE emails SET is_deleted = 1, folder = ? WHERE id = ?', ['Trash', String(row.id)])
    }
    return rows.length
  }

  getHighestUid(accountId: string, folder = 'INBOX'): number {
    const row = this.queryOne(
      'SELECT MAX(uid) AS max_uid FROM emails WHERE account_id = ? AND folder = ? AND uid > 0',
      [accountId, folder]
    )
    return row && row.max_uid !== null ? Number(row.max_uid) : 0
  }

  updateEmailAttachments(emailId: string, attachments: EmailAttachment[]): void {
    this.runSql('UPDATE emails SET attachments_json = ?, has_attachments = ? WHERE id = ?', [
      JSON.stringify(attachments),
      attachments.length > 0 ? 1 : 0,
      emailId
    ])
  }

  listLocalUids(accountId: string, folder: string): number[] {
    return this.queryAll(
      'SELECT uid FROM emails WHERE account_id = ? AND folder = ? AND uid > 0',
      [accountId, folder]
    ).map((row) => Number(row.uid))
  }

  getLowestUid(accountId: string, folder = 'INBOX'): number {
    const row = this.queryOne(
      'SELECT MIN(uid) AS min_uid FROM emails WHERE account_id = ? AND folder = ? AND uid > 0',
      [accountId, folder]
    )
    return row && row.min_uid !== null ? Number(row.min_uid) : 0
  }

  /** 服务器端的已读/星标变化；本地有未同步标记时不覆盖，避免冲掉用户操作 */
  updateFlagsFromServer(accountId: string, folder: string, uid: number, isRead: boolean, isStarred: boolean): void {
    this.runSql(
      `UPDATE emails SET is_read = ?, is_starred = ?
       WHERE account_id = ? AND folder = ? AND uid = ? AND flags_dirty = 0`,
      [isRead ? 1 : 0, isStarred ? 1 : 0, accountId, folder, uid]
    )
  }

  listPendingFlagEmails(accountId?: string, limit = 200): Array<{ id: string; accountId: string; folder: string; uid: number; isRead: boolean; isStarred: boolean; isDeleted: boolean }> {
    const rows = accountId
      ? this.queryAll(
          'SELECT id, account_id, folder, uid, is_read, is_starred, is_deleted FROM emails WHERE flags_dirty = 1 AND account_id = ? AND uid > 0 LIMIT ?',
          [accountId, limit]
        )
      : this.queryAll(
          'SELECT id, account_id, folder, uid, is_read, is_starred, is_deleted FROM emails WHERE flags_dirty = 1 AND uid > 0 LIMIT ?',
          [limit]
        )
    return rows.map((row) => ({
      id: String(row.id),
      accountId: String(row.account_id),
      folder: String(row.folder),
      uid: Number(row.uid),
      isRead: Boolean(row.is_read),
      isStarred: Boolean(row.is_starred),
      isDeleted: Boolean(row.is_deleted)
    }))
  }

  clearFlagsDirty(id: string): void {
    this.runSql('UPDATE emails SET flags_dirty = 0 WHERE id = ?', [id])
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
      isDeleted: Boolean(row.is_deleted),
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

  /** 列表不返回正文，避免每次刷新都序列化上百封 HTML */
  private toSummary(email: EmailMessage): EmailSummary {
    const { textBody: _textBody, htmlBody: _htmlBody, ...rest } = email
    return rest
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
    if (!existing) this.indexEmailContacts(email)
    return this.getEmailById(id)!
  }

  /**
   * 从服务器同步进来的邮件：保留本地已有的人工标记与 AI 结果，
   * 只在本地没有未同步标记时更新服务器 flag。
   */
  insertServerEmail(
    email: Omit<EmailMessage, 'id'> & {
      id?: string
      uidValidity?: string | null
      spamReason?: string | null
      isDeleted?: boolean
    }
  ): {
    email: EmailMessage
    created: boolean
  } {
    const existing = this.queryOne(
      'SELECT id FROM emails WHERE account_id = ? AND folder = ? AND uid = ? AND uid > 0',
      [email.accountId, email.folder, email.uid]
    )
    if (!existing) {
      const byMessage = email.messageId
        ? this.queryOne(
            'SELECT id FROM emails WHERE account_id = ? AND message_id = ? AND uid < 0 ORDER BY rowid LIMIT 1',
            [email.accountId, email.messageId]
          )
        : null
      if (byMessage) {
        const id = String(byMessage.id)
        this.runSql(
          `UPDATE emails SET uid = ?, folder = ?, uid_validity = ?, is_read = ?, is_starred = ?,
             is_deleted = 0 WHERE id = ?`,
          [email.uid, email.folder, email.uidValidity || null, email.isRead ? 1 : 0, email.isStarred ? 1 : 0, id]
        )
        this.updateEmailContent(id, email)
        return { email: this.getEmailById(id)!, created: true }
      }
    }

    // 同一文件夹里 Message-ID 相同即为同一封信（APPEND 与服务商自动保存可能各存一份）
    const sameMessage =
      !existing && email.messageId
        ? this.queryOne(
            "SELECT id FROM emails WHERE account_id = ? AND folder = ? AND message_id = ? AND message_id NOT LIKE '<uid-%' LIMIT 1",
            [email.accountId, email.folder, email.messageId]
          )
        : null
    if (sameMessage) {
      // 本地副本（负 UID）遇到服务器同名邮件时回绑真实 UID，之后 flag 同步才能对上
      this.runSql('UPDATE emails SET uid = ?, uid_validity = ? WHERE id = ?', [
        email.uid,
        email.uidValidity || null,
        String(sameMessage.id)
      ])
      return { email: this.getEmailById(String(sameMessage.id))!, created: false }
    }

    const id = existing ? String(existing.id) : crypto.randomUUID()
    if (existing) {
      this.runSql(
        `UPDATE emails SET uid_validity = ?, is_read = CASE WHEN flags_dirty = 1 THEN is_read ELSE ? END,
           is_starred = CASE WHEN flags_dirty = 1 THEN is_starred ELSE ? END WHERE id = ?`,
        [email.uidValidity || null, email.isRead ? 1 : 0, email.isStarred ? 1 : 0, id]
      )
      return { email: this.getEmailById(id)!, created: false }
    }

    this.runSql(
      `INSERT INTO emails (
        id, account_id, folder, uid, uid_validity, message_id, in_reply_to,
        from_name, from_address, to_addresses, cc_addresses,
        subject, snippet, text_body, html_body, date,
        is_read, is_starred, is_archived, is_deleted, has_attachments, attachments_json, spam_reason,
        ai_category, ai_priority, ai_summary, ai_action_items_json, ai_needs_reply, ai_processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '[]', 0, NULL)`,
      [
        id,
        email.accountId,
        email.folder,
        email.uid,
        email.uidValidity || null,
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
        email.isDeleted ? 1 : 0,
        email.hasAttachments ? 1 : 0,
        JSON.stringify(email.attachments || []),
        email.spamReason ?? null
      ]
    )
    this.indexEmailContacts(email)
    return { email: this.getEmailById(id)!, created: true }
  }

  private updateEmailContent(id: string, email: Omit<EmailMessage, 'id'>): void {
    this.runSql(
      `UPDATE emails SET
        in_reply_to = ?, from_name = ?, from_address = ?, to_addresses = ?, cc_addresses = ?,
        subject = ?, snippet = ?, text_body = ?, html_body = ?, date = ?,
        has_attachments = ?, attachments_json = ?
      WHERE id = ?`,
      [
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
        email.hasAttachments ? 1 : 0,
        JSON.stringify(email.attachments || []),
        id
      ]
    )
  }

  getEmailById(id: string): EmailMessage | null {
    const row = this.queryOne('SELECT * FROM emails WHERE id = ?', [id])
    return row ? this.mapEmail(row) : null
  }

  getEmailByMessageId(accountId: string, messageId: string): EmailMessage | null {
    if (!messageId) return null
    const row = this.queryOne('SELECT * FROM emails WHERE account_id = ? AND message_id = ? ORDER BY rowid LIMIT 1', [
      accountId,
      messageId
    ])
    return row ? this.mapEmail(row) : null
  }

  private buildListWhere(filter: EmailListFilter): { clause: string; params: SqlValue[] } {
    const where: string[] = []
    const params: SqlValue[] = []

    if (filter.accountId) {
      where.push('account_id = ?')
      params.push(filter.accountId)
    }

    const folder = filter.folder || 'inbox'
    switch (folder) {
      case 'spam':
        where.push("COALESCE(spam_reason, '') <> '' AND is_deleted = 0")
        break
      case 'inbox':
        where.push("COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0")
        break
      case 'starred':
        where.push("COALESCE(spam_reason, '') = '' AND is_starred = 1 AND is_deleted = 0")
        break
      case 'archive':
        where.push("COALESCE(spam_reason, '') = '' AND is_archived = 1 AND is_deleted = 0")
        break
      case 'sent':
        where.push("folder = 'Sent' AND is_deleted = 0")
        break
      case 'trash':
        where.push('is_deleted = 1')
        break
      case 'drafts':
        where.push('1 = 0')
        break
      case 'all':
      default:
        where.push('is_deleted = 0')
        break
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
      const pattern = toLikePattern(filter.search.trim())
      where.push(
        `(subject LIKE ? ESCAPE '\\' OR from_name LIKE ? ESCAPE '\\' OR from_address LIKE ? ESCAPE '\\'
          OR to_addresses LIKE ? ESCAPE '\\' OR cc_addresses LIKE ? ESCAPE '\\'
          OR snippet LIKE ? ESCAPE '\\' OR text_body LIKE ? ESCAPE '\\'
          OR ai_summary LIKE ? ESCAPE '\\' OR attachments_json LIKE ? ESCAPE '\\')`
      )
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern)
    }

    return { clause: where.length > 0 ? 'WHERE ' + where.join(' AND ') : '', params }
  }

  listEmails(filter: EmailListFilter = {}): EmailListResult {
    const { clause, params } = this.buildListWhere(filter)
    const limit = Math.min(Math.max(filter.limit || 50, 1), 200)
    const offset = Math.max(filter.offset || 0, 0)
    const totalRow = this.queryOne(`SELECT COUNT(*) AS cnt FROM emails ${clause}`, params)
    const total = totalRow ? Number(totalRow.cnt || 0) : 0
    const rows = this.queryAll(
      `SELECT * FROM emails ${clause} ORDER BY date DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )
    const emails = rows.map((row) => this.toSummary(this.mapEmail(row)))
    return { emails, total, hasMore: offset + emails.length < total }
  }

  listUntriagedEmails(accountId?: string, limit = 15): EmailMessage[] {
    const base = `SELECT * FROM emails
       WHERE folder = 'INBOX' AND is_deleted = 0 AND ai_processed_at IS NULL
       ${accountId ? 'AND account_id = ?' : ''}
       ORDER BY ai_processed_at IS NULL DESC, date ASC LIMIT ?`
    const rows = accountId
      ? this.queryAll(base, [accountId, limit])
      : this.queryAll(base, [limit])
    return rows.map((r) => this.mapEmail(r))
  }

  updateEmailFlags(
    id: string,
    patch: Partial<{
      isRead: boolean
      isStarred: boolean
      isArchived: boolean
      isDeleted: boolean
      spamReason: string | null
      aiCategory: AiCategory | null
    }>,
    actor: ActionLog['actor'] = 'user',
    options: { markDirty?: boolean } = {}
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
    if (patch.isDeleted !== undefined) {
      sets.push('is_deleted = ?')
      params.push(patch.isDeleted ? 1 : 0)
    }
    if (patch.spamReason !== undefined) {
      sets.push('spam_reason = ?')
      params.push(patch.spamReason)
    }
    if (patch.aiCategory !== undefined) {
      sets.push('ai_category = ?')
      params.push(patch.aiCategory)
    }
    if (sets.length === 0) return this.getEmailById(id)

    const shouldMarkDirty = options.markDirty ?? (patch.isRead !== undefined || patch.isStarred !== undefined)
    if (shouldMarkDirty) sets.push('flags_dirty = 1')
    if (patch.isArchived !== undefined || patch.aiCategory !== undefined || patch.spamReason !== undefined) {
      sets.push('triage_updated_at = ?')
      params.push(new Date().toISOString())
    }

    this.runSql(`UPDATE emails SET ${sets.join(', ')} WHERE id = ?`, [...params, id])
    this.logAction(actor, 'update_email', id, JSON.stringify(patch))
    return this.getEmailById(id)
  }

  /** 移到回收站（软删除），本地与后续 IMAP 删除同步都以 is_deleted 为准 */
  trashEmail(id: string, actor: ActionLog['actor'] = 'user'): EmailMessage | null {
    this.runSql("UPDATE emails SET is_deleted = 1, is_archived = 0, folder = CASE WHEN folder = 'Drafts' THEN folder ELSE 'Trash' END WHERE id = ?", [id])
    this.logAction(actor, 'trash_email', id, '')
    return this.getEmailById(id)
  }

  restoreEmail(id: string, actor: ActionLog['actor'] = 'user'): EmailMessage | null {
    this.runSql("UPDATE emails SET is_deleted = 0, folder = CASE WHEN folder = 'Trash' THEN 'INBOX' ELSE folder END WHERE id = ?", [id])
    this.logAction(actor, 'restore_email', id, '')
    return this.getEmailById(id)
  }

  deleteEmailPermanently(id: string): void {
    removeEmailAttachments(id)
    this.runSql('DELETE FROM email_translations WHERE email_id = ?', [id])
    this.runSql('DELETE FROM emails WHERE id = ?', [id])
    this.logAction('user', 'delete_email', id, '')
  }

  markSpam(id: string, reason: string): EmailMessage | null {
    const now = new Date().toISOString()
    this.runSql("UPDATE emails SET spam_reason = ?, is_archived = 0, triage_updated_at = ? WHERE id = ?", [
      reason || '手动标记为垃圾邮件',
      now,
      id
    ])
    this.logAction('user', 'mark_spam', id, reason)
    return this.getEmailById(id)
  }

  restoreSpam(id: string): void {
    const now = new Date().toISOString()
    this.runSql(
      "UPDATE emails SET spam_reason = '', is_archived = 0, triage_updated_at = ? WHERE id = ? AND COALESCE(spam_reason, '') <> ''",
      [now, id]
    )
    this.logAction('user', 'restore_spam', id, '')
  }

  /**
   * 保存 AI 分析结果。
   * preserveSpam=true 时不会因为模型这次没给理由就取消垃圾标记（只有用户显式恢复才清空）。
   */
  saveEmailTriage(id: string, triage: AiTriageResult, options: { preserveSpam?: boolean } = {}): EmailMessage | null {
    const now = new Date().toISOString()
    if (options.preserveSpam) {
      this.runSql(
        `UPDATE emails SET
          ai_category = ?, ai_priority = ?, ai_summary = ?, ai_action_items_json = ?,
          ai_needs_reply = ?, ai_processed_at = ?, triage_updated_at = ?
        WHERE id = ?`,
        [
          triage.category,
          triage.priority,
          triage.summary,
          JSON.stringify(triage.actionItems || []),
          triage.needsReply ? 1 : 0,
          now,
          now,
          id
        ]
      )
    } else {
      this.runSql(
        `UPDATE emails SET
          ai_category = ?, ai_priority = ?, ai_summary = ?, ai_action_items_json = ?,
          ai_needs_reply = ?,
          spam_reason = CASE WHEN folder = 'INBOX' AND COALESCE(spam_reason, '') = '' THEN ? ELSE spam_reason END,
          ai_processed_at = ?, triage_updated_at = ?
        WHERE id = ?`,
        [
          triage.category,
          triage.priority,
          triage.summary,
          JSON.stringify(triage.actionItems || []),
          triage.needsReply ? 1 : 0,
          triage.spamReason,
          now,
          now,
          id
        ]
      )
    }
    return this.getEmailById(id)
  }

  getFolderCounts(accountId?: string): FolderCounts {
    const accFilter = accountId ? 'AND account_id = ?' : ''
    const params: SqlValue[] = accountId ? [accountId] : []

    const countQuery = (sql: string, p: SqlValue[] = params): number => {
      const row = this.queryOne(sql, p)
      return row ? Number(row.cnt || 0) : 0
    }

    const spam = countQuery(`SELECT COUNT(*) AS cnt FROM emails WHERE COALESCE(spam_reason, '') <> '' AND is_deleted = 0 ${accFilter}`)
    const inbox = countQuery(
      `SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0 ${accFilter}`
    )
    const unread = countQuery(
      `SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0 AND is_read = 0 ${accFilter}`
    )
    const starred = countQuery(
      `SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND is_starred = 1 AND is_deleted = 0 ${accFilter}`
    )
    const needsReply = countQuery(
      `SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0 AND ai_needs_reply = 1 ${accFilter}`
    )
    const archive = countQuery(
      `SELECT COUNT(*) as cnt FROM emails WHERE COALESCE(spam_reason, '') = '' AND is_archived = 1 AND is_deleted = 0 ${accFilter}`
    )
    const trash = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE is_deleted = 1 ${accFilter}`)
    const sent = countQuery(`SELECT COUNT(*) as cnt FROM emails WHERE folder = 'Sent' AND is_deleted = 0 ${accFilter}`)
    const drafts = countQuery(
      accountId ? 'SELECT COUNT(*) as cnt FROM drafts WHERE account_id = ?' : 'SELECT COUNT(*) as cnt FROM drafts',
      params
    )

    const catRows = this.queryAll(
      `SELECT ai_category, COUNT(*) as cnt FROM emails
       WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0 AND ai_category IS NOT NULL ${accFilter}
       GROUP BY ai_category`,
      params
    )
    const categories: Record<string, number> = {}
    for (const r of catRows) {
      if (r.ai_category) {
        categories[String(r.ai_category)] = Number(r.cnt || 0)
      }
    }

    return { spam, inbox, unread, starred, needsReply, archive, drafts, trash, sent, categories }
  }

  // ---------- Drafts ----------

  private mapDraft(row: RowObject): Draft {
    let attachments: EmailAttachment[] = []
    try {
      attachments = JSON.parse(String(row.attachments_json || '[]'))
    } catch {
      attachments = []
    }
    return {
      id: String(row.id),
      accountId: String(row.account_id),
      toAddresses: String(row.to_addresses || ''),
      ccAddresses: String(row.cc_addresses || ''),
      bccAddresses: String(row.bcc_addresses || ''),
      subject: String(row.subject || ''),
      body: String(row.body || ''),
      bodyHtml: String(row.body_html || ''),
      inReplyToEmailId: row.in_reply_to_email_id ? String(row.in_reply_to_email_id) : null,
      createdBy: String(row.created_by) as Draft['createdBy'],
      attachments,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at)
    }
  }

  listDrafts(accountId?: string): Draft[] {
    if (accountId) {
      return this.queryAll('SELECT * FROM drafts WHERE account_id = ? ORDER BY updated_at DESC', [accountId]).map((r) =>
        this.mapDraft(r)
      )
    }
    return this.queryAll('SELECT * FROM drafts ORDER BY updated_at DESC').map((r) => this.mapDraft(r))
  }

  getDraft(id: string): Draft | null {
    const row = this.queryOne('SELECT * FROM drafts WHERE id = ?', [id])
    return row ? this.mapDraft(row) : null
  }

  saveDraft(input: {
    id?: string
    accountId: string
    toAddresses: string
    ccAddresses?: string
    bccAddresses?: string
    subject: string
    body: string
    bodyHtml?: string
    inReplyToEmailId?: string | null
    createdBy?: Draft['createdBy']
    attachments?: EmailAttachment[]
  }): Draft {
    const now = new Date().toISOString()
    const id = input.id || crypto.randomUUID()
    const existing = this.queryOne('SELECT id FROM drafts WHERE id = ?', [id])
    const attachmentsJson = JSON.stringify(input.attachments || [])
    if (existing) {
      this.runSql(
        `UPDATE drafts SET account_id = ?, to_addresses = ?, cc_addresses = ?, bcc_addresses = ?,
          subject = ?, body = ?, body_html = ?, in_reply_to_email_id = COALESCE(?, in_reply_to_email_id),
          attachments_json = ?, updated_at = ? WHERE id = ?`,
        [
          input.accountId,
          input.toAddresses,
          input.ccAddresses || '',
          input.bccAddresses || '',
          input.subject,
          input.body,
          input.bodyHtml || '',
          input.inReplyToEmailId || null,
          attachmentsJson,
          now,
          id
        ]
      )
    } else {
      this.runSql(
        `INSERT INTO drafts (id, account_id, to_addresses, cc_addresses, bcc_addresses, subject, body,
           body_html, in_reply_to_email_id, created_by, attachments_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.accountId,
          input.toAddresses,
          input.ccAddresses || '',
          input.bccAddresses || '',
          input.subject,
          input.body,
          input.bodyHtml || '',
          input.inReplyToEmailId || null,
          input.createdBy || 'user',
          attachmentsJson,
          now,
          now
        ]
      )
    }
    try {
      // 草稿里输入过的地址也记进通讯录（只建档、不增加收发次数），下次写信可以联想
      const typed = [input.toAddresses, input.ccAddresses, input.bccAddresses].filter(Boolean).join(', ')
      if (typed.trim()) this.rememberContactsFromText(typed, 'draft')
    } catch (err) {
      console.warn('[db] 草稿地址收录失败', err instanceof Error ? err.message : err)
    }
    return this.getDraft(id)!
  }

  setDraftServerUid(id: string, folder: string, uid: number | null): void {
    this.runSql('UPDATE drafts SET imap_folder = ?, imap_uid = ? WHERE id = ?', [folder, uid, id])
  }

  getDraftServerRef(id: string): { folder: string | null; uid: number | null } {
    const row = this.queryOne('SELECT imap_folder, imap_uid FROM drafts WHERE id = ?', [id])
    if (!row) return { folder: null, uid: null }
    return {
      folder: row.imap_folder ? String(row.imap_folder) : null,
      uid: row.imap_uid !== null && row.imap_uid !== undefined ? Number(row.imap_uid) : null
    }
  }

  deleteDraft(id: string): void {
    const draft = this.getDraft(id)
    if (draft) {
      for (const item of draft.attachments || []) {
        const staged = (item as EmailAttachment & { path?: string }).path
        if (staged && fs.existsSync(staged)) {
          try {
            fs.rmSync(staged, { force: true })
          } catch {
            // ignore
          }
        }
      }
    }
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
      createdAt: String(row.created_at),
      updatedAt: row.updated_at ? String(row.updated_at) : String(row.created_at)
    }
  }

  listRules(): AiRule[] {
    return this.queryAll('SELECT * FROM ai_rules WHERE deleted_at IS NULL ORDER BY created_at DESC').map((r) =>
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
    const now = new Date().toISOString()
    const id = input.id || crypto.randomUUID()
    const existing = this.queryOne('SELECT id FROM ai_rules WHERE id = ?', [id])
    if (existing) {
      this.runSql(
        'UPDATE ai_rules SET name = ?, instruction = ?, action = ?, target_category = ?, enabled = ?, updated_at = ?, deleted_at = NULL WHERE id = ?',
        [input.name, input.instruction, input.action, input.targetCategory || null, input.enabled === false ? 0 : 1, now, id]
      )
    } else {
      this.runSql(
        'INSERT INTO ai_rules (id, name, instruction, action, target_category, enabled, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)',
        [id, input.name, input.instruction, input.action, input.targetCategory || null, input.enabled === false ? 0 : 1, now, now]
      )
    }
    return this.mapRule(this.queryOne('SELECT * FROM ai_rules WHERE id = ?', [id])!)
  }

  deleteRule(id: string): void {
    const now = new Date().toISOString()
    this.runSql('UPDATE ai_rules SET deleted_at = ?, updated_at = ? WHERE id = ?', [now, now, id])
  }

  // ---------- Configs ----------

  private defaultAiConfig(): AiConfig {
    return {
      provider: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      fastModel: 'deepseek-chat',
      autoTriageOnSync: true,
      maxEmailsPerSync: 15
    }
  }

  getAiConfig(includeSecret = false): AiConfig {
    const parsed = this.readSettingJson<AiConfig>('ai_config', this.defaultAiConfig())
    return {
      ...parsed,
      apiKey: includeSecret ? decryptSecret(parsed.apiKey || '') : '',
      hasApiKey: Boolean(parsed.apiKey)
    }
  }

  saveAiConfig(input: Partial<AiConfig>): AiConfig {
    const current = this.getAiConfig(true)
    const provider = input.provider ?? current.provider
    const baseUrl = input.baseUrl?.trim() ?? current.baseUrl
    const endpointChanged = provider !== current.provider || baseUrl !== current.baseUrl
    const nextApiKey =
      input.apiKey === '__CLEAR__'
        ? ''
        : input.apiKey !== undefined && input.apiKey !== ''
          ? input.apiKey
          : endpointChanged ? '' : current.apiKey

    const next: AiConfig = {
      provider,
      baseUrl,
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
    const fallback: ReportState = {
      enabled: true,
      time: '18:00',
      nextDue: this.nextReportTime('18:00', now),
      last: null
    }
    const state = this.readSettingJson<ReportState>('daily_report', fallback)
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(state.time || '')) state.time = '18:00'
    if (!state.nextDue) state.nextDue = this.nextReportTime(state.time, now)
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
    const row = this.queryOne(
      `SELECT COUNT(*) AS received,
        COUNT(CASE WHEN ai_category = 'important' OR ai_priority = 'high' THEN 1 END) AS important
      FROM emails WHERE COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_deleted = 0 AND date > ? AND date <= ?`,
      [from, through]
    )!
    const pendingFilter =
      "COALESCE(spam_reason, '') = '' AND folder = 'INBOX' AND is_archived = 0 AND is_deleted = 0 AND ai_needs_reply = 1"
    const pending = Number(this.queryOne('SELECT COUNT(*) AS n FROM emails WHERE ' + pendingFilter)!.n)
    const subjects = this.queryAll(
      'SELECT subject FROM emails WHERE ' + pendingFilter + ' ORDER BY date DESC, id LIMIT 5'
    ).map((r) => String(r.subject))
    return {
      from,
      through,
      received: Number(row.received),
      important: Number(row.important),
      pending,
      subjects
    }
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
    const fallback: McpConfig = {
      enabled: true,
      port: 3847,
      token: crypto.randomBytes(24).toString('hex'),
      allowSendEmail: false,
      readOnly: true
    }
    const saved = this.readSettingJson<Partial<McpConfig>>('mcp_config', fallback)
    // 未设置只读模式的旧安装继续使用原来的工具权限。
    const config = { ...fallback, ...saved, readOnly: saved.readOnly ?? false }
    if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) {
      config.port = fallback.port
    }
    if (!config.token) {
      config.token = fallback.token
    } else if (config.token.startsWith('enc:v1:') || config.token.startsWith('plain:v1:')) {
      if (this.mcpTokenCache) {
        config.token = this.mcpTokenCache
      } else {
        try {
          config.token = decryptSecret(config.token)
          this.mcpTokenCache = config.token
        } catch (err) {
          // 解密失败（钥匙串被拒绝/不可用）时保持原值，避免悄悄换掉已配置给 Agent 的 Token
          console.warn('[db] MCP Token 解密失败，将继续使用已存储的值', err instanceof Error ? err.message : err)
        }
      }
    }
    return config
  }

  saveMcpConfig(input: Partial<McpConfig>): McpConfig {
    const current = this.getMcpConfig()
    const next: McpConfig = {
      enabled: input.enabled ?? current.enabled,
      port: input.port ?? current.port,
      token: input.token ?? current.token,
      readOnly: input.readOnly ?? current.readOnly,
      allowSendEmail: input.allowSendEmail ?? current.allowSendEmail
    }
    if (!Number.isInteger(next.port) || next.port < 1024 || next.port > 65535) {
      throw new Error('监听端口必须是 1024–65535 之间的整数')
    }
    let storedToken = next.token
    try {
      if (safeStorage.isEncryptionAvailable() && next.token && !next.token.startsWith('enc:v1:')) {
        storedToken = encryptSecret(next.token)
      }
    } catch {
      storedToken = next.token
    }
    this.setSettingRaw('mcp_config', JSON.stringify({ ...next, token: storedToken }))
    this.mcpTokenCache = next.token
    return next
  }

  // ---------- Action Logs ----------

  logAction(actor: ActionLog['actor'], action: string, targetId: string, detail: string): void {
    this.runSql(
      'INSERT INTO action_logs (id, actor, action, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), actor, action, targetId, detail, new Date().toISOString()]
    )
    this.trimActionLogs()
  }

  private trimActionLogs(): void {
    const row = this.queryOne('SELECT COUNT(*) AS n FROM action_logs')
    const count = row ? Number(row.n || 0) : 0
    if (count <= 5000) return
    this.runSql(
      'DELETE FROM action_logs WHERE id IN (SELECT id FROM action_logs ORDER BY created_at ASC LIMIT ?)',
      [count - 5000]
    )
  }

  listActionLogs(limit = 100): ActionLog[] {
    return this.queryAll('SELECT * FROM action_logs ORDER BY created_at DESC LIMIT ?', [limit]).map((row) => ({
      id: String(row.id),
      actor: String(row.actor) as ActionLog['actor'],
      action: String(row.action),
      targetId: String(row.target_id),
      detail: String(row.detail),
      createdAt: String(row.created_at)
    }))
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
    const samples: Array<Omit<EmailMessage, 'id' | 'isDeleted'>> = [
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
        hasAttachments: false,
        attachments: [],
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
        hasAttachments: false,
        attachments: [],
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

    for (const sample of samples) {
      this.upsertEmail({ ...sample, isDeleted: false })
    }

    return { account, count: samples.length }
  }

  // ---------- App Preferences & iCloud Sync Helpers ----------

  getAppPreferences(): AppPreferences {
    const fallback: AppPreferences = {
      newMailNotify: 'all',
      dockBadgeEnabled: true,
      autoSyncEnabled: true,
      syncIntervalMinutes: 5
    }
    const parsed = this.readSettingJson<AppPreferences>('app_preferences', fallback)
    const notify = parsed.newMailNotify === 'important' || parsed.newMailNotify === 'off' ? parsed.newMailNotify : 'all'
    const interval = Number(parsed.syncIntervalMinutes)
    return {
      newMailNotify: notify,
      dockBadgeEnabled: typeof parsed.dockBadgeEnabled === 'boolean' ? parsed.dockBadgeEnabled : true,
      autoSyncEnabled: typeof parsed.autoSyncEnabled === 'boolean' ? parsed.autoSyncEnabled : true,
      syncIntervalMinutes: Number.isFinite(interval) ? Math.min(60, Math.max(1, Math.round(interval))) : 5,
      updatedAt: parsed.updatedAt
    }
  }

  saveAppPreferences(patch: Partial<AppPreferences>, options: { preserveUpdatedAt?: string } = {}): AppPreferences {
    const current = this.getAppPreferences()
    const mergedInterval = Number(patch.syncIntervalMinutes ?? current.syncIntervalMinutes)
    const next: AppPreferences = {
      newMailNotify:
        patch.newMailNotify === 'all' || patch.newMailNotify === 'important' || patch.newMailNotify === 'off'
          ? patch.newMailNotify
          : current.newMailNotify,
      dockBadgeEnabled:
        typeof patch.dockBadgeEnabled === 'boolean' ? patch.dockBadgeEnabled : current.dockBadgeEnabled,
      autoSyncEnabled: typeof patch.autoSyncEnabled === 'boolean' ? patch.autoSyncEnabled : current.autoSyncEnabled,
      syncIntervalMinutes: Number.isFinite(mergedInterval)
        ? Math.min(60, Math.max(1, Math.round(mergedInterval)))
        : current.syncIntervalMinutes,
      updatedAt: options.preserveUpdatedAt || new Date().toISOString()
    }
    this.setSettingRaw('app_preferences', JSON.stringify(next))
    return next
  }

  getICloudSyncConfig(): ICloudSyncConfig {
    const fallback: ICloudSyncConfig = {
      enabled: false,
      syncPreferences: true,
      syncRules: true,
      syncAccountsMeta: true,
      syncTriage: true
    }
    const parsed = this.readSettingJson<ICloudSyncConfig>('icloud_sync_config', fallback)
    return {
      enabled: Boolean(parsed.enabled),
      syncPreferences: parsed.syncPreferences !== false,
      syncRules: parsed.syncRules !== false,
      syncAccountsMeta: parsed.syncAccountsMeta !== false,
      syncTriage: parsed.syncTriage !== false
    }
  }

  saveICloudSyncConfig(patch: Partial<ICloudSyncConfig>): ICloudSyncConfig {
    const current = this.getICloudSyncConfig()
    const next: ICloudSyncConfig = {
      enabled: patch.enabled ?? current.enabled,
      syncPreferences: patch.syncPreferences ?? current.syncPreferences,
      syncRules: patch.syncRules ?? current.syncRules,
      syncAccountsMeta: patch.syncAccountsMeta ?? current.syncAccountsMeta,
      syncTriage: patch.syncTriage ?? current.syncTriage
    }
    this.setSettingRaw('icloud_sync_config', JSON.stringify(next))
    return next
  }

  /** iCloud 同步合并 AI 非敏感配置，保留本机加密的 API Key */
  saveAiConfigFromSync(
    patch: Partial<Pick<AiConfig, 'provider' | 'baseUrl' | 'model' | 'fastModel' | 'autoTriageOnSync' | 'maxEmailsPerSync'>>
  ): void {
    const raw = this.readSettingJson<AiConfig>('ai_config', this.defaultAiConfig())
    const next: AiConfig = {
      ...raw,
      provider: patch.provider ?? raw.provider,
      baseUrl: patch.baseUrl ?? raw.baseUrl,
      model: patch.model ?? raw.model,
      fastModel: patch.fastModel ?? raw.fastModel,
      autoTriageOnSync: patch.autoTriageOnSync ?? raw.autoTriageOnSync,
      maxEmailsPerSync: patch.maxEmailsPerSync ?? raw.maxEmailsPerSync
    }
    this.setSettingRaw('ai_config', JSON.stringify(next))
  }

  getPreferencesMetaUpdatedAt(): string {
    return this.getSettingRaw('prefs_sync_updated_at') || ''
  }

  setPreferencesMetaUpdatedAt(iso: string): void {
    this.setSettingRaw('prefs_sync_updated_at', iso)
  }

  private recordDeletedAccountEmail(email: string): void {
    const key = email.trim().toLowerCase()
    if (!key) return
    const list = this.listDeletedAccountEmails().filter((item) => item.email !== key)
    list.unshift({ email: key, deletedAt: new Date().toISOString() })
    this.setSettingRaw('deleted_accounts', JSON.stringify(list.slice(0, 100)))
  }

  listDeletedAccountEmails(): Array<{ email: string; deletedAt: string }> {
    const raw = this.getSettingRaw('deleted_accounts')
    if (!raw) return []
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed)
        ? parsed.filter((item) => item && typeof item.email === 'string' && typeof item.deletedAt === 'string')
        : []
    } catch {
      return []
    }
  }

  listAccountMetasForSync(): SyncedAccountMeta[] {
    const active = this.queryAll("SELECT * FROM accounts WHERE imap_host <> 'imap.demo.local' ORDER BY created_at ASC").map(
      (row) => ({
        email: String(row.email).trim().toLowerCase(),
        name: String(row.name),
        provider: String(row.provider) as Account['provider'],
        imapHost: String(row.imap_host),
        imapPort: Number(row.imap_port),
        imapSecure: Boolean(row.imap_secure),
        smtpHost: String(row.smtp_host),
        smtpPort: Number(row.smtp_port),
        smtpSecure: Boolean(row.smtp_secure),
        username: String(row.username),
        updatedAt: row.updated_at ? String(row.updated_at) : String(row.created_at),
        deletedAt: null
      })
    )
    const activeEmails = new Set(active.map((item) => item.email))
    const deleted: SyncedAccountMeta[] = this.listDeletedAccountEmails()
      .filter((item) => !activeEmails.has(item.email))
      .map((item) => ({
        email: item.email,
        name: item.email,
        provider: 'custom',
        imapHost: '',
        imapPort: 993,
        imapSecure: true,
        smtpHost: '',
        smtpPort: 465,
        smtpSecure: true,
        username: item.email,
        updatedAt: item.deletedAt,
        deletedAt: item.deletedAt
      }))
    return [...active, ...deleted]
  }

  /** 按远端元数据合并本地账号（绝不修改或清空本地已保存密码） */
  upsertAccountMetaFromSync(meta: SyncedAccountMeta): boolean {
    const targetEmail = meta.email.trim().toLowerCase()
    if (!targetEmail || meta.imapHost === 'imap.demo.local') return false
    const existing = this.queryOne('SELECT * FROM accounts WHERE LOWER(email) = ?', [targetEmail])
    if (meta.deletedAt) {
      if (!existing) return false
      const localUpdated = String(existing.updated_at || existing.created_at || '')
      if (meta.updatedAt > localUpdated) {
        this.deleteAccount(String(existing.id))
        return true
      }
      return false
    }
    if (!existing) {
      if (!meta.imapHost || !meta.smtpHost) return false
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      this.runSql(
        `INSERT INTO accounts (
          id, name, email, provider,
          imap_host, imap_port, imap_secure,
          smtp_host, smtp_port, smtp_secure,
          username, password_enc, created_at, updated_at, sync_status, last_error
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'idle', ?)`,
        [
          id,
          meta.name || meta.email,
          targetEmail,
          meta.provider,
          meta.imapHost,
          meta.imapPort,
          meta.imapSecure ? 1 : 0,
          meta.smtpHost,
          meta.smtpPort,
          meta.smtpSecure ? 1 : 0,
          meta.username || targetEmail,
          now,
          meta.updatedAt || now,
          '来自 iCloud 同步，请编辑并补充授权码'
        ]
      )
      return true
    }
    const localUpdated = String(existing.updated_at || existing.created_at || '')
    if (meta.updatedAt <= localUpdated) return false
    this.runSql(
      `UPDATE accounts SET
        name = ?, provider = ?, imap_host = ?, imap_port = ?, imap_secure = ?,
        smtp_host = ?, smtp_port = ?, smtp_secure = ?, username = ?, updated_at = ?
      WHERE id = ?`,
      [
        meta.name || String(existing.name),
        meta.provider,
        meta.imapHost,
        meta.imapPort,
        meta.imapSecure ? 1 : 0,
        meta.smtpHost,
        meta.smtpPort,
        meta.smtpSecure ? 1 : 0,
        meta.username || String(existing.username),
        meta.updatedAt,
        String(existing.id)
      ]
    )
    return true
  }

  listAllRulesForSync(): SyncedRuleRecord[] {
    return this.queryAll('SELECT * FROM ai_rules ORDER BY created_at DESC').map((row) => ({
      ...this.mapRule(row),
      updatedAt: row.updated_at ? String(row.updated_at) : String(row.created_at),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null
    }))
  }

  upsertRuleFromSync(remote: SyncedRuleRecord): boolean {
    const existing = this.queryOne('SELECT * FROM ai_rules WHERE id = ?', [remote.id])
    if (!existing) {
      this.runSql(
        `INSERT INTO ai_rules (id, name, instruction, action, target_category, enabled, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          remote.id,
          remote.name,
          remote.instruction,
          remote.action,
          remote.targetCategory || null,
          remote.enabled ? 1 : 0,
          remote.createdAt || remote.updatedAt,
          remote.updatedAt,
          remote.deletedAt || null
        ]
      )
      return true
    }
    const localUpdated = String(existing.updated_at || existing.created_at || '')
    if (remote.updatedAt <= localUpdated) return false
    this.runSql(
      'UPDATE ai_rules SET name = ?, instruction = ?, action = ?, target_category = ?, enabled = ?, updated_at = ?, deleted_at = ? WHERE id = ?',
      [
        remote.name,
        remote.instruction,
        remote.action,
        remote.targetCategory || null,
        remote.enabled ? 1 : 0,
        remote.updatedAt,
        remote.deletedAt || null,
        remote.id
      ]
    )
    return true
  }

  listTriageRecordsForSync(sinceIso: string): SyncedTriageRecord[] {
    const rows = this.queryAll(
      `SELECT message_id, date, ai_category, ai_priority, ai_summary, ai_action_items_json,
              ai_needs_reply, is_archived, spam_reason, ai_processed_at, triage_updated_at
       FROM emails
       WHERE message_id <> ''
         AND date >= ?
         AND (ai_processed_at IS NOT NULL OR is_archived = 1 OR spam_reason IS NOT NULL)
       ORDER BY date DESC
       LIMIT 3000`,
      [sinceIso]
    )
    const map = new Map<string, SyncedTriageRecord>()
    for (const row of rows) {
      const messageId = String(row.message_id)
      const updatedAt = String(row.triage_updated_at || row.ai_processed_at || '')
      if (!updatedAt) continue
      const prev = map.get(messageId)
      if (prev && prev.updatedAt >= updatedAt) continue
      let items: string[] = []
      try {
        items = JSON.parse(String(row.ai_action_items_json || '[]'))
      } catch {
        items = []
      }
      map.set(messageId, {
        messageId,
        date: String(row.date),
        aiCategory: row.ai_category ? (String(row.ai_category) as AiCategory) : null,
        aiPriority: row.ai_priority ? (String(row.ai_priority) as AiPriority) : null,
        aiSummary: row.ai_summary ? String(row.ai_summary) : null,
        aiActionItems: Array.isArray(items) ? items.map(String) : [],
        aiNeedsReply: Boolean(row.ai_needs_reply),
        isArchived: Boolean(row.is_archived),
        spamReason: row.spam_reason !== null && row.spam_reason !== undefined ? String(row.spam_reason) : null,
        updatedAt
      })
    }
    return [...map.values()]
  }

  applyTriageFromSync(remote: SyncedTriageRecord): boolean {
    if (!remote.messageId || !remote.updatedAt) return false
    const rows = this.queryAll(
      'SELECT id, ai_processed_at, triage_updated_at FROM emails WHERE message_id = ?',
      [remote.messageId]
    )
    let changed = false
    for (const row of rows) {
      const localUpdated = String(row.triage_updated_at || row.ai_processed_at || '')
      if (localUpdated >= remote.updatedAt) continue
      this.runSql(
        `UPDATE emails SET
          ai_category = ?, ai_priority = ?, ai_summary = ?, ai_action_items_json = ?,
          ai_needs_reply = ?, is_archived = ?, spam_reason = ?,
          ai_processed_at = COALESCE(ai_processed_at, ?), triage_updated_at = ?
        WHERE id = ?`,
        [
          remote.aiCategory,
          remote.aiPriority,
          remote.aiSummary,
          JSON.stringify(remote.aiActionItems || []),
          remote.aiNeedsReply ? 1 : 0,
          remote.isArchived ? 1 : 0,
          remote.spamReason,
          remote.updatedAt,
          remote.updatedAt,
          String(row.id)
        ]
      )
      changed = true
    }
    return changed
  }

  getEmailTranslation(emailId: string, targetLang: TranslateTargetLang): EmailTranslationResult | null {
    const row = this.queryOne(
      'SELECT * FROM email_translations WHERE email_id = ? AND target_lang = ?',
      [emailId, targetLang]
    )
    if (!row) return null
    return {
      emailId: String(row.email_id),
      targetLang: String(row.target_lang) as TranslateTargetLang,
      detectedSourceLang: row.detected_source_lang ? String(row.detected_source_lang) : undefined,
      translatedSubject: String(row.translated_subject || ''),
      translatedBody: String(row.translated_body || ''),
      truncated: Boolean(row.truncated),
      translatedAt: String(row.translated_at || ''),
      html: parseHtmlTranslationCache(row.html_translation_json)
    }
  }

  saveEmailTranslation(result: EmailTranslationResult): EmailTranslationResult {
    this.runSql(
      `INSERT OR REPLACE INTO email_translations (
        email_id, target_lang, detected_source_lang,
        translated_subject, translated_body, truncated, translated_at, html_translation_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        result.emailId,
        result.targetLang,
        result.detectedSourceLang || '',
        result.translatedSubject,
        result.translatedBody,
        result.truncated ? 1 : 0,
        result.translatedAt,
        serializeHtmlTranslationCache(result.html)
      ]
    )
    this.scheduleSave()
    return result
  }

  // ---------- Contacts（本地通讯录：自动收录发件人与收件人，供写信时联想） ----------

  private mapContactSuggestion(row: RowObject): ContactSuggestion {
    return {
      email: String(row.email || ''),
      name: String(row.name || ''),
      sentCount: Number(row.sent_count || 0),
      receivedCount: Number(row.received_count || 0),
      lastUsedAt: String(row.last_used_at || '')
    }
  }

  private mapContactRecord(row: RowObject): ContactRecord {
    return {
      ...this.mapContactSuggestion(row),
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || '')
    }
  }

  /** 自己的邮箱地址不进入通讯录，避免写信时总联想自己 */
  private ownAddressSet(): Set<string> {
    const rows = this.queryAll('SELECT email FROM accounts')
    return new Set(rows.map((row) => normalizeEmail(String(row.email || ''))).filter(Boolean))
  }

  private upsertContact(email: string, name: string, sent: number, received: number, usedAt: string): void {
    const now = new Date().toISOString()
    this.runSql(
      `INSERT INTO contacts (email, name, sent_count, received_count, last_used_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET
         name = CASE WHEN excluded.name <> '' THEN excluded.name ELSE contacts.name END,
         sent_count = contacts.sent_count + excluded.sent_count,
         received_count = contacts.received_count + excluded.received_count,
         last_used_at = CASE WHEN excluded.last_used_at > contacts.last_used_at THEN excluded.last_used_at ELSE contacts.last_used_at END,
         updated_at = excluded.updated_at`,
      [email, name, sent, received, usedAt, now, now]
    )
  }

  /**
   * 记录一批地址。direction = 'sent' 表示用户把它们作为收件人发出去过，
   * 'received' 表示它们是来信的发件人。自己的账号与不合法的地址会被忽略。
   */
  rememberContactsFromText(
    raw: string | null | undefined,
    direction: 'sent' | 'received' | 'draft',
    at?: string
  ): number {
    const entries = parseAddressList(raw)
    if (entries.length === 0) return 0
    const own = this.ownAddressSet()
    const usedAt = normalizeContactTime(at)
    let changed = 0
    for (const entry of entries) {
      if (!entry.email || own.has(entry.email)) continue
      this.upsertContact(
        entry.email,
        entry.name,
        direction === 'sent' ? 1 : 0,
        direction === 'received' ? 1 : 0,
        usedAt
      )
      changed += 1
    }
    return changed
  }

  /** 邮件入库时顺手收录地址；垃圾邮件、草稿、回收站不收录 */
  private indexEmailContacts(email: {
    folder?: string | null
    fromName?: string | null
    fromAddress?: string | null
    toAddresses?: string | null
    ccAddresses?: string | null
    date?: string | null
    spamReason?: string | null
    isDeleted?: boolean
  }): void {
    try {
      const folder = String(email.folder || '')
      if (!folder || email.isDeleted) return
      if (folder === 'Drafts' || folder === 'Trash' || folder === 'Junk') return
      if (folder === 'Sent') {
        this.rememberContactsFromText(email.toAddresses || '', 'sent', email.date || undefined)
        this.rememberContactsFromText(email.ccAddresses || '', 'sent', email.date || undefined)
        return
      }
      if (email.spamReason) return
      const from = String(email.fromAddress || '').trim()
      if (!from) return
      this.rememberContactsFromText(formatRecipient(email.fromName || '', from), 'received', email.date || undefined)
    } catch (err) {
      // 通讯录只是辅助功能，收录失败不能影响邮件入库/同步
      console.warn('[db] 通讯录收录失败', err instanceof Error ? err.message : err)
    }
  }

  /** 首次升级到带通讯录的版本时，从已有邮件回填一次 */
  private ensureContactIndex(): void {
    if (this.getSettingRaw('contacts_backfilled') === '1') return
    try {
      this.backfillContacts()
      this.setSettingRaw('contacts_backfilled', '1')
    } catch (err) {
      console.warn('[db] 通讯录回填失败，下次启动重试', err instanceof Error ? err.message : err)
    }
  }

  private backfillContacts(): void {
    const own = this.ownAddressSet()
    const stats = new Map<string, { name: string; sent: number; received: number; lastUsedAt: string }>()
    const bump = (name: string, rawEmail: string, direction: 'sent' | 'received', at?: string): void => {
      const email = normalizeEmail(rawEmail)
      if (!email || !isValidEmail(email) || own.has(email)) return
      const current = stats.get(email) || { name: '', sent: 0, received: 0, lastUsedAt: '' }
      const cleanName = cleanContactName(name)
      if (cleanName) current.name = cleanName
      if (direction === 'sent') current.sent += 1
      else current.received += 1
      const time = normalizeContactTime(at)
      if (!current.lastUsedAt || time > current.lastUsedAt) current.lastUsedAt = time
      stats.set(email, current)
    }

    const receivedRows = this.queryAll(
      `SELECT from_name, from_address, date FROM emails
       WHERE is_deleted = 0 AND from_address <> ''
         AND folder NOT IN ('Sent', 'Drafts', 'Trash', 'Junk')
         AND (spam_reason IS NULL OR spam_reason = '')
       ORDER BY date ASC`
    )
    for (const row of receivedRows) {
      bump(String(row.from_name || ''), String(row.from_address || ''), 'received', String(row.date || ''))
    }

    const sentRows = this.queryAll(
      "SELECT to_addresses, cc_addresses, date FROM emails WHERE is_deleted = 0 AND folder = 'Sent' ORDER BY date ASC"
    )
    for (const row of sentRows) {
      for (const entry of parseAddressList(String(row.to_addresses || ''))) {
        bump(entry.name, entry.email, 'sent', String(row.date || ''))
      }
      for (const entry of parseAddressList(String(row.cc_addresses || ''))) {
        bump(entry.name, entry.email, 'sent', String(row.date || ''))
      }
    }

    if (stats.size === 0) return
    this.db.run('BEGIN')
    try {
      for (const [email, stat] of stats) {
        this.upsertContact(email, stat.name, stat.sent, stat.received, stat.lastUsedAt)
      }
      this.db.run('COMMIT')
      this.scheduleSave()
    } catch (err) {
      this.db.run('ROLLBACK')
      throw err
    }
  }

  /** 写信时的收件人联想：空查询返回最近联系人，否则按姓名/邮箱模糊匹配 */
  searchContacts(query: string, limit = 8): ContactSuggestion[] {
    const q = String(query || '').trim().toLowerCase()
    const max = clampLimit(limit, 8, 1, 50)
    if (!q) {
      return this.queryAll(
        'SELECT * FROM contacts ORDER BY last_used_at DESC, (sent_count * 2 + received_count) DESC LIMIT ?',
        [max]
      ).map((row) => this.mapContactSuggestion(row))
    }
    const like = '%' + escapeLikeText(q) + '%'
    const prefix = escapeLikeText(q) + '%'
    return this.queryAll(
      `SELECT * FROM contacts
       WHERE email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\'
       ORDER BY
         CASE WHEN email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' THEN 0 ELSE 1 END,
         (sent_count * 2 + received_count) DESC,
         last_used_at DESC
       LIMIT ?`,
      [like, like, prefix, prefix, max]
    ).map((row) => this.mapContactSuggestion(row))
  }

  /** 通讯录管理页：支持搜索与分页 */
  listContacts(query = '', limit = 200, offset = 0): ContactListResult {
    const q = String(query || '').trim().toLowerCase()
    const max = clampLimit(limit, 200, 1, 500)
    const skip = Math.max(0, Math.trunc(Number(offset) || 0))
    const where = q ? `WHERE email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\'` : ''
    const params = q ? ['%' + escapeLikeText(q) + '%', '%' + escapeLikeText(q) + '%'] : []
    const total = Number(this.queryOne(`SELECT COUNT(*) AS cnt FROM contacts ${where}`, params)?.cnt || 0)
    const rows = this.queryAll(
      `SELECT * FROM contacts ${where}
       ORDER BY (sent_count * 2 + received_count) DESC, last_used_at DESC, email ASC
       LIMIT ? OFFSET ?`,
      [...params, max, skip]
    )
    return { contacts: rows.map((row) => this.mapContactRecord(row)), total }
  }

  deleteContact(email: string): boolean {
    const target = normalizeEmail(email)
    if (!target) return false
    this.runSql('DELETE FROM contacts WHERE email = ?', [target])
    return true
  }
}
