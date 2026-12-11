import type { HtmlTranslationCache, HtmlTranslationSegment, TranslateTargetLang } from '@shared/types'

/**
 * 在 HTML 内部翻译：把邮件正文拆成若干片段送翻译，再把译文精确写回原来的文本节点。
 *
 * 关键点：
 * - 只替换文本节点内容，绝不动标签、属性、内联样式，所以邮件排版完全不变；
 * - 同一句被 <b>/<a>/<span> 等内联标签切开时，用 [[n]] 标记表示切分点，
 *   模型整句翻译后按标记回填，既保证句子通顺又保住加粗/链接/颜色；
 * - 片段编号只由文档顺序决定，同一份 HTML 反复分段结果完全一致，因此缓存只需要存译文。
 */

/** 分段算法版本；改动分段逻辑时递增，旧缓存自动失效 */
export const HTML_TRANSLATE_VERSION = 1

/** 单封邮件最多翻译的正文原文字数（与纯文本翻译保持一致） */
export const MAX_HTML_TRANSLATE_CHARS = 12_000
/** 单封邮件最多拆出的片段数，避免 Newsletter 产生上百次模型请求 */
export const MAX_HTML_TRANSLATE_UNITS = 320
/** 单条片段最多 4000 字，再长就保留原文，避免撑爆单条请求 */
const MAX_UNIT_CHARS = 4000
const MAX_CONTEXT_CHARS = 1200

const SEGMENT_MARKER_RE = /\[\[(\d+)\]\]/g

/** 各种空白字符：普通空格、换行、制表符、不换行空格与全角空格 */
const WS_CHARS = '\\t\\n\\r\\f\\v \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'
const LEADING_WS_RE = new RegExp('^[' + WS_CHARS + ']*')
const TRAILING_WS_RE = new RegExp('[' + WS_CHARS + ']*$')
const COLLAPSE_WS_RE = new RegExp('[' + WS_CHARS + ']+', 'g')
const TRIM_LEADING_WS_RE = new RegExp('^[' + WS_CHARS + ']+')
const TRIM_TRAILING_WS_RE = new RegExp('[' + WS_CHARS + ']+$')

/** 这些语言的译文用空格分词；中日文不用，韩文用 */
const SPACE_DELIMITED_TARGETS = new Set<TranslateTargetLang>(['en', 'ko', 'fr', 'de', 'es'])
/** 中日文相邻文字之间不应保留原文空格 */
const NO_SPACE_BETWEEN_CJK = new Set<TranslateTargetLang>(['zh-CN', 'zh-TW', 'ja'])

