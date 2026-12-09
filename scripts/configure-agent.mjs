// Install the 喵邮 (MiaoMail) stdio bridge for a local MCP client.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [target, connection] = process.argv.slice(2)
const bridge = fileURLToPath(new URL('./mcp-bridge.mjs', import.meta.url))
const entry = { command: process.execPath, args: [bridge, '--connection', connection] }

async function install() {
  if (!connection || !path.isAbsolute(connection)) throw new Error('缺少本机连接文件')
  await readFile(connection, 'utf8')
  if (target === 'codex') {
    execFileSync(
      process.env.MIAOMAIL_CODEX_BIN || process.env.MAIL_AGENT_CODEX_BIN || 'codex',
      ['mcp', 'add', 'miaomail', '--', entry.command, ...entry.args],
      { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }
    )
    return
  }
  const configs = {
    cursor: '.cursor/mcp.json',
    claude: 'Library/Application Support/Claude/claude_desktop_config.json'
  }
  if (!Object.hasOwn(configs, target)) throw new Error('未知客户端')
  const file = path.join(homedir(), configs[target])
  let config = {}
  try {
    config = JSON.parse(await readFile(file, 'utf8'))
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error('无法读取现有客户端 JSON 配置，请检查格式')
  }
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  if (!isObject(config) || (config.mcpServers !== undefined && !isObject(config.mcpServers))) {
    throw new Error('现有 MCP 配置格式无效')
  }
  config.mcpServers = { ...config.mcpServers, miaomail: entry }
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

try {
  await install()
  console.log('喵邮 MCP 配置完成。请重新加载目标客户端。')
} catch (err) {
  console.error(err.code === 'ENOENT' && target === 'codex' ? '未找到 Codex CLI' : err.message)
  process.exitCode = 1
}
