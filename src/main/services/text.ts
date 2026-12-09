import { htmlToText, decodeHtmlEntities } from '@shared/html'

export { htmlToText, decodeHtmlEntities }

export function makeSnippet(text: string, html: string, limit = 180): string {
  const source = text && text.trim() ? text : htmlToText(html)
  return source.replace(/\s+/g, ' ').trim().slice(0, limit)
}

/** 生成防御性 LIKE 模式，避免用户输入的 % 和 _ 变成通配符 */
export function toLikePattern(raw: string): string {
  const escaped = raw.replace(/[\\%_]/g, (ch) => '\\' + ch)
  return '%' + escaped + '%'
}

/** 截断过长的正文，避免单封邮件撑爆 AI 上下文与 IPC 负载 */
export function truncate(input: string, max: number): string {
  if (!input) return ''
  return input.length <= max ? input : input.slice(0, max) + '\n…（内容过长已截断）'
}
