import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  IndentIncrease,
  IndentDecrease,
  Link2,
  Table as TableIcon,
  Minus,
  Eraser,
  Undo2,
  Redo2,
  Code2,
  Eye,
  Type,
  Quote,
  Highlighter
} from 'lucide-react'
import DOMPurify from 'dompurify'

interface RichTextEditorProps {
  value: string
  onChange: (html: string) => void
  placeholder?: string
  minHeight?: number
  autoFocus?: boolean
}

const FONT_FAMILIES = [
  { label: '系统默认', value: '' },
  { label: '苹方 / PingFang', value: '-apple-system, "PingFang SC", sans-serif' },
  { label: '黑体 / SimHei', value: '"Microsoft YaHei", SimHei, sans-serif' },
  { label: '宋体 / SimSun', value: 'SimSun, "Songti SC", serif' },
  { label: '楷体 / KaiTi', value: 'KaiTi, "Kaiti SC", serif' },
  { label: 'Helvetica', value: 'Helvetica, Arial, sans-serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: '等宽 Menlo', value: 'ui-monospace, Menlo, Consolas, monospace' }
]

const FONT_SIZES = ['12px', '14px', '16px', '18px', '20px', '24px', '28px', '32px']

const BLOCK_STYLES = [
  { label: '正文', tag: 'p' },
  { label: '标题 1', tag: 'h1' },
  { label: '标题 2', tag: 'h2' },
  { label: '标题 3', tag: 'h3' },
  { label: '引用', tag: 'blockquote' },
  { label: '代码块', tag: 'pre' }
]

const COLORS = ['#111111', '#555555', '#d93025', '#e8710a', '#188038', '#1a73e8', '#9334e6', '#ffffff']

/** 选中内容包一层带样式的标签（用于精确到 px 的字号/字体） */
function wrapSelection(style: Record<string, string>): boolean {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return false
  const range = selection.getRangeAt(0)
  if (range.collapsed) return false
  const fragment = range.extractContents()
  const span = document.createElement('span')
  for (const [key, value] of Object.entries(style)) {
    span.style.setProperty(key, value)
  }
  span.appendChild(fragment)
  range.insertNode(span)
  const next = document.createRange()
  next.selectNodeContents(span)
  selection.removeAllRanges()
  selection.addRange(next)
  return true
}

function buildTableHtml(rows: number, cols: number, withHeader: boolean): string {
  const cell = (tag: string, index: number): string =>
    `<${tag} style="border:1px solid #d0d0d0;padding:6px 10px;min-width:60px;${tag === 'th' ? 'background:#f5f5f5;font-weight:600;' : ''}">${tag === 'th' ? `列 ${index + 1}` : '&nbsp;'}</${tag}>`
  const headerRow = withHeader
    ? '<thead><tr>' + Array.from({ length: cols }, (_, i) => cell('th', i)).join('') + '</tr></thead>'
    : ''
  const bodyRows = Array.from({ length: Math.max(1, rows) }, () => {
    return '<tr>' + Array.from({ length: cols }, () => cell('td', 0)).join('') + '</tr>'
  }).join('')
  return `<table style="border-collapse:collapse;width:100%;margin:10px 0;font-size:14px">${headerRow}<tbody>${bodyRows}</tbody></table><p><br></p>`
}

export const RichTextEditor: React.FC<RichTextEditorProps> = ({
  value,
  onChange,
  placeholder = '输入邮件正文…',
  minHeight = 240,
  autoFocus = false
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null)
  const lastEmitted = useRef<string>('')
  const [mode, setMode] = useState<'visual' | 'html'>('visual')
  const [htmlDraft, setHtmlDraft] = useState('')
  const [inTable, setInTable] = useState(false)
  const [showTablePicker, setShowTablePicker] = useState(false)
  const [tableRows, setTableRows] = useState(3)
  const [tableCols, setTableCols] = useState(3)
  const [tableHeader, setTableHeader] = useState(true)
  const [colorPicker, setColorPicker] = useState<null | 'fore' | 'back'>(null)

  const emit = useCallback(
    (html: string) => {
      lastEmitted.current = html
      onChange(html)
    },
    [onChange]
  )

  const readHtml = useCallback((): string => {
    const el = editorRef.current
    if (!el) return ''
    return el.innerHTML
  }, [])

  // 外部值变化时同步（避免输入过程中重置光标）
  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    // 自己刚发出的值不用回灌；但从「HTML 源码」切回可视化时编辑区会重新挂载（innerHTML 为空），
    // 这时必须把当前源码写回去
    if (value === lastEmitted.current && el.innerHTML !== '') return
    if (document.activeElement === el) return
    if (el.innerHTML !== value) el.innerHTML = value || ''
  }, [value, mode])

  // 让回车产生 <p> 而不是 <div>，发出去的 HTML 更规范
  useEffect(() => {
    try {
      document.execCommand('defaultParagraphSeparator', false, 'p')
    } catch {
      // 忽略不支持的环境
    }
    const el = editorRef.current
    if (el && value && el.innerHTML !== value) el.innerHTML = value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (autoFocus) {
      const el = editorRef.current
      if (!el) return
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  }, [autoFocus])

  const syncTableState = useCallback(() => {
    const selection = window.getSelection()
    let node: Node | null = selection?.anchorNode || null
    while (node && node !== editorRef.current) {
      if (node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'TABLE') {
        setInTable(true)
        return
      }
      node = node.parentNode
    }
    setInTable(false)
  }, [])

  // 光标移动时同步「是否在表格内」，表格工具按钮才会出现
  useEffect(() => {
    const onSelectionChange = (): void => {
      const el = editorRef.current
      if (!el) return
      const selection = window.getSelection()
      if (!selection || selection.rangeCount === 0) return
      if (!el.contains(selection.anchorNode)) return
      syncTableState()
    }
    document.addEventListener('selectionchange', onSelectionChange)
    return () => document.removeEventListener('selectionchange', onSelectionChange)
  }, [syncTableState])

  const exec = useCallback(
    (command: string, argument?: string) => {
      const el = editorRef.current
      if (!el) return
      el.focus()
      document.execCommand('styleWithCSS', false, 'true')
      document.execCommand(command, false, argument)
      emit(readHtml())
      syncTableState()
    },
    [emit, readHtml, syncTableState]
  )

  const applyStyleToSelection = useCallback(
    (style: Record<string, string>) => {
      const el = editorRef.current
      if (!el) return
      el.focus()
      if (!wrapSelection(style)) {
        // 光标未选中内容时，先插入占位文本再包裹，保证后续输入继承样式
        const styleText = Object.entries(style)
          .map(([key, value]) => `${key}:${value}`)
          .join(';')
        document.execCommand('insertHTML', false, `<span style="${styleText}">&#8203;</span>`)
      }
      emit(readHtml())
    },
    [emit, readHtml]
  )

  const insertLink = useCallback(() => {
    const raw = window.prompt('请输入链接地址（例如 https://example.com）', 'https://')
    const url = raw?.trim() || ''
    if (!url || url === 'https://') return
    const href = /^(https?:|mailto:)/i.test(url) ? url : 'https://' + url
    exec('createLink', href)
  }, [exec])

  const insertTable = useCallback(() => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    document.execCommand('insertHTML', false, buildTableHtml(Math.max(1, tableRows), Math.max(1, tableCols), tableHeader))
    emit(readHtml())
    setShowTablePicker(false)
  }, [emit, readHtml, tableCols, tableHeader, tableRows])

  /** 表格内加行/加列/删行/删列 */
  const tableAction = useCallback(
    (action: 'rowAfter' | 'colAfter' | 'rowDelete' | 'colDelete') => {
      const el = editorRef.current
      if (!el) return
      const selection = window.getSelection()
      let node: Node | null = selection?.anchorNode || null
      let cell: HTMLTableCellElement | null = null
      let row: HTMLTableRowElement | null = null
      while (node && node !== el) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const element = node as Element
          if (!cell && (element.tagName === 'TD' || element.tagName === 'TH')) cell = element as HTMLTableCellElement
          if (element.tagName === 'TR') {
            row = element as HTMLTableRowElement
            break
          }
        }
        node = node.parentNode
      }
      if (!row || !cell) return
      if (action === 'rowAfter') {
        const cells = Array.from(row.cells)
        const newRow = document.createElement('tr')
        for (let i = 0; i < cells.length; i++) {
          const td = document.createElement('td')
          td.style.cssText = 'border:1px solid #d0d0d0;padding:6px 10px;min-width:60px'
          td.innerHTML = '&nbsp;'
          newRow.appendChild(td)
        }
        row.parentNode?.insertBefore(newRow, row.nextSibling)
      } else if (action === 'rowDelete') {
        row.parentNode?.removeChild(row)
      } else if (action === 'colAfter' || action === 'colDelete') {
        const table = row.closest('table')
        const columnIndex = Array.from(row.cells).indexOf(cell)
        if (!table) return
        const rows = Array.from(table.rows)
        for (const targetRow of rows) {
          const targetCell = targetRow.cells[columnIndex]
          if (!targetCell) continue
          if (action === 'colDelete') {
            if (targetRow.cells.length > 1) targetRow.removeChild(targetCell)
          } else {
            const clone = targetCell.cloneNode(true) as HTMLTableCellElement
            clone.innerHTML = '&nbsp;'
            targetRow.insertBefore(clone, targetCell.nextSibling)
          }
        }
      }
      emit(readHtml())
    },
    [emit, readHtml]
  )

  const switchMode = useCallback(
    (next: 'visual' | 'html') => {
      if (next === 'html') {
        const html = readHtml()
        setHtmlDraft(html)
        setMode('html')
        return
      }
      const sanitized = DOMPurify.sanitize(htmlDraft, { FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'] })
      const el = editorRef.current
      if (el) el.innerHTML = sanitized
      emit(sanitized)
      setMode('visual')
    },
    [emit, htmlDraft, readHtml]
  )

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      const html = event.clipboardData.getData('text/html')
      if (!html) return
      event.preventDefault()
      const clean = DOMPurify.sanitize(html, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style', 'link', 'meta'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style']
      })
      document.execCommand('insertHTML', false, clean)
      emit(readHtml())
    },
    [emit, readHtml]
  )

  const toolbarButton = (title: string, icon: React.ReactNode, onClick: () => void, active = false) => (
    <button
      type="button"
      title={title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[var(--label-secondary)] hover:text-[var(--label)] ${
        active ? 'bg-[var(--tint-soft)] text-[var(--tint-text)]' : ''
      }`}
    >
      {icon}
    </button>
  )

  const toolbar = useMemo(() => {
    return (
      <div className="flex flex-wrap items-center gap-1 px-2 py-1.5 border-b border-[var(--separator)] bg-[var(--bg-secondary)]/60">
        {toolbarButton('撤销', <Undo2 className="w-3.5 h-3.5" />, () => exec('undo'))}
        {toolbarButton('重做', <Redo2 className="w-3.5 h-3.5" />, () => exec('redo'))}
        <span className="w-px h-4 bg-[var(--separator)] mx-0.5" />
        <select
          aria-label="字体"
          defaultValue=""
          onChange={(event) => {
            const family = event.target.value
            if (!family) return
            exec('fontName', family)
            event.target.value = ''
          }}
          className="h-7 px-1 rounded bg-[var(--bg)] border border-[var(--separator)] text-[11px]"
        >
          <option value="">字体</option>
          {FONT_FAMILIES.filter((item) => item.value).map((item) => (
            <option key={item.label} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
        <select
          aria-label="字号"
          defaultValue=""
          onChange={(event) => {
            const size = event.target.value
            if (!size) return
            applyStyleToSelection({ 'font-size': size })
            event.target.value = ''
          }}
          className="h-7 px-1 rounded bg-[var(--bg)] border border-[var(--separator)] text-[11px]"
        >
          <option value="">字号</option>
          {FONT_SIZES.map((size) => (
            <option key={size} value={size}>
              {size.replace('px', '')}
            </option>
          ))}
        </select>
        <span className="w-px h-4 bg-[var(--separator)] mx-0.5" />
        {toolbarButton('加粗 (⌘B)', <Bold className="w-3.5 h-3.5" />, () => exec('bold'))}
        {toolbarButton('斜体 (⌘I)', <Italic className="w-3.5 h-3.5" />, () => exec('italic'))}
        {toolbarButton('下划线 (⌘U)', <Underline className="w-3.5 h-3.5" />, () => exec('underline'))}
        {toolbarButton('删除线', <Strikethrough className="w-3.5 h-3.5" />, () => exec('strikeThrough'))}
        <span className="relative">
          <button
            type="button"
            title="文字颜色"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setColorPicker((prev) => (prev === 'fore' ? null : 'fore'))}
            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
          >
            <Type className="w-3.5 h-3.5" />
          </button>
          {colorPicker === 'fore' && (
            <div className="absolute z-40 top-8 left-0 p-2 rounded-lg border border-[var(--separator)] bg-[var(--bg)] shadow-xl grid grid-cols-4 gap-1 w-[108px]">
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    exec('foreColor', color)
                    setColorPicker(null)
                  }}
                  className="w-5 h-5 rounded border border-[var(--separator)]"
                  style={{ background: color }}
                  title={color}
                />
              ))}
              <input
                type="color"
                onChange={(event) => {
                  exec('foreColor', event.target.value)
                  setColorPicker(null)
                }}
                className="col-span-4 w-full h-6 rounded border border-[var(--separator)]"
              />
            </div>
          )}
        </span>
        <span className="relative">
          <button
            type="button"
            title="背景高亮"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setColorPicker((prev) => (prev === 'back' ? null : 'back'))}
            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>
          {colorPicker === 'back' && (
            <div className="absolute z-40 top-8 left-0 p-2 rounded-lg border border-[var(--separator)] bg-[var(--bg)] shadow-xl grid grid-cols-4 gap-1 w-[108px]">
              {COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    exec('hiliteColor', color)
                    setColorPicker(null)
                  }}
                  className="w-5 h-5 rounded border border-[var(--separator)]"
                  style={{ background: color }}
                  title={color}
                />
              ))}
            </div>
          )}
        </span>
        <span className="w-px h-4 bg-[var(--separator)] mx-0.5" />
        <select
          aria-label="段落样式"
          defaultValue=""
          onChange={(event) => {
            const tag = event.target.value
            if (!tag) return
            exec('formatBlock', tag === 'p' ? 'p' : '<' + tag + '>')
            event.target.value = ''
          }}
          className="h-7 px-1 rounded bg-[var(--bg)] border border-[var(--separator)] text-[11px]"
        >
          <option value="">段落</option>
          {BLOCK_STYLES.map((item) => (
            <option key={item.tag} value={item.tag}>
              {item.label}
            </option>
          ))}
        </select>
        {toolbarButton('无序列表', <List className="w-3.5 h-3.5" />, () => exec('insertUnorderedList'))}
        {toolbarButton('有序列表', <ListOrdered className="w-3.5 h-3.5" />, () => exec('insertOrderedList'))}
        {toolbarButton('引用', <Quote className="w-3.5 h-3.5" />, () => exec('formatBlock', '<blockquote>'))}
        {toolbarButton('减少缩进', <IndentDecrease className="w-3.5 h-3.5" />, () => exec('outdent'))}
        {toolbarButton('增加缩进', <IndentIncrease className="w-3.5 h-3.5" />, () => exec('indent'))}
        <span className="w-px h-4 bg-[var(--separator)] mx-0.5" />
        {toolbarButton('左对齐', <AlignLeft className="w-3.5 h-3.5" />, () => exec('justifyLeft'))}
        {toolbarButton('居中', <AlignCenter className="w-3.5 h-3.5" />, () => exec('justifyCenter'))}
        {toolbarButton('右对齐', <AlignRight className="w-3.5 h-3.5" />, () => exec('justifyRight'))}
        {toolbarButton('两端对齐', <AlignJustify className="w-3.5 h-3.5" />, () => exec('justifyFull'))}
        <span className="w-px h-4 bg-[var(--separator)] mx-0.5" />
        {toolbarButton('插入链接', <Link2 className="w-3.5 h-3.5" />, insertLink)}
        <span className="relative">
          <button
            type="button"
            title="插入表格"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setShowTablePicker((prev) => !prev)}
            className={`p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 ${
              showTablePicker ? 'bg-[var(--tint-soft)] text-[var(--tint-text)]' : 'text-[var(--label-secondary)]'
            }`}
          >
            <TableIcon className="w-3.5 h-3.5" />
          </button>
          {showTablePicker && (
            <div className="absolute z-40 top-8 left-0 p-2.5 rounded-lg border border-[var(--separator)] bg-[var(--bg)] shadow-xl w-[196px] space-y-2">
              <div className="flex items-center gap-2 text-[11px]">
                <label className="w-8">行</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={tableRows}
                  onChange={(event) => setTableRows(Number(event.target.value))}
                  className="w-14 px-1 py-0.5 rounded border border-[var(--separator)] bg-[var(--bg-secondary)]"
                />
                <label className="w-8">列</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={tableCols}
                  onChange={(event) => setTableCols(Number(event.target.value))}
                  className="w-14 px-1 py-0.5 rounded border border-[var(--separator)] bg-[var(--bg-secondary)]"
                />
              </div>
              <label className="flex items-center gap-1.5 text-[11px]">
                <input type="checkbox" checked={tableHeader} onChange={(event) => setTableHeader(event.target.checked)} />
                首行为表头
              </label>
              <button
                type="button"
                onClick={insertTable}
                className="w-full py-1 rounded bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[11px] font-medium"
              >
                插入表格
              </button>
            </div>
          )}
        </span>
        {inTable && (
          <span className="inline-flex items-center gap-0.5 px-1 rounded bg-[var(--tint-soft)]">
            {toolbarButton('下方插入行', <span className="text-[10px] px-0.5">+行</span>, () => tableAction('rowAfter'))}
            {toolbarButton('右侧插入列', <span className="text-[10px] px-0.5">+列</span>, () => tableAction('colAfter'))}
            {toolbarButton('删除当前行', <span className="text-[10px] px-0.5">-行</span>, () => tableAction('rowDelete'))}
            {toolbarButton('删除当前列', <span className="text-[10px] px-0.5">-列</span>, () => tableAction('colDelete'))}
          </span>
        )}
        {toolbarButton('分割线', <Minus className="w-3.5 h-3.5" />, () => exec('insertHorizontalRule'))}
        {toolbarButton('清除格式', <Eraser className="w-3.5 h-3.5" />, () => exec('removeFormat'))}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => switchMode(mode === 'visual' ? 'html' : 'visual')}
          className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium ${
            mode === 'html'
              ? 'bg-[var(--tint)] text-white'
              : 'bg-[var(--bg)] border border-[var(--separator)] text-[var(--label-secondary)] hover:text-[var(--label)]'
          }`}
          title="查看 / 编辑 HTML 源码"
        >
          {mode === 'html' ? <Eye className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
          {mode === 'html' ? '返回编辑' : 'HTML'}
        </button>
      </div>
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyStyleToSelection, colorPicker, inTable, insertLink, insertTable, mode, showTablePicker, switchMode, tableAction, tableCols, tableHeader, tableRows])

  return (
    <div className="flex flex-col flex-1 min-h-0 border-t border-[var(--separator)]">
      {toolbar}
      {mode === 'html' ? (
        <textarea
          value={htmlDraft}
          onChange={(event) => {
            const next = event.target.value
            setHtmlDraft(next)
            emit(next)
          }}
          spellCheck={false}
          className="flex-1 w-full p-3 bg-[var(--bg-secondary)]/40 font-mono text-[12px] leading-relaxed resize-none focus:outline-none"
          style={{ minHeight }}
          placeholder="<p>在这里直接编辑 HTML 源码</p>"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="邮件正文"
          onInput={() => emit(readHtml())}
          onBlur={() => emit(readHtml())}
          onPaste={handlePaste}
          onKeyUp={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              syncTableState()
            }
          }}
          onMouseUp={() => syncTableState()}
          data-placeholder={placeholder}
          className="flex-1 overflow-y-auto px-4 py-3 text-[14px] leading-relaxed focus:outline-none prose-mail"
          style={{ minHeight }}
        />
      )}
    </div>
  )
}
