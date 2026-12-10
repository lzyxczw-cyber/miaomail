import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { app, shell } from 'electron'
import type { AgentIntegrationInfo, AgentSetupResult, AgentTarget, McpStatus } from '@shared/types'

interface AgentMeta {
  id: AgentTarget
  name: string
  transport: 'http' | 'stdio'
  configPath: string
  detectPaths: string[]
  reloadHint: string
}

function getAgentMetas(): AgentMeta[] {
  const home = os.homedir()
  return [
    {
      id: 'cursor',
      name: 'Cursor',
      transport: 'http',
      configPath: path.join(home, '.cursor', 'mcp.json'),
      detectPaths: [path.join(home, '.cursor', 'mcp.json'), path.join(home, '.cursor'), '/Applications/Cursor.app'],
      reloadHint: '请在 Cursor 设置的 MCP 面板刷新或重启 Cursor 生效。'
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      transport: 'http',
      configPath: path.join(home, '.claude.json'),
      detectPaths: [path.join(home, '.claude.json'), path.join(home, '.claude')],
      reloadHint: '新开启的 Claude Code 会话将自动加载 喵邮 MCP。'
    },
    {
      id: 'claude',
      name: 'Claude Desktop',
      transport: 'stdio',
      configPath: path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
      detectPaths: [
        path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'),
        path.join(home, 'Library', 'Application Support', 'Claude'),
        '/Applications/Claude.app'
      ],
      reloadHint: '请重启 Claude Desktop 使新配置生效（后续更换端口/Token 会自动热加载）。'
    },
    {
      id: 'codex',
      name: 'Codex',
      transport: 'http',
      configPath: path.join(home, '.codex', 'config.toml'),
      detectPaths: [
        path.join(home, '.codex', 'config.toml'),
        path.join(home, '.codex'),
        '/Applications/Codex.app'
      ],
      reloadHint: '请重启或新建 Codex 会话使 喵邮 MCP 生效。'
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      transport: 'http',
      configPath: path.join(home, '.gemini', 'antigravity', 'mcp_config.json'),
      detectPaths: [
        path.join(home, '.gemini', 'antigravity', 'mcp_config.json'),
        path.join(home, '.gemini', 'antigravity')
      ],
      reloadHint: '请在 Antigravity 中刷新 MCP Server 列表即可生效。'
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      transport: 'http',
      configPath: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      detectPaths: [
        path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
        path.join(home, '.codeium', 'windsurf'),
        '/Applications/Windsurf.app'
      ],
      reloadHint: '请在 Windsurf MCP 面板点击刷新即可生效。'
    },
    {
      id: 'workbuddy',
      name: 'WorkBuddy',
      transport: 'stdio',
      configPath: path.join(home, '.workbuddy', 'mcp.json'),
      detectPaths: [
        path.join(home, '.workbuddy', 'mcp.json'),
        path.join(home, '.workbuddy'),
        '/Applications/WorkBuddy.app'
      ],
      reloadHint: '请在 WorkBuddy 的 MCP 设置中刷新或重启 WorkBuddy 生效（后续更换端口/Token 会自动热加载）。'
    },
    {
      id: 'dsh',
      name: 'dsh (DeepSeek Harness)',
      transport: 'stdio',
      configPath: path.join(home, '.dsh', 'cordis.patch.yml'),
      detectPaths: [path.join(home, '.dsh', 'cordis.patch.yml'), path.join(home, '.dsh')],
      reloadHint: '请重启 dsh 或新开 dsh 会话使 喵邮 MCP 生效（后续更换端口/Token 会自动热加载）。'
    }
  ]
}

function findMeta(target: AgentTarget): AgentMeta {
  const meta = getAgentMetas().find((item) => item.id === target)
  if (!meta) throw new Error(`未知的客户端类型：${target}`)
  return meta
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p, constants.F_OK)
    return true
  } catch {
    return false
  }
}

