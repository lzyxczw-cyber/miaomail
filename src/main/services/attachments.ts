import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { app } from 'electron'
import type { EmailAttachment, OutgoingAttachmentInput } from '@shared/types'

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** 一次拖拽/选择最多处理的文件数，避免一次拖入整个文件夹 */
export const MAX_ATTACHMENTS_PER_OPERATION = 30

export interface StageAttachmentsResult {
  attachments: OutgoingAttachmentInput[]
  errors: string[]
}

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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

/** 把内存里的文件写入受控暂存目录（拖拽时没有本地路径的虚拟文件走这里） */
function writeStagedAttachment(filename: string, contentType: string, content: Buffer): OutgoingAttachmentInput {
  const dir = stagingDir()
  const target = path.join(dir, crypto.randomUUID() + '__' + safeFilename(filename))
  fs.writeFileSync(target, content, { mode: 0o600 })
  return {
    id: crypto.randomUUID(),
    filename: safeFilename(filename),
    contentType: contentType || 'application/octet-stream',
    size: content.length,
    path: target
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

/**
 * 拖拽添加附件：按磁盘路径批量暂存。
 * 单个文件失败只跳过该文件，不影响同一批里的其他文件。
 */
export function stageOutgoingPaths(paths: string[]): StageAttachmentsResult {
  const attachments: OutgoingAttachmentInput[] = []
  const errors: string[] = []
  const all = Array.isArray(paths) ? paths.map((item) => String(item ?? '')) : []
  if (all.length > MAX_ATTACHMENTS_PER_OPERATION) {
    errors.push('一次最多添加 ' + MAX_ATTACHMENTS_PER_OPERATION + ' 个附件')
  }

  for (const raw of all.slice(0, MAX_ATTACHMENTS_PER_OPERATION)) {
    const sourcePath = String(raw || '').trim()
    if (!sourcePath) continue
    const label = path.basename(sourcePath) || sourcePath
    try {
      if (!path.isAbsolute(sourcePath)) {
        errors.push('「' + label + '」不是本地文件路径，无法添加')
        continue
      }
      const stat = fs.statSync(sourcePath)
      if (!stat.isFile()) {
        errors.push('「' + label + '」是文件夹，只有文件可以作为附件')
        continue
      }
      if (stat.size > MAX_ATTACHMENT_BYTES) {
        errors.push('「' + label + '」有 ' + formatBytes(stat.size) + '，超过 25 MB 上限')
        continue
      }
      attachments.push(stageOutgoingAttachment(sourcePath))
    } catch (err) {
      errors.push('「' + label + '」读取失败：' + (err instanceof Error ? err.message : String(err)))
    }
  }

  return { attachments, errors }
}

/**
 * 拖拽添加附件：文件内容以 base64 传入（从网页或照片拖出来的虚拟文件没有磁盘路径）。
 */
export function stageOutgoingBuffers(
  items: Array<{ filename?: string; contentType?: string; base64?: string }>
): StageAttachmentsResult {
  const attachments: OutgoingAttachmentInput[] = []
  const errors: string[] = []
  const all = Array.isArray(items) ? items : []
  if (all.length > MAX_ATTACHMENTS_PER_OPERATION) {
    errors.push('一次最多添加 ' + MAX_ATTACHMENTS_PER_OPERATION + ' 个附件')
  }

  for (const item of all.slice(0, MAX_ATTACHMENTS_PER_OPERATION)) {
    const filename = safeFilename(String(item?.filename || 'attachment'))
    try {
      const base64 = String(item?.base64 || '')
      if (!base64) {
        errors.push('「' + filename + '」读不到内容，请用「添加附件」按钮选择')
        continue
      }
      const content = Buffer.from(base64, 'base64')
      if (content.length > MAX_ATTACHMENT_BYTES) {
        errors.push('「' + filename + '」有 ' + formatBytes(content.length) + '，超过 25 MB 上限')
        continue
      }
      attachments.push(writeStagedAttachment(filename, String(item?.contentType || ''), content))
    } catch (err) {
      errors.push('「' + filename + '」添加失败：' + (err instanceof Error ? err.message : String(err)))
    }
  }

  return { attachments, errors }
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
