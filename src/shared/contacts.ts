export interface ParsedAddress {
  name: string
  email: string
}

/** 与 ComposeModal 的收件人校验保持一致的邮箱格式 */
export const EMAIL_PATTERN = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/

const NAME_STRIP_RE = /[\u0000-\u001f\u007f"<>;,]/g
const EMAIL_STRIP_RE = /[\s<>]/g

/** 统一成小写，去掉尖括号与 mailto: 前缀，便于去重 */
export function normalizeEmail(value: string | null | undefined): string {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const angle = raw.match(/<([^<>]+)>/)
  const address = (angle ? angle[1] : raw).replace(EMAIL_STRIP_RE, '').replace(/^mailto:/i, '').trim()
  return address.toLowerCase()
}

export function isValidEmail(value: string | null | undefined): boolean {
  return EMAIL_PATTERN.test(String(value || '').trim())
}

/** 姓名里不能出现分隔符与尖括号，否则会把收件人字段拆坏 */
export function cleanContactName(value: string | null | undefined): string {
  return String(value || '')
    .replace(NAME_STRIP_RE, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/** 把一条收件人格式化成 "姓名 <邮箱>"；姓名不安全时只返回邮箱 */
export function formatRecipient(name: string | null | undefined, email: string): string {
  const address = String(email || '').trim()
  const clean = cleanContactName(name)
  if (!clean || !address) return address
  if (clean.toLowerCase() === address.toLowerCase()) return address
  return clean + ' <' + address + '>'
}

/**
 * 按逗号/分号拆分地址列表，但忽略引号与尖括号内的分隔符：
 * `"Doe, John" <john@example.com>, other@example.com` 只会拆成两个地址。
 */
function splitAddressTokens(raw: string): string[] {
  const tokens: string[] = []
  let current = ''
  let inQuote = false
  let inAngle = false
  for (const char of raw) {
    if (char === '"') {
      inQuote = !inQuote
      current += char
      continue
    }
    if (!inQuote && char === '<') inAngle = true
    else if (!inQuote && char === '>') inAngle = false
    if ((char === ',' || char === ';') && !inQuote && !inAngle) {
      tokens.push(current)
      current = ''
      continue
    }
    current += char
  }
  tokens.push(current)
  return tokens
}

/** 解析一个地址 token；格式不正确时返回 null */
export function parseAddressToken(token: string | null | undefined): ParsedAddress | null {
  let text = String(token || '').trim().replace(/^[\s,;]+|[\s,;]+$/g, '')
  if (!text) return null

  let name = ''
  let email = ''
  const angle = text.match(/^([\s\S]*)<([^<>]+)>\s*$/)
  if (angle) {
    name = angle[1].trim().replace(/^["']|["']$/g, '').trim()
    email = angle[2]
  } else {
    // 没有尖括号时只接受纯地址：带空格/尖括号的 token 不是合法收件人
    if (/[\s<>]/.test(text)) return null
    email = text
  }

  email = email.replace(/^mailto:/i, '').trim().toLowerCase()
  if (!isValidEmail(email)) return null

  return {
    name: cleanContactName(name),
    email: email.toLowerCase()
  }
}

/** 解析 "姓名 <邮箱>, 邮箱2" 形式的地址串，按邮箱去重、保留首次出现的姓名 */
export function parseAddressList(raw: string | null | undefined): ParsedAddress[] {
  const text = String(raw || '')
  if (!text.trim()) return []
  const seen = new Set<string>()
  const result: ParsedAddress[] = []
  for (const token of splitAddressTokens(text)) {
    const parsed = parseAddressToken(token)
    if (!parsed) continue
    if (seen.has(parsed.email)) continue
    seen.add(parsed.email)
    result.push(parsed)
  }
  return result
}

/** 地址串里的邮箱列表（小写、去重） */
export function addressListEmails(raw: string | null | undefined): string[] {
  return parseAddressList(raw).map((item) => item.email)
}
