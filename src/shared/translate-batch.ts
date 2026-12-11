export interface BatchTranslationInput {
  id: number
  text: string
}

const TEXT_KEYS = ['text', 'translation', 'translated', 'target', 'content', 'value'] as const

/** 模型偶尔会把 "[3] 译文" 这种编号一起塞进译文字段；只有当原文不是以同样的编号开头时才剥掉 */
function stripLabel(text: string, id: number, source: string): string {
  const sourceHasLabel = new RegExp('^[\\[【]\\s*' + id + '\\s*[\\]】]').test(source)
  if (sourceHasLabel) return text
  const stripped = text.replace(new RegExp('^[\\[【]\\s*' + id + '\\s*[\\]】]\\s*'), '')
  return stripped.trim() ? stripped : text
}

function pickText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * 容错解析模型返回的分段译文。
 * 支持 {translations:[{id,text}]}、数组、纯字符串数组、{id: 译文} 映射；
 * 当模型改写了编号时按顺序回填，绝不把译文错配到别的片段上。
 */
export function normalizeBatchTranslations(
  raw: unknown,
  requested: BatchTranslationInput[]
): BatchTranslationInput[] {
  if (requested.length === 0) return []

  let rows: unknown = raw
  if (raw && !Array.isArray(raw) && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    for (const key of ['translations', 'items', 'segments', 'results', 'data', 'list', 'output']) {
      if (Array.isArray(obj[key])) {
        rows = obj[key]
        break
      }
    }
    if (!Array.isArray(rows)) {
      const mapped = Object.entries(obj)
        .map(([key, value]) => ({ id: Number(key), text: pickText(value) }))
        .filter((item) => Number.isFinite(item.id) && item.text)
      if (mapped.length > 0) rows = mapped
    }
  }

  interface ParsedRow {
    id: number | null
    text: string
  }
  const parsed: ParsedRow[] = []
  if (Array.isArray(rows)) {
    for (const item of rows) {
      if (typeof item === 'string') {
        if (item.trim()) parsed.push({ id: null, text: item.trim() })
        continue
      }
      if (!item || typeof item !== 'object') continue
      const record = item as Record<string, unknown>
      const candidate = Number(record.id ?? record.key ?? record.index)
      const text = pickText(TEXT_KEYS.map((key) => record[key]).find((value) => typeof value === 'string' && value.trim()))
      if (!text) continue
      parsed.push({ id: Number.isFinite(candidate) ? candidate : null, text })
    }
  }

  const requestedIds = new Set(requested.map((item) => item.id))
  const byId = new Map<number, string>()

  const labelsAreTrustworthy =
    parsed.length > 0 && parsed.every((row) => row.id !== null && requestedIds.has(row.id))

  if (labelsAreTrustworthy) {
    for (const row of parsed) {
      const id = row.id as number
      if (byId.has(id)) continue
      const source = requested.find((item) => item.id === id)?.text || ''
      const text = stripLabel(row.text, id, source)
      if (text) byId.set(id, text)
    }
  } else if (parsed.length === requested.length) {
    // 模型把编号改成了 1..n 或干脆没有编号：按顺序对回原片段
    parsed.forEach((row, index) => {
      const target = requested[index]
      const text = stripLabel(row.text, target.id, target.text)
      if (text) byId.set(target.id, text)
    })
  } else {
    // 混合情况：编号可信的按编号，其余按位置补齐，避免整批作废
    parsed.forEach((row, index) => {
      const target = requested[index]
      const id = row.id !== null && requestedIds.has(row.id) ? row.id : target?.id
      if (id === undefined || byId.has(id)) return
      const source = requested.find((item) => item.id === id)?.text || ''
      const text = stripLabel(row.text, id, source)
      if (text) byId.set(id, text)
    })
  }

  return requested
    .map((item) => ({ id: item.id, text: byId.get(item.id) || '' }))
    .filter((item) => Boolean(item.text))
}

/** 从模型返回里取原邮件语言，容忍缺失或类型异常 */
export function readDetectedSourceLang(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ''
  const value = (raw as Record<string, unknown>).detectedSourceLang
  return typeof value === 'string' ? value.trim().slice(0, 40) : ''
}