/** CJK 字符（含标点、假名、谚文），用于判断中日韩相邻文字之间是否还需要空格 */
const CJK_CHAR_RE = /[\u1100-\u11ff\u2e80-\u2eff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/


/** 这些标签里的内容不翻译（脚本、样式、代码、矢量图等） */
const SKIP_TAGS = new Set([
  'script',
  'style',
  'head',
  'title',
  'noscript',
  'template',
  'svg',
  'math',
  'code',
  'pre',
  'kbd',
  'samp',
  'var',
  'textarea',
  'select',
  'option'
])

/** 块级标签：界定「一段话」的边界；不在表里的标签都当作内联标签，不切段 */
const BLOCK_TAGS = new Set([
  'html',
  'body',
  'address',
  'article',
  'aside',
  'blockquote',
  'caption',
  'center',
  'dd',
  'details',
  'dialog',
  'dir',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'menu',
  'nav',
  'ol',
  'p',
  'section',
  'summary',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'tr',
  'ul'
])

const CJK_LANGS = new Set<TranslateTargetLang>(['zh-CN', 'zh-TW', 'ja', 'ko'])
const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g
const KANA_RE = /[\u3040-\u30ff]/g
const HANGUL_RE = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/g
const LETTER_RE = /\p{L}/u

interface TextPart {
  kind: 'text'
  node: Text
  /** 原文留在文本节点两端的空白，回填时保留，避免中英文混排时单词粘连 */
  leading: string
  trailing: string
}

interface AttributePart {
  kind: 'attr'
  element: Element
  attribute: string
}

type UnitPart = TextPart | AttributePart

interface TranslationUnit {
  id: number
  /** 该片段所属的块级容器；对照模式的原文注释插在它下面，不碰内联标签 */
  container: Element
  /** 片段最后一个节点：用它定位内联内容在容器里的顶层节点，把原文注释插在紧后面 */
  anchor: Node
  parts: UnitPart[]
  source: string
  originText: string
}

export interface HtmlTranslationPlanSegment {
  id: number
  source: string
}

export interface HtmlTranslationPlan {
  /** 正文指纹；正文或净化规则变化后缓存自动失效 */
  bodyHash: string
  segments: HtmlTranslationPlanSegment[]
  /** 无需翻译（本来就是目标语言 / 纯数字符号）的片段数 */
  skipped: number
  /** 正文过长，只翻译了前 12,000 字 */
  truncated: boolean
  totalChars: number
  /** 给模型参考的上下文（正文开头） */
  context: string
}

export interface HtmlTranslationApplyResult {
  html: string
  /** 成功回填的片段数 */
  applied: number
  /** 译文标记对不上、保留原文的片段数 */
  failed: number
  total: number
}

export interface TranslationBatch {
  segments: Array<{ id: number; text: string }>
}

interface WalkState {
  units: TranslationUnit[]
  skipped: number
  truncated: boolean
  totalChars: number
  nextId: number
  targetLang: TranslateTargetLang
  contextParts: string[]
  contextChars: number
}

function parseDocument(docHtml: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(docHtml || '', 'text/html')
    return doc && doc.body ? doc : null
  } catch {
    return null
  }
}

function serializeDocument(doc: Document): string {
  const markup = doc.documentElement ? doc.documentElement.outerHTML : ''
  return '<!doctype html>' + markup
}

/** 稳定、低成本的内容指纹（FNV-1a + 长度），用于判断缓存是否对应当前正文 */
export function hashHtml(input: string): string {
  let hash = 0x811c9dc5
  const text = input || ''
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0') + ':' + text.length.toString(16)
}

/** 折叠空白；HTML 渲染时连续空白本来也只显示一个空格 */
function collapseWhitespace(input: string): string {
  return (input || '').replace(COLLAPSE_WS_RE, ' ')
}

function isSkippedElement(element: Element): boolean {
  const tag = element.tagName.toLowerCase()
  if (SKIP_TAGS.has(tag)) return true
  if (element.hasAttribute('data-mm-no-translate')) return true
  return element.getAttribute('aria-hidden') === 'true'
}

/** 判断一段文字是否值得送去翻译（纯数字/URL/已是目标语言返回 false） */
export function shouldTranslateText(raw: string, targetLang: TranslateTargetLang): boolean {
  return !shouldSkipText(raw, targetLang)
}

/** 判断一段文字是否根本不需要翻译 */
function shouldSkipText(raw: string, targetLang: TranslateTargetLang): boolean {
  const text = collapseWhitespace(raw).trim()
  if (!text) return true
  // 纯数字、符号、表情、URL、邮箱、验证码：没有可翻译的自然语言
  if (!LETTER_RE.test(text)) return true
  if (text.length < 2) return true
  if (/^(?:https?:\/\/|www\.|mailto:)\S+$/i.test(text)) return true
  if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(text)) return true
  // 目标语言是中日韩时，用字符集判断是否已经是目标语言
  if (CJK_LANGS.has(targetLang)) {
    const compact = text.replace(/\s+/g, '')
    if (!compact) return true
    const han = (compact.match(HAN_RE) || []).length
    const kana = (compact.match(KANA_RE) || []).length
    const hangul = (compact.match(HANGUL_RE) || []).length
    const ratio = (count: number): number => count / compact.length
    if ((targetLang === 'zh-CN' || targetLang === 'zh-TW') && kana === 0 && ratio(han) >= 0.5) return true
    if (targetLang === 'ja' && ratio(kana) >= 0.2) return true
    if (targetLang === 'ko' && ratio(hangul) >= 0.3) return true
  }
  return false
}

