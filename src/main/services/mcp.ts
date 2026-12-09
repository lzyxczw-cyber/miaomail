import http from 'http'
import path from 'path'
import crypto from 'crypto'
import { app } from 'electron'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import type { AiCategory, McpActivityLog, McpStatus } from '@shared/types'
import type { DatabaseService } from './db'
import type { MailService } from './mail'

export class LocalMcpService {
  private server: http.Server | null = null
  private running = false
  private activePort = 3847
  private recentLogs: McpActivityLog[] = []
  private onActivity?: (log: McpActivityLog) => void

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
    this.recentLogs = [entry, ...this.recentLogs].slice(0, 30)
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
      bridgeScriptPath: this.getBridgeScriptPath(),
      recentLogs: this.recentLogs
    }
  }

  private createMcpServer(): McpServer {
    const mcp = new McpServer({
      name: 'miaomail-local',
      version: '0.1.0'
    })

    mcp.tool(
      'list_accounts',
      'List all email accounts configured in 喵邮 (MiaoMail) along with folder counts.',
      {},
      async () => {
        const accounts = this.db.listAccounts()
        const counts = this.db.getFolderCounts()
        this.recordLog('list_accounts', `返回 ${accounts.length} 个邮箱账号`)
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ accounts, counts }, null, 2)
            }
          ]
        }
      }
    )

    mcp.tool(
      'search_emails',
      'Search locally synced emails by keyword, folder, category, or unread status.',
      {
        query: z.string().optional().describe('Keyword to search in subject, sender, summary, or body'),
        folder: z.enum(['inbox', 'starred', 'archive', 'spam', 'sent', 'all']).optional().default('inbox'),
        category: z
          .enum(['important', 'work', 'personal', 'finance', 'notification', 'newsletter', 'other'])
          .optional(),
        unreadOnly: z.boolean().optional(),
        needsReply: z.boolean().optional(),
        accountId: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional().default(15)
      },
      async (args) => {
        const emails = this.db.listEmails({
          search: args.query,
          folder: args.folder,
          aiCategory: args.category as AiCategory | undefined,
          unreadOnly: args.unreadOnly,
          needsReply: args.needsReply,
          accountId: args.accountId,
          limit: args.limit
        })
        const slim = emails.map((e) => ({
          id: e.id,
          accountId: e.accountId,
          subject: e.subject,
          fromName: e.fromName,
          fromAddress: e.fromAddress,
          date: e.date,
          isRead: e.isRead,
          isStarred: e.isStarred,
          aiCategory: e.aiCategory,
          aiPriority: e.aiPriority,
          aiSummary: e.aiSummary,
          aiNeedsReply: e.aiNeedsReply,
          snippet: e.snippet
        }))
        this.recordLog('search_emails', `搜索 "${args.query || '*'}"，命中 ${slim.length} 封`)
        return {
          content: [{ type: 'text', text: JSON.stringify(slim, null, 2) }]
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
                  subject: email.subject,
                  from: `${email.fromName} <${email.fromAddress}>`,
                  to: email.toAddresses,
                  cc: email.ccAddresses,
                  date: email.date,
                  isRead: email.isRead,
                  isStarred: email.isStarred,
                  attachments: email.attachments,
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
        const unread = this.db.listEmails({ folder: 'inbox', unreadOnly: true, limit })
        const needsReply = this.db.listEmails({ folder: 'inbox', needsReply: true, limit: 10 })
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

    mcp.tool(
      'create_draft',
      'Create a safe email draft stored locally in 喵邮 (MiaoMail) for the user to review before sending.',
      {
        accountId: z.string().optional().describe('Target account ID; defaults to the first configured account'),
        to: z.string().describe('Recipient email address(es)'),
        cc: z.string().optional().default(''),
        subject: z.string(),
        body: z.string(),
        inReplyToEmailId: z.string().optional()
      },
      async (args) => {
        const accountId = args.accountId || this.db.listAccounts()[0]?.id
        if (!accountId) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'No email account configured in 喵邮 (MiaoMail).' }]
          }
        }
        const draft = this.db.saveDraft({
          accountId,
          toAddresses: args.to,
          ccAddresses: args.cc,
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
        accountId: z.string().optional(),
        to: z.string(),
        cc: z.string().optional(),
        subject: z.string(),
        body: z.string()
      },
      async (args) => {
        const cfg = this.db.getMcpConfig()
        if (!cfg.allowSendEmail) {
          this.recordLog('send_email', `拦截发件请求（未开启允许 MCP 发件）`, 'error')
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
        const accountId = args.accountId || this.db.listAccounts()[0]?.id
        if (!accountId) {
          return { isError: true, content: [{ type: 'text', text: 'No account configured' }] }
        }
        const res = await this.mail.sendEmail(
          {
            accountId,
            to: args.to,
            cc: args.cc,
            subject: args.subject,
            text: args.body
          },
          'mcp'
        )
        this.recordLog('send_email', `已发送《${args.subject}》→ ${args.to}`)
        return {
          content: [{ type: 'text', text: JSON.stringify(res) }]
        }
      }
    )

    return mcp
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
    await this.stop()

    const server = http.createServer(async (req, res) => {
      // Only allow localhost CORS / health / MCP endpoint
      res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, mcp-session-id')
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${config.port}`)

      if (urlObj.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, service: 'miaomail-mcp' }))
        return
      }

      if (urlObj.pathname !== '/mcp') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not Found' }))
        return
      }

      // Bearer token authentication
      const latestConfig = this.db.getMcpConfig()
      const authHeader = req.headers.authorization || ''
      const queryToken = urlObj.searchParams.get('token') || ''
      const providedToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : queryToken.trim()

      if (!providedToken || providedToken !== latestConfig.token) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Unauthorized: invalid MCP Bearer token' }))
        return
      }

      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Method not allowed. Use POST /mcp.' },
            id: null
          })
        )
        return
      }

      // Read JSON body
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', async () => {
        try {
          const rawBody = Buffer.concat(chunks).toString('utf8')
          const parsedBody = rawBody ? JSON.parse(rawBody) : undefined

          const mcpServer = this.createMcpServer()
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
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                error: { code: -32603, message: 'Internal MCP server error' },
                id: null
              })
            )
          }
        }
      })
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(config.port, '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })

    this.server = server
    this.running = true
    this.activePort = config.port
    return this.getStatus()
  }

  async stop(): Promise<void> {
    if (!this.server) {
      this.running = false
      return
    }
    const s = this.server
    this.server = null
    this.running = false
    await new Promise<void>((resolve) => {
      s.close(() => resolve())
    })
  }
}
