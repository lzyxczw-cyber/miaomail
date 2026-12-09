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

/** 把 HTML 转成可读纯文本（先整段剔除 script/style，避免读到 CSS/JS） */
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

/** 纯文本转 HTML（保留换行，做转义），用于把 AI 纯文本回复塞进富文本编辑器 */
export function plainTextToHtml(text: string): string {
  if (!text) return ''
  const escaped = escapeHtml(text)
  return escaped
    .split(/\n{2,}/)
    .map((block) => '<p>' + block.replace(/\n/g, '<br>') + '</p>')
    .join('')
}

export function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** 判断 HTML 是否为空（只有空段落/空白） */
export function isHtmlEmpty(html: string): boolean {
  return htmlToText(html).trim().length === 0
}