async function isExecutable(p: string): Promise<boolean> {
  try {
    const info = await stat(p)
    if (!info.isFile()) return false
    await access(p, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function atomicWriteFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    await rename(tmp, filePath)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

export function getStableConnectionFilePath(): string {
  return path.join(app.getPath('userData'), 'mcp-connection.json')
}

export async function writeStableConnectionFile(status: McpStatus): Promise<string> {
  const filePath = getStableConnectionFilePath()
  await atomicWriteFile(
    filePath,
    JSON.stringify({ endpoint: status.endpointUrl, token: status.token }, null, 2) + '\n'
  )
  return filePath
}

/** 轮换 Token 后清理旧版 mcp-connections/ 目录并刷新稳定连接文件 */
export async function cleanupConnectionFiles(keepToken: string, status?: McpStatus): Promise<void> {
  if (status) {
    await writeStableConnectionFile(status).catch(() => {})
  }
  try {
    const dir = path.join(app.getPath('userData'), 'mcp-connections')
    const keep = createHash('sha256').update(keepToken).digest('hex').slice(0, 16) + '.json'
    const entries = await readdir(dir).catch(() => [] as string[])
    for (const entry of entries) {
      if (entry === keep) continue
      await unlink(path.join(dir, entry)).catch(() => {})
    }
  } catch {
    // 清理失败不影响主流程
  }
}

async function listVersionedBins(baseDir: string, suffix: string[]): Promise<string[]> {
  try {
    const entries = await readdir(baseDir)
    entries.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    return entries.map((name) => path.join(baseDir, name, ...suffix))
  } catch {
    return []
  }
}

async function resolveNodeRuntime(): Promise<{ command: string; env?: Record<string, string> }> {
  const home = os.homedir()
  const pathDirs = (process.env.PATH || '').split(':').filter(Boolean)
  const standardDirs = [
    ...pathDirs,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.volta', 'bin'),
    path.join(home, '.asdf', 'shims'),
    path.join(home, '.local', 'share', 'mise', 'shims')
  ]
  const nvmBins = await listVersionedBins(path.join(home, '.nvm', 'versions', 'node'), ['bin'])
  const fnmBins = await listVersionedBins(path.join(home, '.fnm', 'node-versions'), ['installation', 'bin'])
  const candidates = [...standardDirs, ...nvmBins, ...fnmBins].map((dir) => path.join(dir, 'node'))

  for (const candidate of candidates) {
    if (await isExecutable(candidate)) {
      return { command: candidate }
    }
  }
  return { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function readJsonConfig(filePath: string): Promise<Record<string, unknown>> {
  let raw = ''
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error(`无法读取配置文件 ${filePath}：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!raw.trim()) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`配置文件 ${path.basename(filePath)} 不是合法的 JSON 格式，请检查后再试`)
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`配置文件 ${path.basename(filePath)} 根节点必须是 JSON 对象`)
  }
  if (parsed.mcpServers !== undefined && !isPlainObject(parsed.mcpServers)) {
    throw new Error(`配置文件 ${path.basename(filePath)} 中的 mcpServers 格式无效`)
  }
  return parsed
}

function buildJsonServerEntry(
  target: Exclude<AgentTarget, 'codex' | 'dsh'>,
  status: McpStatus,
  connectionFile: string,
  nodeRuntime: { command: string; env?: Record<string, string> }
): Record<string, unknown> {
  if (target === 'cursor') {
    return {
      url: status.endpointUrl,
      headers: { Authorization: `Bearer ${status.token}` }
    }
  }
  if (target === 'claude-code') {
    return {
      type: 'http',
      url: status.endpointUrl,
      headers: { Authorization: `Bearer ${status.token}` }
    }
  }
  if (target === 'antigravity' || target === 'windsurf') {
    return {
      serverUrl: status.endpointUrl,
      headers: { Authorization: `Bearer ${status.token}` }
    }
  }
  // claude / workbuddy (stdio bridge)
  const entry: Record<string, unknown> = {
    command: nodeRuntime.command,
    args: [status.bridgeScriptPath, '--connection', connectionFile]
  }
  if (nodeRuntime.env) entry.env = nodeRuntime.env
  return entry
}

function isJsonEntryUpToDate(
  target: Exclude<AgentTarget, 'codex' | 'dsh'>,
  existing: unknown,
  status: McpStatus,
  connectionFile: string
): boolean {
  if (!isPlainObject(existing)) return false
  if (target === 'claude' || target === 'workbuddy') {
    const args = Array.isArray(existing.args) ? existing.args.map(String) : []
    return (
      typeof existing.command === 'string' &&
      existing.command.length > 0 &&
      args[0] === status.bridgeScriptPath &&
      args[1] === '--connection' &&
      args[2] === connectionFile
    )
  }
  const urlField = target === 'antigravity' || target === 'windsurf' ? 'serverUrl' : 'url'
  const headers = isPlainObject(existing.headers) ? existing.headers : null
  const auth = headers && typeof headers.Authorization === 'string' ? headers.Authorization : ''
  const expectedAuth = `Bearer ${status.token}`
  if (existing[urlField] !== status.endpointUrl || auth !== expectedAuth) return false
  if (target === 'claude-code' && existing.type !== 'http') return false
  return true
}

// ---------- Codex TOML Section Helpers ----------

function escapeTomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

function unescapeTomlString(raw: string): string {
  const trimmed = raw.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    const inner = trimmed.slice(1, -1)
    return trimmed.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner
  }
  return trimmed
}

function extractCodexSectionBounds(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((line) => /^\s*\[mcp_servers\.miaomail\]\s*(?:#.*)?$/.test(line))
  if (start === -1) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const match = lines[i].match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/)
    if (match && !match[1].trim().startsWith('mcp_servers.miaomail.')) {
      end = i
      break
    }
  }
  return { start, end }
}

function readCodexMiaoMailSection(tomlText: string): {
  configured: boolean
  url?: string
  authorization?: string
} {
  if (!tomlText.trim()) return { configured: false }
  const lines = tomlText.split(/\r?\n/)
  const bounds = extractCodexSectionBounds(lines)
  if (!bounds) return { configured: false }

  let currentSubSection = ''
  let url: string | undefined
  let authorization: string | undefined
  for (let i = bounds.start; i < bounds.end; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    const headerMatch = line.match(/^\[([^\]]+)\]$/)
    if (headerMatch) {
      currentSubSection = headerMatch[1].trim()
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+?)(?:\s+#.*)?$/)
    if (!kv) continue
    const key = kv[1]
    const val = unescapeTomlString(kv[2])
    if (currentSubSection === 'mcp_servers.miaomail' && key === 'url') {
      url = val
    } else if (currentSubSection === 'mcp_servers.miaomail.http_headers' && key === 'Authorization') {
      authorization = val
    }
  }
  return { configured: true, url, authorization }
}

function formatCodexMiaoMailSection(status: McpStatus): string {
  return [
    '[mcp_servers.miaomail]',
    `url = ${escapeTomlString(status.endpointUrl)}`,
    '',
    '[mcp_servers.miaomail.http_headers]',
    `Authorization = ${escapeTomlString(`Bearer ${status.token}`)}`
  ].join('\n')
}

function upsertCodexMiaoMailSection(tomlText: string, status: McpStatus): string {
  const newBlock = formatCodexMiaoMailSection(status)
  if (!tomlText.trim()) return newBlock + '\n'
  const lines = tomlText.split(/\r?\n/)
  const bounds = extractCodexSectionBounds(lines)
  if (bounds) {
    const before = lines.slice(0, bounds.start)
    const after = lines.slice(bounds.end)
    const combined = [...before, newBlock, ...after].join('\n').replace(/\n{3,}/g, '\n\n')
    return combined.endsWith('\n') ? combined : combined + '\n'
  }
  const base = tomlText.trimEnd()
  return `${base}\n\n${newBlock}\n`
}

function removeCodexMiaoMailSection(tomlText: string): { content: string; removed: boolean } {
  if (!tomlText.trim()) return { content: tomlText, removed: false }
  const lines = tomlText.split(/\r?\n/)
  const bounds = extractCodexSectionBounds(lines)
  if (!bounds) return { content: tomlText, removed: false }
  const before = lines.slice(0, bounds.start)
  const after = lines.slice(bounds.end)
  const merged = [...before, ...after].join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { content: merged ? merged + '\n' : '', removed: true }
}

// ---------- dsh (DeepSeek Harness) Cordis YAML Helpers ----------

const DSH_MARKER_START = '# >>> miaomail-mcp >>>'
const DSH_MARKER_END = '# <<< miaomail-mcp <<<'

function extractDshBlockBounds(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((line) => line.trim() === DSH_MARKER_START)
  if (start === -1) return null
  const relEnd = lines.slice(start + 1).findIndex((line) => line.trim() === DSH_MARKER_END)
  if (relEnd === -1) return null
  return { start, end: start + 1 + relEnd + 1 }
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    if (trimmed.startsWith('"')) {
      try {
        return String(JSON.parse(trimmed))
      } catch {
        return trimmed.slice(1, -1)
      }
    }
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function readDshMiaoMailSection(yamlText: string): {
  configured: boolean
  command?: string
  args: string[]
} {
  if (!yamlText.trim()) return { configured: false, args: [] }
  const lines = yamlText.split(/\r?\n/)
  const bounds = extractDshBlockBounds(lines)
  if (!bounds) {
    const hasManualId = /^\s*(?:-\s*)?id:\s*["']?miaomail-mcp["']?\s*$/m.test(yamlText)
    return { configured: hasManualId, args: [] }
  }

  const blockLines = lines.slice(bounds.start, bounds.end)
  let command: string | undefined
  const args: string[] = []
  let inArgs = false
  for (const rawLine of blockLines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const cmdMatch = line.match(/^command:\s*(.+)$/)
    if (cmdMatch) {
      command = unquoteYamlScalar(cmdMatch[1])
      inArgs = false
      continue
    }
    if (/^args:\s*$/.test(line)) {
      inArgs = true
      continue
    }
    if (inArgs) {
      const argMatch = line.match(/^-\s+(.+)$/)
      if (argMatch) {
        args.push(unquoteYamlScalar(argMatch[1]))
        continue
      }
      inArgs = false
    }
  }
  return { configured: true, command, args }
}

function formatDshMiaoMailSection(
  status: McpStatus,
  connectionFile: string,
  nodeRuntime: { command: string; env?: Record<string, string> }
): string {
  const lines = [
    DSH_MARKER_START,
    '- insert:',
    '    - id: miaomail-mcp',
    '      name: "@deepseek-ai/dsh-mcp-client"',
    '      config:',
    '        serverName: miaomail',
    '        transport: stdio',
    `        command: ${JSON.stringify(nodeRuntime.command)}`,
    '        args:',
    `          - ${JSON.stringify(status.bridgeScriptPath)}`,
    '          - "--connection"',
    `          - ${JSON.stringify(connectionFile)}`
  ]
  if (nodeRuntime.env && Object.keys(nodeRuntime.env).length > 0) {
    lines.push('        env:')
    for (const [k, v] of Object.entries(nodeRuntime.env)) {
      lines.push(`          ${k}: ${JSON.stringify(v)}`)
    }
  }
  lines.push(DSH_MARKER_END)
  return lines.join('\n')
}

function upsertDshMiaoMailSection(
  yamlText: string,
  status: McpStatus,
  connectionFile: string,
  nodeRuntime: { command: string; env?: Record<string, string> }
): string {
  const block = formatDshMiaoMailSection(status, connectionFile, nodeRuntime)
  if (!yamlText.trim()) return block + '\n'
  const lines = yamlText.split(/\r?\n/)
  const bounds = extractDshBlockBounds(lines)
  if (bounds) {
    const before = lines.slice(0, bounds.start)
    const after = lines.slice(bounds.end)
    const combined = [...before, block, ...after].join('\n').replace(/\n{3,}/g, '\n\n')
    return combined.endsWith('\n') ? combined : combined + '\n'
  }
  return `${yamlText.trimEnd()}\n\n${block}\n`
}

function removeDshMiaoMailSection(yamlText: string): { content: string; removed: boolean } {
  if (!yamlText.trim()) return { content: yamlText, removed: false }
  const lines = yamlText.split(/\r?\n/)
  const bounds = extractDshBlockBounds(lines)
  if (!bounds) return { content: yamlText, removed: false }
  const before = lines.slice(0, bounds.start)
  const after = lines.slice(bounds.end)
  const merged = [...before, ...after].join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return { content: merged ? merged + '\n' : '', removed: true }
}

// ---------- Public Service API ----------

export async function listAgentIntegrations(status: McpStatus): Promise<AgentIntegrationInfo[]> {
  const metas = getAgentMetas()
  const connectionFile = getStableConnectionFilePath()
  const connectionReady = await pathExists(connectionFile)
  const results: AgentIntegrationInfo[] = []

  for (const meta of metas) {
    const detected = (await Promise.all(meta.detectPaths.map((p) => pathExists(p)))).some(Boolean)
    let configured = false
    let needsUpdate = false

    if (meta.id === 'codex') {
      try {
        const raw = await readFile(meta.configPath, 'utf8')
        const parsed = readCodexMiaoMailSection(raw)
        configured = parsed.configured
        if (configured) {
          needsUpdate =
            parsed.url !== status.endpointUrl || parsed.authorization !== `Bearer ${status.token}`
        }
      } catch {
        configured = false
      }
    } else if (meta.id === 'dsh') {
      try {
        const raw = await readFile(meta.configPath, 'utf8')
        const parsed = readDshMiaoMailSection(raw)
        configured = parsed.configured
        if (configured) {
          const upToDate =
            Boolean(parsed.command) &&
            parsed.args[0] === status.bridgeScriptPath &&
            parsed.args[1] === '--connection' &&
            parsed.args[2] === connectionFile
          needsUpdate = !upToDate || !connectionReady
        }
      } catch {
        configured = false
      }
    } else {
      try {
        const cfg = await readJsonConfig(meta.configPath)
        const servers = isPlainObject(cfg.mcpServers) ? cfg.mcpServers : {}
        const entry = servers.miaomail
        configured = entry !== undefined
        if (configured) {
          const upToDate = isJsonEntryUpToDate(meta.id, entry, status, connectionFile)
          needsUpdate = !upToDate || ((meta.id === 'claude' || meta.id === 'workbuddy') && !connectionReady)
        }
      } catch {
        configured = false
      }
    }

    results.push({
      id: meta.id,
      name: meta.name,
      transport: meta.transport,
      configPath: meta.configPath,
      detected: detected || configured,
      configured,
      needsUpdate,
      reloadHint: meta.reloadHint
    })
  }

  results.sort((a, b) => {
    const score = (item: AgentIntegrationInfo) => (item.configured ? 2 : item.detected ? 1 : 0)
    return score(b) - score(a)
  })
  return results
}

export async function installAgent(status: McpStatus, target: AgentTarget): Promise<AgentSetupResult> {
  const meta = findMeta(target)
  const connectionFile = await writeStableConnectionFile(status)

  if (target === 'codex') {
    let existing = ''
    try {
      existing = await readFile(meta.configPath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error(`无法读取 ${meta.configPath}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const nextToml = upsertCodexMiaoMailSection(existing, status)
    await atomicWriteFile(meta.configPath, nextToml)
  } else if (target === 'dsh') {
    let existing = ''
    try {
      existing = await readFile(meta.configPath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error(`无法读取 ${meta.configPath}：${err instanceof Error ? err.message : String(err)}`)
      }
    }
    const nodeRuntime = await resolveNodeRuntime()
    const nextYaml = upsertDshMiaoMailSection(existing, status, connectionFile, nodeRuntime)
    await atomicWriteFile(meta.configPath, nextYaml)
  } else {
    const cfg = await readJsonConfig(meta.configPath)
    const nodeRuntime = target === 'claude' || target === 'workbuddy' ? await resolveNodeRuntime() : { command: 'node' }
    const existingServers = isPlainObject(cfg.mcpServers) ? cfg.mcpServers : {}
    const nextConfig: Record<string, unknown> = {
      ...cfg,
      mcpServers: {
        ...existingServers,
        miaomail: buildJsonServerEntry(target, status, connectionFile, nodeRuntime)
      }
    }
    await atomicWriteFile(meta.configPath, JSON.stringify(nextConfig, null, 2) + '\n')
  }

  const runningTip = status.running ? '' : '（提示：本地 MCP 服务当前未启动，请先点击「启动服务」）'
  return {
    ok: true,
    target,
    configPath: meta.configPath,
    message: `已写入 ${meta.name} 配置。${meta.reloadHint}${runningTip}`
  }
}

export async function uninstallAgent(target: AgentTarget): Promise<AgentSetupResult> {
  const meta = findMeta(target)
  if (target === 'codex') {
    try {
      const existing = await readFile(meta.configPath, 'utf8')
      const { content, removed } = removeCodexMiaoMailSection(existing)
      if (removed) await atomicWriteFile(meta.configPath, content)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  } else if (target === 'dsh') {
    try {
      const existing = await readFile(meta.configPath, 'utf8')
      const { content, removed } = removeDshMiaoMailSection(existing)
      if (removed) await atomicWriteFile(meta.configPath, content)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  } else {
    const cfg = await readJsonConfig(meta.configPath)
    if (isPlainObject(cfg.mcpServers) && 'miaomail' in cfg.mcpServers) {
      const nextServers = { ...cfg.mcpServers }
      delete nextServers.miaomail
      const nextConfig = { ...cfg, mcpServers: nextServers }
      await atomicWriteFile(meta.configPath, JSON.stringify(nextConfig, null, 2) + '\n')
    }
  }

  return {
    ok: true,
    target,
    configPath: meta.configPath,
    message: `已从 ${meta.name} 配置中移除 喵邮 MCP。`
  }
}

export async function syncConfiguredAgents(
  status: McpStatus
): Promise<{ updated: AgentTarget[]; failed: Array<{ target: AgentTarget; error: string }> }> {
  await writeStableConnectionFile(status).catch(() => {})
  const list = await listAgentIntegrations(status)
  const updated: AgentTarget[] = []
  const failed: Array<{ target: AgentTarget; error: string }> = []

  for (const item of list) {
    if (!item.configured || !item.needsUpdate) continue
    try {
      await installAgent(status, item.id)
      updated.push(item.id)
    } catch (err) {
      failed.push({ target: item.id, error: err instanceof Error ? err.message : String(err) })
    }
  }

  return { updated, failed }
}

export async function revealAgentConfig(target: AgentTarget): Promise<{ ok: boolean; error?: string }> {
  const meta = findMeta(target)
  if (await pathExists(meta.configPath)) {
    shell.showItemInFolder(meta.configPath)
    return { ok: true }
  }
  const parent = path.dirname(meta.configPath)
  if (await pathExists(parent)) {
    const err = await shell.openPath(parent)
    return err ? { ok: false, error: err } : { ok: true }
  }
  return { ok: false, error: `配置目录尚不存在：${meta.configPath}（点击「一键接入」时会自动创建）` }
}

function parseMcpResponseBody(contentType: string, text: string): unknown {
  if (contentType.includes('text/event-stream')) {
    const lines = text.split(/\r?\n/)
    for (const line of lines) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (!payload) continue
      return JSON.parse(payload)
    }
    throw new Error('SSE 响应中未找到有效的 JSON-RPC 数据')
  }
  return JSON.parse(text)
}

export async function testMcpConnection(
  status: McpStatus
): Promise<{ ok: boolean; toolCount?: number; error?: string }> {
  if (!status.running) {
    return { ok: false, error: '本地 MCP 服务未启动，请先点击「启动服务」' }
  }
  try {
    const response = await fetch(status.endpointUrl, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${status.token}`
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'miaomail-self-test',
        method: 'tools/list',
        params: {}
      })
    })
    const bodyText = await response.text()
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}：${bodyText.slice(0, 160)}` }
    }
    const parsed = parseMcpResponseBody(response.headers.get('content-type') || '', bodyText) as {
      result?: { tools?: unknown[] }
      error?: { message?: string }
    }
    if (parsed?.error) {
      return { ok: false, error: parsed.error.message || 'MCP 服务返回错误' }
    }
    const tools = parsed?.result?.tools
    if (!Array.isArray(tools) || tools.length === 0) {
      return { ok: false, error: 'MCP 服务未返回可用工具' }
    }
    return { ok: true, toolCount: tools.length }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