function collectTextNodes(nodes: Node[], out: Text[]): void {
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push(node as Text)
      continue
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue
    const element = node as Element
    if (isSkippedElement(element)) continue
    if (BLOCK_TAGS.has(element.tagName.toLowerCase())) continue
    for (const child of Array.from(element.childNodes)) collectTextNodes([child], out)
  }
}

function createTextUnit(runNodes: Node[], state: WalkState, container: Element): TranslationUnit | null {
  const textNodes: Text[] = []
  collectTextNodes(runNodes, textNodes)
  if (textNodes.length === 0) return null

  const parts: TextPart[] = []
  const chunks: string[] = []
  for (const node of textNodes) {
    const data = node.nodeValue || ''
    const trimmed = collapseWhitespace(data).trim()
    if (!trimmed) continue
    const leading = data.match(LEADING_WS_RE)
    const trailing = data.match(TRAILING_WS_RE)
    parts.push({
      kind: 'text',
      node,
      leading: leading ? leading[0] : '',
      trailing: trailing ? trailing[0] : ''
    })
    chunks.push(trimmed)
  }
  if (parts.length === 0) return null

  const merged = chunks.join(' ')
  if (shouldSkipText(merged, state.targetLang)) {
    state.skipped += 1
    return null
  }

  const source =
    parts.length === 1
      ? chunks[0]
      : chunks.map((chunk, index) => (index === 0 ? chunk : '[[' + index + ']]' + chunk)).join('')
  if (source.length > MAX_UNIT_CHARS) return null
  if (
    state.totalChars + source.length > MAX_HTML_TRANSLATE_CHARS ||
    state.units.length >= MAX_HTML_TRANSLATE_UNITS
  ) {
    state.truncated = true
    return null
  }
  if (state.contextChars < MAX_CONTEXT_CHARS) {
    state.contextParts.push(merged)
    state.contextChars += merged.length + 1
  }

  const id = state.nextId++
  state.totalChars += source.length
  return {
    id,
    container,
    anchor: runNodes[runNodes.length - 1],
    parts,
    source,
    originText: merged
  }
}

function createAttributeUnit(
  element: Element,
  attribute: string,
  state: WalkState
): TranslationUnit | null {
  const value = collapseWhitespace(element.getAttribute(attribute) || '').trim()
  if (!value) return null
  if (shouldSkipText(value, state.targetLang)) {
    state.skipped += 1
    return null
  }
  if (
    state.totalChars + value.length > MAX_HTML_TRANSLATE_CHARS ||
    state.units.length >= MAX_HTML_TRANSLATE_UNITS
  ) {
    state.truncated = true
    return null
  }
  const id = state.nextId++
  state.totalChars += value.length
  return {
    id,
    container: element,
    anchor: element,
    parts: [{ kind: 'attr', element, attribute }],
    source: value,
    originText: value
  }
}

/** 遍历一个块级容器：内联内容聚成一段，块级子元素递归处理 */
function walkBlock(root: Element, state: WalkState): void {
  let run: Node[] = []
  const flush = (): void => {
    if (run.length === 0) return
    const unit = createTextUnit(run, state, root)
    if (unit) state.units.push(unit)
    run = []
  }

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE) {
      const element = child as Element
      if (isSkippedElement(element)) {
        flush()
        continue
      }
      const tag = element.tagName.toLowerCase()
      if ((tag === 'img' || tag === 'area') && element.hasAttribute('alt')) {
        flush()
        const unit = createAttributeUnit(element, 'alt', state)
        if (unit) state.units.push(unit)
        continue
      }
      if (BLOCK_TAGS.has(tag)) {
        flush()
        walkBlock(element, state)
        continue
      }
      run.push(element)
      continue
    }
    if (child.nodeType === Node.TEXT_NODE) run.push(child)
  }
  flush()
}

function collectUnits(doc: Document, targetLang: TranslateTargetLang): WalkState {
  const state: WalkState = {
    units: [],
    skipped: 0,
    truncated: false,
    totalChars: 0,
    nextId: 1,
    targetLang,
    contextParts: [],
    contextChars: 0
  }
  if (doc.body) walkBlock(doc.body, state)
  return state
}

