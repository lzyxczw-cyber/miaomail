import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { app } from 'electron'
import type { EmailAttachment, OutgoingAttachmentInput } from '@shared/types'

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

function rootDir(): string {
  const dir = path.join(app.getPath('userData'), 'attachments')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

function stagingDir(): string {
  const dir = path.join(app.getPath('userData'), 'outbox')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** 只保留安全字符，防止目录穿越与非法文件名 */
export function safeFilename(raw: string): string {
  const base = path.basename(String(raw || 'attachment'))
  const cleaned = base.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').replace(/^\.+/, '_').trim()
  return (cleaned || 'attachment').slice(0, 120)
}

function emailDir(emailId: string): string {
  const safeId = emailId.replace(/[^A-Za-z0-9._-]/g, '_')
  return path.join(rootDir(), safeId)
}

export function saveIncomingAttachment(
  emailId: string,
  index: number,
  filename: string,
  contentType: string,
  content: Buffer
): EmailAttachment | null {
  if (!content || content.length === 0) return null
  const dir = emailDir(emailId)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const id = crypto.randomUUID()
  const stored = path.join(dir, id + '__' + safeFilename(filename))
  fs.writeFileSync(stored, content, { mode: 0o600 })
  return {
    id,
    filename: String(filename || 'attachment'),
    contentType: String(contentType || 'application/octet-stream'),
    size: content.length
  }
}

/** 解析附件在磁盘上的真实路径；只允许访问附件根目录内部的文件 */
export function resolveAttachmentPath(emailId: string, attachmentId: string): string | null {
  const dir = emailDir(emailId)
  if (!fs.existsSync(dir)) return null
  const wanted = String(attachmentId || '').replace(/[^A-Za-z0-9-]/g, '')
  if (!wanted) return null
  const entries = fs.readdirSync(dir)
  const hit = entries.find((name) => name.startsWith(wanted + '__'))
  if (!hit) return null
  const full = path.join(dir, hit)
  const root = rootDir()
  const resolved = path.resolve(full)
  if (!resolved.startsWith(path.resolve(root) + path.sep)) return null
  return fs.existsSync(resolved) ? resolved : null
}

export function removeEmailAttachments(emailId: string): void {
  const dir = emailDir(emailId)
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    // ignore cleanup failures
  }
}

/** 把待发送附件复制到受控暂存目录，返回可持久化的路径 */
export function stageOutgoingAttachment(sourcePath: string): OutgoingAttachmentInput {
  const stat = fs.statSync(sourcePath)
  if (!stat.isFile()) throw new Error('只能添加文件作为附件')
  if (stat.size > MAX_ATTACHMENT_BYTES) throw new Error('附件超过 25 MB 限制')
  const dir = stagingDir()
  const target = path.join(dir, crypto.randomUUID() + '__' + safeFilename(sourcePath))
  fs.copyFileSync(sourcePath, target)
  fs.chmodSync(target, 0o600)
  return {
    id: crypto.randomUUID(),
    filename: safeFilename(sourcePath),
    contentType: guessContentType(sourcePath),
    size: stat.size,
    path: target
  }
}

export function removeStagedAttachments(attachments: OutgoingAttachmentInput[]): void {
  for (const item of attachments || []) {
    if (!item?.path) continue
    const resolved = path.resolve(item.path)
    if (!isInside(stagingDir(), resolved)) continue
    try {
      fs.rmSync(resolved, { force: true })
    } catch {
      // ignore
    }
  }
}

/** 解析真实路径，兼容 /tmp 与 /private/tmp 这类符号链接差异 */
function realPath(target: string): string {
  try {
    return fs.realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

function isInside(root: string, target: string): boolean {
  const realRoot = realPath(root)
  const realTarget = realPath(target)
  return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep)
}

export function readAttachmentForSend(attachment: OutgoingAttachmentInput): {
  filename: string
  content: Buffer
  contentType: string
} {
  const resolved = path.resolve(String(attachment.path || ''))
  if (!isInside(stagingDir(), resolved)) throw new Error('附件路径不合法')
  if (!fs.existsSync(resolved)) throw new Error('附件文件已丢失，请重新添加：' + attachment.filename)
  return {
    filename: safeFilename(attachment.filename),
    contentType: attachment.contentType || 'application/octet-stream',
    content: fs.readFileSync(resolved)
  }
}

const CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ics': 'text/calendar',
  '.eml': 'message/rfc822'
}

function guessContentType(filePath: string): string {
  return CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
}
