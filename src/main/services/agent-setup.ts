import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { app, BrowserWindow, clipboard, ShareMenu } from 'electron'
import type { McpStatus } from '@shared/types'

const run = promisify(execFile)
const names = { codex: 'Codex', cursor: 'Cursor', claude: 'Claude Desktop' } as const
export type AgentTarget = keyof typeof names
export type SetupAction = 'install' | 'share' | 'copy'

async function executable(name: string, extras: string[] = []) {
  const candidates = [...(process.env.PATH || '').split(':').filter(Boolean), '/opt/homebrew/bin', '/usr/local/bin']
    .map(dir => path.join(dir, name)).concat(extras)
  for (const file of candidates) {
    try { await access(file, constants.X_OK); return file } catch { /* try the next location */ }
  }
  throw new Error(`未找到 ${name}，请先安装后重试`)
}

/** 轮换 Token 后清理旧的连接文件，避免旧凭据长期残留 */
export async function cleanupConnectionFiles(keepToken: string) {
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

export async function configureAgent(status: McpStatus, target: AgentTarget, action: SetupAction, window: BrowserWindow | null) {
  if (!Object.hasOwn(names, target) || !['install', 'share', 'copy'].includes(action)) throw new Error('无效的配置操作')
  if (!status.running) throw new Error('请先启动 MCP 服务')
  const node = await executable('node')
  const script = path.join(path.dirname(status.bridgeScriptPath), 'configure-agent.mjs')
  const dir = path.join(app.getPath('userData'), 'mcp-connections')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const id = createHash('sha256').update(status.token).digest('hex').slice(0, 16)
  const file = path.join(dir, id + '.json')
  const temp = path.join(dir, randomUUID())
  try {
    await writeFile(temp, JSON.stringify({ endpoint: status.endpointUrl, token: status.token }), { mode: 0o600, flag: 'wx' })
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
  const args = [script, target, file]
  if (action === 'install') {
    const env = { ...process.env }
    if (target === 'codex') {
      env.MAIL_AGENT_CODEX_BIN = await executable('codex', [
        '/Applications/Codex.app/Contents/Resources/codex',
        '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
      ])
    }
    await run(node, args, { env, timeout: 20000 })
    return
  }
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
  const command = [node, ...args].map(quote).join(' ')
  const prompt = `请在这台 Mac 上为 ${names[target]} 配置 喵邮 MCP。执行以下安装命令，然后告诉我结果。\n\n${command}`
  if (action === 'copy') clipboard.writeText(prompt)
  else new ShareMenu({ texts: [prompt] }).popup({ window: window ?? undefined })
}