/** 拆分正文，得到要送给模型翻译的片段（纯函数，同一份 HTML 结果完全一致） */
export function planDocumentTranslation(
  docHtml: string,
  targetLang: TranslateTargetLang
): HtmlTranslationPlan {
  const doc = parseDocument(docHtml)
  if (!doc || !doc.body) {
    return { bodyHash: '', segments: [], skipped: 0, truncated: false, totalChars: 0, context: '' }
  }
  const bodyHash = hashHtml(doc.body.innerHTML)
  const state = collectUnits(doc, targetLang)
  return {
    bodyHash,
    segments: state.units.map((unit) => ({ id: unit.id, source: unit.source })),
    skipped: state.skipped,
    truncated: state.truncated,
    totalChars: state.totalChars,
    context: collapseWhitespace(state.contextParts.join(' ')).trim().slice(0, MAX_CONTEXT_CHARS)
  }
}

/** 把译文拆回各个文本节点；标记数量/编号对不上时返回 null，调用方保留原文 */
function splitTranslatedParts(translated: string, parts: number): string[] | null {
  const text = translated || ''
  if (parts <= 1) {
    const single = collapseWhitespace(text).trim()
    return single ? [single] : null
  }
  const matches = Array.from(text.matchAll(SEGMENT_MARKER_RE))
  if (matches.length !== parts - 1) return null

  const pieces: string[] = []
  let cursor = 0
  for (const match of matches) {
    const index = match.index ?? 0
    pieces.push(text.slice(cursor, index))
    cursor = index + match[0].length
  }
  pieces.push(text.slice(cursor))

  const markerNumbers = matches.map((match) => Number(match[1]))
  const seen = new Set<number>()
  for (const marker of markerNumbers) {
    if (!Number.isInteger(marker) || marker < 1 || marker > parts - 1 || seen.has(marker)) return null
    seen.add(marker)
  }

  const pieceToPart: number[] = []
  pieceToPart[0] = markerNumbers[0] - 1
  for (let index = 1; index <= parts - 2; index++) pieceToPart[index] = markerNumbers[index - 1]
  pieceToPart[parts - 1] = markerNumbers[parts - 2]

  const result = new Array<string>(parts).fill('')
  const claimed = new Set<number>()
  for (let index = 0; index < pieces.length; index++) {
    const partIndex = pieceToPart[index]
    if (partIndex === undefined || partIndex < 0 || partIndex >= parts || claimed.has(partIndex)) return null
    claimed.add(partIndex)
    result[partIndex] = pieces[index]
  }
  if (claimed.size !== parts) return null
  return result
}

/**
 * 中日韩译文里，原文英文词间带的空格不应该留在汉字之间。
 * 只有当切口两侧都是 CJK 字符时才去掉边界空白；CJK 与拉丁字母之间保留空格，
 * 这样「使用 HTML 标记」不会粘成「使用HTML标记」。
 */
function isCjkBoundary(char: string): boolean {
  return Boolean(char) && CJK_CHAR_RE.test(char)
}

