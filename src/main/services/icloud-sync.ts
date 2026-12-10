import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { shell } from 'electron'
import type {
  AiConfig,
  AppPreferences,
  ICloudSyncConfig,
  ICloudSyncResult,
  ICloudSyncStatus
} from '@shared/types'
import type { DatabaseService, SyncedAccountMeta, SyncedRuleRecord, SyncedTriageRecord } from './db'

const CLOUD_DOCS_ROOT = path.join(os.homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
const LEGACY_SYNC_DIR = path.join(CLOUD_DOCS_ROOT, 'MiaoMail')
const IOS_CONTAINER_DOCS = path.join(os.homedir(), 'Library', 'Mobile Documents', 'iCloud~com~miaomail~ios', 'Documents')
const SHARED_SYNC_DIR = path.join(IOS_CONTAINER_DOCS, 'MiaoMail')

interface PreferencesEnvelope {
  version: 1
  updatedAt: string
  appPreferences: AppPreferences
  report: { enabled: boolean; time: string }
  ai: Pick<AiConfig, 'provider' | 'baseUrl' | 'model' | 'fastModel' | 'autoTriageOnSync' | 'maxEmailsPerSync'>
}

interface RulesEnvelope {
  version: 1
  rules: SyncedRuleRecord[]
}

interface AccountsMetaEnvelope {
  version: 1
  accounts: SyncedAccountMeta[]
}

interface TriageShardEnvelope {
  version: 1
  month: string
  records: SyncedTriageRecord[]
}

/**
 * iCloud Drive 配置同步服务（第一期）：
 * - 同步：规则、应用与 AI 非敏感配置、账号元数据（不含密码）、AI 分拣与归档状态（按月分片）
 * - 绝不同步：邮箱授权码、AI API Key、MCP Token、邮件全文（邮件正文由 IMAP 同步）
 */
export class ICloudSyncService {
  private pollTimer: NodeJS.Timeout | null = null
  private pushTimer: NodeJS.Timeout | null = null
  private watchTimer: NodeJS.Timeout | null = null
  private watcher: fs.FSWatcher | null = null
  private syncing = false
  private lastSyncAt: string | null = null
  private lastError: string | null = null
  private onRemoteChanged?: () => void

  constructor(private db: DatabaseService, onRemoteChanged?: () => void) {
    this.onRemoteChanged = onRemoteChanged
  }

  isAvailable(): boolean {
    return process.platform === 'darwin' && (fs.existsSync(IOS_CONTAINER_DOCS) || fs.existsSync(CLOUD_DOCS_ROOT))
  }

  /**
   * 优先使用与 iOS 端共享的 `iCloud~com~miaomail~ios/Documents/MiaoMail` 目录；
   * 首次切换时若旧 `com~apple~CloudDocs/MiaoMail` 有配置且共享目录为空，则自动复制迁移一次。
   */
  resolveSyncDir(): string {
    if (fs.existsSync(IOS_CONTAINER_DOCS)) {
      fs.mkdirSync(SHARED_SYNC_DIR, { recursive: true })
      if (fs.existsSync(LEGACY_SYNC_DIR)) {
        try {
          const sharedEmpty = fs.readdirSync(SHARED_SYNC_DIR).filter((n) => n.endsWith('.json')).length === 0
          if (sharedEmpty) {
            for (const name of fs.readdirSync(LEGACY_SYNC_DIR)) {
              if (!name.endsWith('.json') || name.startsWith('.tmp-')) continue
              fs.copyFileSync(path.join(LEGACY_SYNC_DIR, name), path.join(SHARED_SYNC_DIR, name))
            }
          }
        } catch {
          // 迁移失败不影响继续同步
        }
      }
      return SHARED_SYNC_DIR
    }
    return LEGACY_SYNC_DIR
  }

  getStatus(): ICloudSyncStatus {
    const config = this.db.getICloudSyncConfig()
    return {
      ...config,
      available: this.isAvailable(),
      syncDir: this.resolveSyncDir(),
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
      syncing: this.syncing
    }
  }

  async openSyncFolder(): Promise<{ ok: boolean; error?: string }> {
    if (!this.isAvailable()) {
      return { ok: false, error: '当前系统未检测到 iCloud Drive 目录（请在系统设置开启 iCloud 云盘）' }
    }
    const dir = this.resolveSyncDir()
    fs.mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { ok: false, error: err } : { ok: true }
  }

  start(): void {
    this.stop()
    const config = this.db.getICloudSyncConfig()
    if (!config.enabled || !this.isAvailable()) return

    const dir = this.resolveSyncDir()
    fs.mkdirSync(dir, { recursive: true })
    try {
      this.watcher = fs.watch(dir, (_event, filename) => {
        if (!filename || filename.startsWith('.tmp-')) return
        if (this.watchTimer) clearTimeout(this.watchTimer)
        this.watchTimer = setTimeout(() => {
          this.watchTimer = null
          void this.syncNow().catch(() => {})
        }, 2000)
      })
    } catch (err) {
      console.warn('[icloud] 启动目录监听失败', err instanceof Error ? err.message : err)
    }

    this.pollTimer = setInterval(() => {
      void this.syncNow().catch(() => {})
    }, 3 * 60_000)

    void this.syncNow().catch(() => {})
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.pushTimer) {
      clearTimeout(this.pushTimer)
      this.pushTimer = null
    }
    if (this.watchTimer) {
      clearTimeout(this.watchTimer)
      this.watchTimer = null
    }
    if (this.watcher) {
      try {
        this.watcher.close()
      } catch {
        // ignore
      }
      this.watcher = null
    }
  }

  configure(patch: Partial<ICloudSyncConfig>): ICloudSyncStatus {
    const next = this.db.saveICloudSyncConfig(patch)
    if (next.enabled && this.isAvailable()) {
      this.start()
    } else {
      this.stop()
    }
    return this.getStatus()
  }

  /** 本地发生规则/配置/分拣变更后去抖推送到 iCloud Drive */
  schedulePush(): void {
    const cfg = this.db.getICloudSyncConfig()
    if (!cfg.enabled || !this.isAvailable()) return
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null
      void this.syncNow().catch(() => {})
    }, 2500)
  }

  private readJsonSafe<T>(filePath: string, fallback: T): T {
    if (!fs.existsSync(filePath)) return fallback
    try {
      const raw = fs.readFileSync(filePath, 'utf8')
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? (parsed as T) : fallback
    } catch (err) {
      console.warn('[icloud] 解析同步文件失败，将使用本地数据', path.basename(filePath), err)
      return fallback
    }
  }

  private writeJsonAtomic(dir: string, filePath: string, data: unknown): void {
    fs.mkdirSync(dir, { recursive: true })
    const tmp = path.join(dir, `.tmp-${crypto.randomUUID()}.json`)
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, filePath)
  }

  async syncNow(force = false): Promise<ICloudSyncResult> {
    const empty: ICloudSyncResult = {
      ok: false,
      pulled: { rules: 0, accounts: 0, triage: 0, preferences: false },
      pushed: { rules: 0, accounts: 0, triage: 0, preferences: false }
    }
    if (!this.isAvailable()) {
      const error = '未检测到 iCloud Drive 目录（~/Library/Mobile Documents/com~apple~CloudDocs）'
      this.lastError = error
      return { ...empty, error }
    }
    const cfg = this.db.getICloudSyncConfig()
    if (!cfg.enabled && !force) {
      return { ...empty, ok: true }
    }
    if (this.syncing) {
      return { ...empty, ok: true }
    }

    this.syncing = true
    try {
      const dir = this.resolveSyncDir()
      fs.mkdirSync(dir, { recursive: true })
      const pulled = { rules: 0, accounts: 0, triage: 0, preferences: false }
      const pushed = { rules: 0, accounts: 0, triage: 0, preferences: false }

      if (cfg.syncPreferences) {
        const prefRes = this.syncPreferences(dir)
        pulled.preferences = prefRes.pulled
        pushed.preferences = prefRes.pushed
      }
      if (cfg.syncRules) {
        const rulesRes = this.syncRules(dir)
        pulled.rules = rulesRes.pulled
        pushed.rules = rulesRes.pushed
      }
      if (cfg.syncAccountsMeta) {
        const accRes = this.syncAccountsMeta(dir)
        pulled.accounts = accRes.pulled
        pushed.accounts = accRes.pushed
      }
      if (cfg.syncTriage) {
        const triageRes = this.syncTriage(dir)
        pulled.triage = triageRes.pulled
        pushed.triage = triageRes.pushed
      }

      this.lastSyncAt = new Date().toISOString()
      this.lastError = null
      this.db.flush()

      if (pulled.preferences || pulled.rules > 0 || pulled.accounts > 0 || pulled.triage > 0) {
        this.onRemoteChanged?.()
      }

      return { ok: true, pulled, pushed }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      this.lastError = error
      return { ...empty, error }
    } finally {
      this.syncing = false
    }
  }

  private syncPreferences(dir: string): { pulled: boolean; pushed: boolean } {
    const file = path.join(dir, 'preferences.json')
    const localPrefs = this.db.getAppPreferences()
    const localReport = this.db.getReportState()
    const localAi = this.db.getAiConfig(false)
    const localUpdatedAt = this.db.getPreferencesMetaUpdatedAt() || localPrefs.updatedAt || ''

    const remote = this.readJsonSafe<PreferencesEnvelope | null>(file, null)
    if (remote && remote.updatedAt && remote.updatedAt > localUpdatedAt) {
      if (remote.appPreferences) {
        this.db.saveAppPreferences(remote.appPreferences, { preserveUpdatedAt: remote.updatedAt })
      }
      if (remote.report && /^([01]\d|2[0-3]):[0-5]\d$/.test(remote.report.time || '')) {
        this.db.configureReport(Boolean(remote.report.enabled), remote.report.time)
      }
      if (remote.ai) {
        this.db.saveAiConfigFromSync(remote.ai)
      }
      this.db.setPreferencesMetaUpdatedAt(remote.updatedAt)
      return { pulled: true, pushed: false }
    }

    const nextUpdatedAt = localUpdatedAt || new Date().toISOString()
    if (!remote || nextUpdatedAt > (remote.updatedAt || '')) {
      const envelope: PreferencesEnvelope = {
        version: 1,
        updatedAt: nextUpdatedAt,
        appPreferences: localPrefs,
        report: { enabled: localReport.enabled, time: localReport.time },
        ai: {
          provider: localAi.provider,
          baseUrl: localAi.baseUrl,
          model: localAi.model,
          fastModel: localAi.fastModel,
          autoTriageOnSync: localAi.autoTriageOnSync,
          maxEmailsPerSync: localAi.maxEmailsPerSync
        }
      }
      this.db.setPreferencesMetaUpdatedAt(nextUpdatedAt)
      this.writeJsonAtomic(dir, file, envelope)
      return { pulled: false, pushed: true }
    }
    return { pulled: false, pushed: false }
  }

  private syncRules(dir: string): { pulled: number; pushed: number } {
    const file = path.join(dir, 'rules.json')
    const remote = this.readJsonSafe<RulesEnvelope>(file, { version: 1, rules: [] })
    const remoteList = Array.isArray(remote.rules) ? remote.rules : []
    const localList = this.db.listAllRulesForSync()

    let pulled = 0
    for (const item of remoteList) {
      if (!item?.id || !item.updatedAt) continue
      if (this.db.upsertRuleFromSync(item)) pulled++
    }

    const mergedMap = new Map<string, SyncedRuleRecord>()
    for (const item of remoteList) {
      if (item?.id) mergedMap.set(item.id, item)
    }
    let pushed = 0
    for (const item of localList) {
      const r = mergedMap.get(item.id)
      if (!r || item.updatedAt > (r.updatedAt || '')) {
        mergedMap.set(item.id, item)
        pushed++
      }
    }
    if (pushed > 0 || !fs.existsSync(file)) {
      this.writeJsonAtomic(dir, file, { version: 1, rules: [...mergedMap.values()] })
    }
    return { pulled, pushed }
  }

  private syncAccountsMeta(dir: string): { pulled: number; pushed: number } {
    const file = path.join(dir, 'accounts-meta.json')
    const remote = this.readJsonSafe<AccountsMetaEnvelope>(file, { version: 1, accounts: [] })
    const remoteList = Array.isArray(remote.accounts) ? remote.accounts : []
    const localList = this.db.listAccountMetasForSync()

    let pulled = 0
    for (const item of remoteList) {
      if (!item?.email || !item.updatedAt) continue
      if (this.db.upsertAccountMetaFromSync(item)) pulled++
    }

    const mergedMap = new Map<string, SyncedAccountMeta>()
    for (const item of remoteList) {
      if (item?.email) mergedMap.set(item.email.toLowerCase(), item)
    }
    let pushed = 0
    for (const item of localList) {
      const key = item.email.toLowerCase()
      const r = mergedMap.get(key)
      if (!r || item.updatedAt > (r.updatedAt || '')) {
        mergedMap.set(key, item)
        pushed++
      }
    }
    if (pushed > 0 || !fs.existsSync(file)) {
      this.writeJsonAtomic(dir, file, { version: 1, accounts: [...mergedMap.values()] })
    }
    return { pulled, pushed }
  }

  private syncTriage(dir: string): { pulled: number; pushed: number } {
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)
    const sinceIso = sixMonthsAgo.toISOString()

    const localRecords = this.db.listTriageRecordsForSync(sinceIso)
    const localByMonth = new Map<string, SyncedTriageRecord[]>()
    for (const rec of localRecords) {
      const month = /^\d{4}-\d{2}/.test(rec.date) ? rec.date.slice(0, 7) : 'other'
      const list = localByMonth.get(month) || []
      list.push(rec)
      localByMonth.set(month, list)
    }

    const months = new Set<string>(localByMonth.keys())
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        const match = name.match(/^triage-(\d{4}-\d{2}|other)\.json$/)
        if (match) months.add(match[1])
      }
    }

    let pulled = 0
    let pushed = 0
    for (const month of months) {
      const file = path.join(dir, `triage-${month}.json`)
      const remote = this.readJsonSafe<TriageShardEnvelope>(file, { version: 1, month, records: [] })
      const remoteList = Array.isArray(remote.records) ? remote.records : []

      for (const rec of remoteList) {
        if (!rec?.messageId || !rec.updatedAt) continue
        if (this.db.applyTriageFromSync(rec)) pulled++
      }

      const merged = new Map<string, SyncedTriageRecord>()
      for (const rec of remoteList) {
        if (rec?.messageId) merged.set(rec.messageId, rec)
      }
      let shardChanged = false
      for (const rec of localByMonth.get(month) || []) {
        const existing = merged.get(rec.messageId)
        if (!existing || rec.updatedAt > (existing.updatedAt || '')) {
          merged.set(rec.messageId, rec)
          pushed++
          shardChanged = true
        }
      }
      if (shardChanged) {
        this.writeJsonAtomic(dir, file, { version: 1, month, records: [...merged.values()] })
      }
    }
    return { pulled, pushed }
  }
}
