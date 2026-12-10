import http from 'http'
import path from 'path'
import crypto from 'crypto'
import { app } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { AiCategory, McpActivityLog, McpConfig, McpStatus } from '@shared/types'
import type { DatabaseService } from './db'
import type { MailService } from './mail'

const MAX_BODY_BYTES = 1024 * 1024
const MAX_LOG_ENTRIES = 200

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535
}

function tokenEquals(provided: string, expected: string): boolean {
  if (!provided || !expected) return false
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length) {
    // 仍然做一次比较，避免长度差异过于明显地提前返回
    crypto.timingSafeEqual(b, b)
    return false
  }
  return crypto.timingSafeEqual(a, b)
}

export class LocalMcpService {
  private server: http.Server | null = null
  private running = false
  private activePort = 3847
  private recentLogs: McpActivityLog[] = []
  private onActivity?: (log: McpActivityLog) => void
  private lastError: string | null = null

  constructor(
    private db: DatabaseService,
    private mail: MailService,
    onActivity?: (log: McpActivityLog) => void
  ) {
    this.onActivity = onActivity
  }

  private recordLog(tool: string, summary: string, status: 'ok' | 'error' = 'ok'): void {
    const entry: McpActivityLog = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      tool,
      summary,
      status
    }
    this.recentLogs = [entry, ...this.recentLogs].slice(0, MAX_LOG_ENTRIES)
    this.db.logAction('mcp', tool, '', summary)
    this.onActivity?.(entry)
  }

  private getBridgeScriptPath(): string {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, 'app.asar.unpacked', 'scripts', 'mcp-bridge.mjs')
    }
    return path.join(app.getAppPath(), 'scripts', 'mcp-bridge.mjs')
  }

  getStatus(): McpStatus {
    const config = this.db.getMcpConfig()
    const port = this.running ? this.activePort : config.port
    return {
      running: this.running,
      port,
      endpointUrl: `http://127.0.0.1:${port}/mcp`,
      token: config.token,
      allowSendEmail: config.allowSendEmail,
      readOnly: config.readOnly,
      bridgeScriptPath: this.getBridgeScriptPath(),
      recentLogs: this.recentLogs,
      lastError: this.lastError
    }
  }

  getLastError(): string | null {
    return this.lastError
  }

  private createMcpServer(readOnly: boolean): McpServer {
    const mcp = new McpServer({
      name: 'miaomail-local',
      version: '0.1.0'
    })

    if (!readOnly) {
      mcp.tool(
        'list_accounts',
        'List all email accounts configured in 喵邮 (MiaoMail) along with folder counts.',
        {},
        async () => {
          const accounts = this.db.listAccounts()
          const counts = this.db.getFolderCounts()
          this.recordLog('list_accounts', `返回 ${accounts.length} 个邮箱账号`)
          return {
            content: [{ type: 'text', text: JSON.stringify({ accounts, counts }, null, 2) }]
          }
        }
      )
    }

    mcp.tool(
      'search_emails',
      'Search locally synced emails by keyword, folder, category, or unread status.',
      {
        query: z.string().optional().describe('Keyword to search in subject, sender, summary, recipients, attachment names or body'),
        folder: z
          .enum(['inbox', 'starred', 'archive', 'spam', 'sent', 'trash', 'all'])
          .optional()
          .default('inbox'),
        category: z
          .enum(['important', 'work', 'personal', 'finance', 'notification', 'newsletter', 'other'])
          .optional(),
        unreadOnly: z.boolean().optional(),
        needsReply: z.boolean().optional(),
        accountId: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional().default(15),
        offset: z.number().int().min(0).max(5000).optional().default(0)
      },
      async (args) => {
        const result = this.db.listEmails({
          search: args.query,
          folder: args.folder,
          aiCategory: args.category as AiCategory | undefined,
          unreadOnly: args.unreadOnly,
          needsReply: args.needsReply,
          accountId: args.accountId,
          limit: args.limit,
          offset: args.offset
        })
        const slim = result.emails.map((e) => ({
          id: e.id,
          accountId: e.accountId,
          folder: e.folder,
          subject: e.subject,
          fromName: e.fromName,
          fromAddress: e.fromAddress,
          to: e.toAddresses,
          date: e.date,
          isRead: e.isRead,
          isStarred: e.isStarred,
          aiCategory: e.aiCategory,
          aiPriority: e.aiPriority,
          aiSummary: e.aiSummary,
          aiNeedsReply: e.aiNeedsReply,
          hasAttachments: e.hasAttachments,
          attachments: e.attachments.map((a) => a.filename),
          snippet: e.snippet
        }))
        this.recordLog('search_emails', `搜索 "${args.query || '*'}"，命中 ${slim.length} 封（共 ${result.total}）`)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
              total: result.total,
              offset: args.offset,
              hasMore: result.hasMore,
              emails: slim,
              searchScope: 'Locally synced mail only. Older messages may need to be loaded in MiaoMail before searching.'
            }, null, 2)
            }
          ]
        }
      }
    )

    mcp.tool(
      'get_email',
      'Read the full content, attachments, and AI triage metadata of a specific email by ID.',
      {
        emailId: z.string().describe('Email ID returned by search_emails or get_inbox_digest')
      },
      async ({ emailId }) => {
        const email = this.db.getEmailById(emailId)
        if (!email) {
          this.recordLog('get_email', `未找到邮件 ${emailId}`, 'error')
          return {
            isError: true,
            content: [{ type: 'text', text: `Email not found: ${emailId}` }]
          }
        }
        this.recordLog('get_email', `读取邮件《${email.subject}》`)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  id: email.id,
                  accountId: email.accountId,
                  folder: email.folder,
                  subject: email.subject,
                  from: `${email.fromName} <${email.fromAddress}>`,
                  to: email.toAddresses,
                  cc: email.ccAddresses,
                  date: email.date,
                  isRead: email.isRead,
                  isStarred: email.isStarred,
                  attachments: email.attachments.map((a) => ({
                    filename: a.filename,
                    contentType: a.contentType,
                    size: a.size
                  })),
                  aiCategory: email.aiCategory,
                  aiPriority: email.aiPriority,
                  aiSummary: email.aiSummary,
                  aiActionItems: email.aiActionItems,
                  aiNeedsReply: email.aiNeedsReply,
                  textBody: email.textBody || email.snippet
                },
                null,
                2
              )
            }
          ]
        }
      }
    )

    mcp.tool(
      'get_inbox_digest',
      'Get a concise digest of unread and high-priority emails with AI summaries and action items.',
      {
        limit: z.number().int().min(1).max(30).optional().default(15)
      },
      async ({ limit }) => {
        const unread = this.db.listEmails({ folder: 'inbox', unreadOnly: true, limit }).emails
        const needsReply = this.db.listEmails({ folder: 'inbox', needsReply: true, limit: 10 }).emails
        const counts = this.db.getFolderCounts()
        this.recordLog('get_inbox_digest', `获取收件箱简报（未读 ${counts.unread} 封）`)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  counts,
                  unread: unread.map((e) => ({
                    id: e.id,
                    subject: e.subject,
                    from: `${e.fromName} <${e.fromAddress}>`,
                    date: e.date,
                    aiCategory: e.aiCategory,
                    aiPriority: e.aiPriority,
                    aiSummary: e.aiSummary || e.snippet,
                    aiActionItems: e.aiActionItems
                  })),
                  needsReply: needsReply.map((e) => ({
                    id: e.id,
                    subject: e.subject,
                    from: `${e.fromName} <${e.fromAddress}>`,
                    aiSummary: e.aiSummary || e.snippet
                  }))
                },
                null,
                2
              )
            }
          ]
        }
      }
    )

    if (readOnly) return mcp

    mcp.tool(
      'create_draft',
      'Create a safe email draft stored locally in 喵邮 (MiaoMail) for the user to review before sending.',
      {
        accountId: z.string().optional().describe('Target account ID; required when more than one account exists'),
        to: z.string().describe('Recipient email address(es)'),
        cc: z.string().optional().default(''),
        bcc: z.string().optional().default(''),
        subject: z.string(),
        body: z.string(),
        inReplyToEmailId: z.string().optional()
      },
      async (args) => {
        const accounts = this.db.listAccounts()
        const account = args.accountId
          ? accounts.find((item) => item.id === args.accountId)
          : accounts.length === 1
            ? accounts[0]
            : null
        if (!account) {
          this.recordLog('create_draft', '缺少有效的 accountId', 'error')
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: args.accountId
                  ? `Account not found: ${args.accountId}`
                  : `Multiple accounts configured. Please pass accountId explicitly. Available: ${accounts
                      .map((item) => `${item.id} (${item.email})`)
                      .join(', ')}`
              }
            ]
          }
        }
        const draft = this.db.saveDraft({
          accountId: account.id,
          toAddresses: args.to,
          ccAddresses: args.cc,
          bccAddresses: args.bcc,
          subject: args.subject,
          body: args.body,
          inReplyToEmailId: args.inReplyToEmailId || null,
          createdBy: 'mcp'
        })
        this.recordLog('create_draft', `创建草稿《${draft.subject}》→ ${draft.toAddresses}`)
        return {
          content: [{ type: 'text', text: JSON.stringify(draft, null, 2) }]
        }
      }
    )

    mcp.tool(
      'organize_email',
      'Update read, star, archive status, or AI category for an email.',
      {
        emailId: z.string(),
        isRead: z.boolean().optional(),
        isStarred: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        category: z
          .enum(['important', 'work', 'personal', 'finance', 'notification', 'newsletter', 'other'])
          .optional()
      },
      async (args) => {
        const updated = this.db.updateEmailFlags(
          args.emailId,
          {
            isRead: args.isRead,
            isStarred: args.isStarred,
            isArchived: args.isArchived,
            aiCategory: args.category as AiCategory | undefined
          },
          'mcp'
        )
        if (!updated) {
          this.recordLog('organize_email', `未找到邮件 ${args.emailId}`, 'error')
          return { isError: true, content: [{ type: 'text', text: 'Email not found' }] }
        }
        this.recordLog('organize_email', `整理邮件《${updated.subject}》`)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                id: updated.id,
                isRead: updated.isRead,
                isStarred: updated.isStarred,
                isArchived: updated.isArchived,
                aiCategory: updated.aiCategory
              })
            }
          ]
        }
      }
    )

    mcp.tool(
      'send_email',
      'Send an email directly via SMTP. Requires allowSendEmail to be explicitly enabled in 喵邮 (MiaoMail) MCP settings.',
      {
        accountId: z.string().optional().describe('Sender account ID; required when more than one account exists'),
        to: z.string(),
        cc: z.string().optional(),
        bcc: z.string().optional(),
        subject: z.string(),
        body: z.string()
      },
      async (args) => {
        const cfg = this.db.getMcpConfig()
        if (!cfg.allowSendEmail) {
          this.recordLog('send_email', '拦截发件请求（未开启允许 MCP 发件）', 'error')
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Direct email sending via MCP is disabled for safety. Use create_draft instead, or enable "Allow MCP Send Email" in 喵邮 (MiaoMail) settings.'
              }
            ]
          }
        }
        const accounts = this.db.listAccounts()
        const account = args.accountId
          ? accounts.find((item) => item.id === args.accountId)
          : accounts.length === 1
            ? accounts[0]
            : null
        if (!account) {
          this.recordLog('send_email', '缺少有效的 accountId', 'error')
          return { isError: true, content: [{ type: 'text', text: 'Account not found or accountId missing' }] }
        }
        try {
          const res = await this.mail.sendEmail(
            {
              accountId: account.id,
              to: args.to,
              cc: args.cc,
              bcc: args.bcc,
              subject: args.subject,
              text: args.body
            },
            'mcp'
          )
          this.recordLog('send_email', `已发送《${args.subject}》→ ${args.to}`)
          return { content: [{ type: 'text', text: JSON.stringify(res) }] }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          this.recordLog('send_email', `发送失败：${message}`, 'error')
          return { isError: true, content: [{ type: 'text', text: `Send failed: ${message}` }] }
        }
      }
    )

    return mcp
  }

  /**
   * 校验端口 → 先尝试监听成功再持久化，失败时回滚到旧配置并保留错误信息。
   */
  async updateConfig(input: Partial<McpConfig>): Promise<McpStatus> {
    const previous = this.db.getMcpConfig()
    if (input.port !== undefined && !isValidPort(input.port)) {
      throw new Error('监听端口必须是 1024–65535 之间的整数')
    }
    const next: McpConfig = {
      enabled: input.enabled ?? previous.enabled,
      port: input.port ?? previous.port,
      token: input.token ?? previous.token,
      readOnly: input.readOnly ?? previous.readOnly,
      allowSendEmail: input.allowSendEmail ?? previous.allowSendEmail
    }

    if (next.port !== previous.port || next.enabled !== previous.enabled) {
      try {
        await this.stop()
        await this.startWith(next)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.lastError = message
        // 回滚：恢复旧配置并尝试用旧端口重新启动
        try {
          await this.startWith(previous)
        } catch {
          // ignore rollback failure
        }
        throw new Error(`MCP 服务启动失败（${message}），已恢复原配置`)
      }
    }

    this.db.saveMcpConfig(next)
    if (next.port !== previous.port || next.enabled !== previous.enabled) {
      await this.start()
    }
    return this.getStatus()
  }

  private async startWith(config: McpConfig): Promise<void> {
    await this.stop()
    if (!config.enabled) return
    const server = this.buildServer(config)
    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        server.removeListener('error', onError)
        server.removeListener('listening', onListening)
      }
      const onError = (err: Error): void => {
        cleanup()
        reject(err)
      }
      const onListening = (): void => {
        cleanup()
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(config.port, '127.0.0.1')
    })
    this.server = server
    this.running = true
    this.activePort = config.port
    this.lastError = null
  }

  private buildServer(config: McpConfig): http.Server {
    return http.createServer(async (req, res) => {
      const origin = req.headers.origin
      if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin)
        res.setHeader('Vary', 'Origin')
      }
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id')
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS')
      res.setHeader('X-Content-Type-Options', 'nosniff')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${config.port}`)

      if (urlObj.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
        return
      }

      if (urlObj.pathname !== '/mcp') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not Found' }))
        return
      }

      const latestConfig = this.db.getMcpConfig()
      const authHeader = String(req.headers.authorization || '')
      const providedToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''

      if (!tokenEquals(providedToken, latestConfig.token)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unauthorized: invalid MCP Bearer token' }))
        return
      }

      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Use POST /mcp.' }, id: null }))
        return
      }

      const chunks: Buffer[] = []
      let size = 0
      let tooLarge = false
      req.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          tooLarge = true
          res.writeHead(413, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message: 'Request body too large' }, id: null }))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', async () => {
        if (tooLarge) return
        try {
          const rawBody = Buffer.concat(chunks).toString('utf8')
          const parsedBody = rawBody ? JSON.parse(rawBody) : undefined

          const mcpServer = this.createMcpServer(this.db.getMcpConfig().readOnly)
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined
          })

          res.on('close', () => {
            transport.close().catch(() => {})
            mcpServer.close().catch(() => {})
          })

          await mcpServer.connect(transport)
          await transport.handleRequest(req, res, parsedBody)
        } catch (err) {
          console.error('[mcp] request error:', err)
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal MCP server error' }, id: null }))
          }
        }
      })
    })
  }

  async start(): Promise<McpStatus> {
    const config = this.db.getMcpConfig()
    if (!config.enabled) {
      await this.stop()
      return this.getStatus()
    }
    if (this.running && this.activePort === config.port) {
      return this.getStatus()
    }
    try {
      await this.startWith(config)
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err)
      throw err
    }
    return this.getStatus()
  }

  async stop(): Promise<void> {
    if (!this.server) {
      this.running = false
      return
    }
    const server = this.server
    this.server = null
    this.running = false
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      // 已经建立的 keep-alive 连接会阻止 close 回调，最多等待 500ms
      setTimeout(resolve, 500)
    })
  }

  rotateToken(): McpStatus {
    const newToken = crypto.randomBytes(24).toString('hex')
    this.db.saveMcpConfig({ token: newToken })
    return this.getStatus()
  }
}