const ALNUM_CHAR_RE = /[\p{L}\p{N}]/u
/** 这些符号后面接单词时应该有一个空格（英文逗号、句号等） */
const SPACE_NEEDED_AFTER_RE = /[,.;:!?%)\]}\u2019\u201d'"》」』】]$/
/** 这些符号前面不应该加空格 */
const NO_SPACE_BEFORE_RE = /^[,.;:!?%)\]}\u2019\u201d'"，。；：！？、》」』】]/
/** 这些符号后面不应该加空格 */
const NO_SPACE_AFTER_RE = /[(\[{\u2018\u201c'"《「『【]$/
const OPENING_CHAR_RE = /^[(\[{\u2018\u201c'"《「『【]/

/**
 * 原文没有空格、译文又需要分词时（中文/日文翻成英文），
 * 在相邻单词或标点边界补一个空格，避免出现 "Yourordershipshipped" 这样的粘连。
 */
function needsWordSpace(left: string, right: string): boolean {
  if (!left || !right) return false
  if (/\s$/.test(left) || /^\s/.test(right)) return false
  if (NO_SPACE_BEFORE_RE.test(right)) return false
  if (NO_SPACE_AFTER_RE.test(left)) return false
  const last = left.slice(-1)
  const first = right.slice(0, 1)
  if (ALNUM_CHAR_RE.test(last) && ALNUM_CHAR_RE.test(first)) return true
  if (SPACE_NEEDED_AFTER_RE.test(left) && ALNUM_CHAR_RE.test(first)) return true
  if (ALNUM_CHAR_RE.test(last) && OPENING_CHAR_RE.test(first)) return true
  return false
}

/** 回填单个片段；返回 false 表示这条译文不可用，保留原文 */
function applyUnit(unit: TranslationUnit, translated: string, targetLang: TranslateTargetLang): boolean {
  const pieces = splitTranslatedParts(translated, unit.parts.length)
  if (!pieces) return false

  if (unit.parts.length === 1 && unit.parts[0].kind === 'attr') {
    const part = unit.parts[0]
    const value = collapseWhitespace(pieces[0]).trim()
    if (value) part.element.setAttribute(part.attribute, value)
    return true
  }

  const values: string[] = new Array<string>(unit.parts.length).fill('')
  for (let index = 0; index < unit.parts.length; index++) {
    const part = unit.parts[index]
    if (part.kind !== 'text') continue
    const text = collapseWhitespace(pieces[index]).trim()
    // 模型偶尔会吞掉纯符号片段，这时保留原文，比整段放弃翻译更自然
    if (!text) continue
    // 两侧空白优先沿用原文；原文没有而译文自带空格时补一个，避免中英文混排粘连
    const rawPiece = pieces[index]
    const leading = part.leading ? part.leading : /^\s/.test(rawPiece) ? ' ' : ''
    const trailing = part.trailing ? part.trailing : /\s$/.test(rawPiece) ? ' ' : ''
    values[index] = leading + text + trailing
  }

  for (let index = 0; index + 1 < values.length; index++) {
    const left = values[index]
    const right = values[index + 1]
    if (!left || !right) continue
    if (NO_SPACE_BETWEEN_CJK.has(targetLang)) {
      const leftTrimmed = left.replace(TRIM_TRAILING_WS_RE, '')
      const rightTrimmed = right.replace(TRIM_LEADING_WS_RE, '')
      if (!leftTrimmed || !rightTrimmed) continue
      if (isCjkBoundary(leftTrimmed.slice(-1)) && isCjkBoundary(rightTrimmed.slice(0, 1))) {
        values[index] = leftTrimmed
        values[index + 1] = rightTrimmed
      }
      continue
    }
    if (SPACE_DELIMITED_TARGETS.has(targetLang) && needsWordSpace(left, right)) {
      values[index + 1] = ' ' + right
    }
  }

  for (let index = 0; index < unit.parts.length; index++) {
    if (!values[index]) continue
    const part = unit.parts[index]
    if (part.kind !== 'text') continue
    part.node.nodeValue = values[index]
  }
  return true
}

/** 段落/标题不能包含块级元素，原文注释要放到它们外侧 */
const PARAGRAPH_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

/** 可以安全容纳块级注释的容器；表格行、列表等不在其中，宁可不加注释也不破坏排版 */
const FLOW_CONTAINER_TAGS = new Set([
  'body',
  'div',
  'td',
  'th',
  'li',
  'dd',
  'dt',
  'blockquote',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'form',
  'fieldset',
  'center',
  'details',
  'dialog',
  'address',
  'caption'
])

/**
 * 对照模式：把原文以淡色小字追加到译文片段下方。
 * 插入点选在块级容器上而不是锚点父节点，避免把 <div> 塞进 <a>/<b> 里导致浏览器重排邮件。
 */
function appendSourceNote(doc: Document, unit: TranslationUnit): void {
  const container = unit.container
  if (!container || !container.parentNode) return
  const tag = container.tagName.toLowerCase()
  const note = doc.createElement('div')
  note.className = 'mm-src'
  note.setAttribute('data-mm-source-note', '1')
  note.textContent = unit.originText
  if (PARAGRAPH_TAGS.has(tag)) {
    container.parentNode.insertBefore(note, container.nextSibling)
    return
  }
  if (!FLOW_CONTAINER_TAGS.has(tag)) return
  // 找到锚点在容器下的顶层节点，把注释插在它后面：紧贴译文段落，又不会塞进 <a>/<b> 里
  if (container.contains(unit.anchor)) {
    let node: Node | null = unit.anchor
    while (node && node.parentNode !== container) node = node.parentNode
    if (node && node.parentNode === container) {
      container.insertBefore(note, node.nextSibling)
      return
    }
  }
  container.appendChild(note)
}

/**
 * 把译文回填到邮件 HTML。
 * mode = 'translated'：整体显示译文；mode = 'bilingual'：译文后跟一行淡色原文。
 */
export function applyDocumentTranslation(
  docHtml: string,
  segments: Array<Pick<HtmlTranslationSegment, 'id' | 'target'>>,
  targetLang: TranslateTargetLang,
  mode: 'translated' | 'bilingual'
): HtmlTranslationApplyResult {
  const doc = parseDocument(docHtml)
  const total = Array.isArray(segments) ? segments.length : 0
  if (!doc || !doc.body || total === 0) {
    return { html: docHtml, applied: 0, failed: 0, total }
  }
  const byId = new Map<number, string>()
  for (const segment of segments) {
    const id = Number(segment?.id)
    if (Number.isFinite(id) && typeof segment?.target === 'string' && segment.target) {
      byId.set(id, segment.target)
    }
  }
  const state = collectUnits(doc, targetLang)
  let applied = 0
  let failed = 0
  for (const unit of state.units) {
    const translated = byId.get(unit.id)
    if (!translated) continue
    if (!applyUnit(unit, translated, targetLang)) {
      failed += 1
      continue
    }
    applied += 1
    if (mode === 'bilingual' && unit.parts[0]?.kind === 'text') {
      appendSourceNote(doc, unit)
    }
  }
  return { html: serializeDocument(doc), applied, failed, total }
}

/** 按字符/条数预算把片段切成多批，控制单次模型请求的大小与等待时间 */
export function buildTranslationBatches(
  segments: HtmlTranslationPlanSegment[],
  options?: { maxSegments?: number; maxChars?: number }
): TranslationBatch[] {
  const maxSegments = Math.max(1, options?.maxSegments ?? 32)
  const maxChars = Math.max(200, options?.maxChars ?? 3000)
  const batches: TranslationBatch[] = []
  let current: TranslationBatch = { segments: [] }
  let chars = 0
  for (const segment of segments) {
    const text = segment.source
    if (!text) continue
    if (current.segments.length > 0 && (current.segments.length >= maxSegments || chars + text.length > maxChars)) {
      batches.push(current)
      current = { segments: [] }
      chars = 0
    }
    current.segments.push({ id: segment.id, text })
    chars += text.length
  }
  if (current.segments.length > 0) batches.push(current)
  return batches
}

/** 合并各批译文 */
export function mergeBatchTranscripts(
  batches: Array<Array<{ id: number; text: string }>>
): Map<number, string> {
  const merged = new Map<number, string>()
  for (const batch of batches) {
    for (const item of batch) {
      const id = Number(item?.id)
      if (!Number.isFinite(id) || typeof item?.text !== 'string' || !item.text.trim()) continue
      merged.set(id, item.text.trim())
    }
  }
  return merged
}

/** 判断缓存是否还适用于当前正文/算法版本 */
export function isCacheReusable(
  cache: HtmlTranslationCache | undefined | null,
  bodyHash: string
): cache is HtmlTranslationCache {
  if (!cache || !Array.isArray(cache.segments) || cache.segments.length === 0) return false
  if (cache.version !== HTML_TRANSLATE_VERSION) return false
  if (!bodyHash || cache.htmlHash !== bodyHash) return false
  return true
}
