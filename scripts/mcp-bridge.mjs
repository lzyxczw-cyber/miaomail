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

const connection = process.argv[2] === '--connection'
  ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : null
const endpoint =
  connection?.endpoint ||
  process.env.MIAOMAIL_MCP_URL ||
  process.env.MAIL_AGENT_MCP_URL ||
  'http://127.0.0.1:3847/mcp'
const token =
  connection?.token ||
  process.env.MIAOMAIL_MCP_TOKEN ||
  process.env.MAIL_AGENT_MCP_TOKEN ||
  ''

const rl = readline.createInterface({
  input: process.stdin,
  terminal: false
})

rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return

  let reqObj
  try {
    reqObj = JSON.parse(trimmed)
  } catch {
    return
  }

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: trimmed
    })

    const contentType = res.headers.get('content-type') || ''
    const bodyText = await res.text()

    if (!res.ok) {
      if (reqObj.id !== undefined) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: reqObj.id,
            error: {
              code: -32001,
              message: `喵邮 MCP HTTP ${res.status}: ${bodyText.slice(0, 200)}`
            }
          }) + '\n'
        )
      }
      return
    }

    if (contentType.includes('text/event-stream')) {
      for (const evtLine of bodyText.split('\n')) {
        if (evtLine.startsWith('data:')) {
          const payload = evtLine.slice(5).trim()
          if (payload) process.stdout.write(payload + '\n')
        }
      }
    } else if (bodyText.trim()) {
      process.stdout.write(bodyText.trim() + '\n')
    }
  } catch (err) {
    if (reqObj.id !== undefined) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: reqObj.id,
          error: {
            code: -32002,
            message: `Cannot reach 喵邮 at ${endpoint}. Is the 喵邮 app running? (${err.message})`
          }
        }) + '\n'
      )
    }
  }
})
