#!/usr/bin/env node
/**
 * Stdio-to-StreamableHTTP MCP Bridge for 喵邮 (MiaoMail).
 * Allows stdio-only MCP clients (e.g. Claude Desktop) to talk to the running 喵邮 desktop app.
 *
 * Environment variables:
 *   MIAOMAIL_MCP_URL   (default: http://127.0.0.1:3847/mcp; also supports legacy MAIL_AGENT_MCP_URL)
 *   MIAOMAIL_MCP_TOKEN (required: Bearer token copied from 喵邮 Settings -> MCP; also supports legacy MAIL_AGENT_MCP_TOKEN)
 */
import readline from 'readline'
import { readFileSync } from 'node:fs'

const REQUEST_TIMEOUT_MS = 120_000
const MAX_LINE_BYTES = 4 * 1024 * 1024

function readConnectionFile(file) {
  if (!file) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (err) {
    process.stderr.write('[miaomail-bridge] 无法读取连接配置 ' + file + '：' + err.message + '（将回退到环境变量）\n')
    return null
  }
}

const connectionFile = process.argv[2] === '--connection' ? process.argv[3] : ''
let cachedConnection = readConnectionFile(connectionFile)

function resolveConnection() {
  if (connectionFile) {
    const latest = readConnectionFile(connectionFile)
    if (latest) cachedConnection = latest
  }
  const endpoint =
    cachedConnection?.endpoint ||
    process.env.MIAOMAIL_MCP_URL ||
    process.env.MAIL_AGENT_MCP_URL ||
    'http://127.0.0.1:3847/mcp'
  const token =
    cachedConnection?.token ||
    process.env.MIAOMAIL_MCP_TOKEN ||
    process.env.MAIL_AGENT_MCP_TOKEN ||
    ''
  return { endpoint, token }
}

function writeLine(obj) {
  try {
    process.stdout.write(JSON.stringify(obj) + '\n')
  } catch {
    // stdout 已关闭，忽略
  }
}

async function forward(rawLine, reqObj) {
  const { endpoint, token } = resolveConnection()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('request timeout')), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: rawLine,
      signal: controller.signal
    })

    const contentType = res.headers.get('content-type') || ''
    const bodyText = await res.text()

    if (!res.ok) {
      if (reqObj.id !== undefined) {
        writeLine({
          jsonrpc: '2.0',
          id: reqObj.id,
          error: { code: -32001, message: '喵邮 MCP HTTP ' + res.status + ': ' + bodyText.slice(0, 200) }
        })
      }
      return
    }

    if (contentType.includes('text/event-stream')) {
      for (const eventLine of bodyText.split('\n')) {
        if (!eventLine.startsWith('data:')) continue
        const payload = eventLine.slice(5).trim()
        if (payload) process.stdout.write(payload + '\n')
      }
    } else if (bodyText.trim()) {
      process.stdout.write(bodyText.trim() + '\n')
    }
  } catch (err) {
    if (reqObj.id !== undefined) {
      const reason = err?.name === 'AbortError' ? '请求超时' : err.message
      writeLine({
        jsonrpc: '2.0',
        id: reqObj.id,
        error: { code: -32002, message: 'Cannot reach 喵邮 at ' + endpoint + '. Is the 喵邮 app running? (' + reason + ')' }
      })
    }
  } finally {
    clearTimeout(timer)
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false
})

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_LINE_BYTES) {
    process.stderr.write('[miaomail-bridge] 收到的消息过大，已忽略\n')
    return
  }

  let reqObj
  try {
    reqObj = JSON.parse(trimmed)
  } catch {
    return
  }

  void forward(trimmed, reqObj)
})
