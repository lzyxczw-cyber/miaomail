export interface ParsedAddress {
  name: string
  email: string
}

/**
 * 把 "张三 <a@b.com>, c@d.com、e@f.com" 这类头部地址串拆成结构化地址。
 * 仅保留带 @ 的地址，其它（昵称、空串）直接丢弃。
 */
export function parseAddressList(raw: string | null | undefined): ParsedAddress[] {
  if (!raw) return []
  const seen = new Set<string>()
  const result: ParsedAddress[] = []
  for (const chunk of String(raw).split(/[,;、]/)) {
    const item = chunk.trim()
    if (!item) continue
    const angle = item.match(/^(.*?)<([^<>]+)>\s*$/)
    let name = ''
    let email = ''
    if (angle) {
      name = angle[1].replace(/^["']|["']$/g, '').trim()
      email = angle[2].trim()
    } else {
      email = item.replace(/^["']|["']$/g, '').trim()
    }
    if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(email)) continue
    const key = email.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ name, email })
  }
  return result
}

/** 展示用："张三 <a@b.com>" 或 "a@b.com" */
export function formatAddress(address: ParsedAddress): string {
  return address.name ? address.name + ' <' + address.email + '>' : address.email
}

/** 邮箱地址规范化（小写、去掉空白） */
export function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase()
}

/** 从地址串里取出纯邮箱数组 */
export function extractEmails(raw: string | null | undefined): string[] {
  return parseAddressList(raw).map((item) => item.email)
}
