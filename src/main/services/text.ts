const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '',
  zwj: '',
  shy: '',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  deg: '°',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  sect: '§',
  para: '¶',
  times: '×',
  divide: '÷',
  plusmn: '±',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  check: '✓',
  cross: '✗'
}

export function decodeHtmlEntities(input: string): string {
  if (!input) return ''
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,31});/g, (match, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named === undefined ? match : named
  })
}

const BLOCK_TAGS = [
  'address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'tr', 'ul'
]
const BLOCK_RE = new RegExp('</?(?:' + BLOCK_TAGS.join('|') + ')(?:\\s[^>]*)?/?>', 'gi')

/**
 * 把 HTML 邮件转换成可读纯文本。
 * 关键点：先整段剔除 script/style/head/title/注释，避免把 CSS/JS 当正文
 * （历史实现用正则删标签会保留 <style> 内部文本，导致 AI 与搜索拿到 CSS）。
 */
export function htmlToText(html: string): string {
  if (!html) return ''
  let out = html
  out = out.replace(/<!--[\s\S]*?-->/g, ' ')
  out = out.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, ' ')
  out = out.replace(/<(script|style|head|title|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  out = out.replace(/<(script|style|head|title|noscript|template)\b[^>]*\/?>/gi, ' ')
  out = out.replace(BLOCK_RE, '\n')
  out = out.replace(/<[^>]+>/g, ' ')
  out = decodeHtmlEntities(out)
  out = out.replace(/\u00a0/g, ' ')
  out = out.replace(/[ \t\f\v]+/g, ' ')
  out = out.replace(/ *\n */g, '\n')
  out = out.replace(/\n{3,}/g, '\n\n')
  return out.trim()
}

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
