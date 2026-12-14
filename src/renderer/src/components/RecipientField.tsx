import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Loader2, Mail, Send, Users } from 'lucide-react'
import type { ContactSuggestion } from '@shared/types'
import { formatRecipient, isValidEmail, parseAddressList, parseAddressToken } from '@shared/contacts'

interface RecipientFieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  required?: boolean
  autoFocus?: boolean
}

const INPUT_CLASS =
  'w-full px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none'

const SEPARATOR_RE = /[,;]/

interface TokenInfo {
  /** token 在整个输入框值里的起始下标（已跳过前导空格） */
  start: number
  /** token 结束下标（不含分隔符与尾部空格） */
  end: number
  /** 光标前正在输入的文字 */
  query: string
}

/** 取光标所在的那一段收件人（以逗号/分号为界） */
function tokenAt(value: string, caret: number): TokenInfo {
  const safeCaret = Math.max(0, Math.min(value.length, caret))
  const before = value.slice(0, safeCaret)
  let start = Math.max(before.lastIndexOf(','), before.lastIndexOf(';')) + 1
  while (start < safeCaret && /\s/.test(value[start])) start++
  let end = safeCaret
  while (end < value.length && !SEPARATOR_RE.test(value[end])) end++
  let trimmedEnd = end
  while (trimmedEnd > start && /\s/.test(value[trimmedEnd - 1])) trimmedEnd--
  return { start, end: trimmedEnd, query: value.slice(start, safeCaret).trim() }
}

function existingEmails(value: string, exceptEmail?: string): Set<string> {
  const set = new Set(parseAddressList(value).map((item) => item.email))
  if (exceptEmail) set.delete(exceptEmail)
  return set
}

function badgeFor(item: ContactSuggestion): string {
  if (item.sentCount > 0) return '发送 ' + item.sentCount
  if (item.receivedCount > 0) return '来信 ' + item.receivedCount
  return '已记录'
}

/**
 * 收件人输入框：输入姓名或邮箱时从本地通讯录联想。
 * 与普通 input 用法一致，只是多了下拉建议；多个地址仍用逗号分隔。
 */
export const RecipientField: React.FC<RecipientFieldProps> = ({
  value,
  onChange,
  placeholder,
  required,
  autoFocus
}) => {
  const inputRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<number | null>(null)
  const seqRef = useRef(0)
  const listId = useId()

  const [items, setItems] = useState<ContactSuggestion[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [loading, setLoading] = useState(false)

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => {
    return () => clearTimer()
  }, [])

  const loadSuggestions = useCallback((query: string, recent: boolean, excluded: Set<string>): void => {
    const seq = ++seqRef.current
    clearTimer()
    setLoading(true)
    timerRef.current = window.setTimeout(
      () => {
        void window.mailAgent.contacts
          .search(query, recent ? 8 : 10)
          .then((list) => {
            if (seqRef.current !== seq) return
            const filtered = list.filter((item) => !excluded.has(item.email.toLowerCase()))
            setItems(filtered)
            setActive(0)
            setOpen(filtered.length > 0)
          })
          .catch(() => {
            if (seqRef.current !== seq) return
            setItems([])
            setOpen(false)
          })
          .finally(() => {
            if (seqRef.current === seq) setLoading(false)
          })
      },
      recent ? 0 : 130
    )
  }, [])

  const close = (): void => {
    clearTimer()
    seqRef.current += 1
    setOpen(false)
    setItems([])
    setActive(0)
    setLoading(false)
  }

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const next = event.target.value
    onChange(next)
    const caret = event.target.selectionStart ?? next.length
    const token = tokenAt(next, caret)
    if (!token.query) {
      close()
      return
    }
    const current = parseAddressToken(next.slice(token.start, token.end))?.email
    loadSuggestions(token.query, false, existingEmails(next, current))
  }

  const handleFocus = (event: React.FocusEvent<HTMLInputElement>): void => {
    const caret = event.target.selectionStart ?? event.target.value.length
    const token = tokenAt(event.target.value, caret)
    // 空输入框或刚打完分隔符时，先给出最近联系人，方便直接点选
    if (!token.query) {
      if (!event.target.value.trim() || /[,;]\s*$/.test(event.target.value)) {
        loadSuggestions('', true, existingEmails(event.target.value))
      }
      return
    }
    // 回到一个没写完的姓名/邮箱片段时继续联想；完整邮箱不必打扰用户
    if (!isValidEmail(token.query)) {
      const current = parseAddressToken(event.target.value.slice(token.start, token.end))?.email
      loadSuggestions(token.query, false, existingEmails(event.target.value, current))
    }
  }

  const handleBlur = (): void => {
    // 建议项用 mousedown + preventDefault 选中，不会触发 blur；真正失焦时立即收起并取消未完成的请求
    close()
  }

  const pick = (item: ContactSuggestion): void => {
    const input = inputRef.current
    if (!input) return
    const caret = input.selectionStart ?? value.length
    const token = tokenAt(value, caret)
    const head = value.slice(0, token.start).replace(/[\s,;]+$/, '')
    const tail = value.slice(token.end).replace(/^[\s,;]+/, '')
    const inserted = formatRecipient(item.name, item.email)
    const prefix = [head, inserted].filter(Boolean).join(', ')
    const next = tail ? prefix + ', ' + tail : prefix + ', '
    onChange(next)
    close()
    window.requestAnimationFrame(() => {
      input.focus()
      const position = next.length
      input.setSelectionRange(position, position)
    })
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    // 中文/日文输入法正在选词时，回车用于确认候选词，不能拿去选中联系人
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (items.length === 0) return
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((prev) => (prev + delta + items.length) % items.length)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      if (open && items[active]) {
        event.preventDefault()
        pick(items[active])
      }
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  return (
    <div className="relative flex-1 min-w-0">
      <input
        ref={inputRef}
        type="text"
        required={required}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        className={INPUT_CLASS + (loading ? ' pr-7' : '')}
      />
      {loading && (
        <Loader2 className="w-3 h-3 animate-spin absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--label-secondary)] pointer-events-none" />
      )}
      {open && items.length > 0 && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-50 max-h-72 overflow-y-auto rounded-xl border border-[var(--separator)] bg-[var(--bg)] shadow-xl p-1"
        >
          {items.map((item, index) => (
            <button
              type="button"
              key={item.email}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault()
                pick(item)
              }}
              onMouseEnter={() => setActive(index)}
              className={
                'w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg text-left transition-colors ' +
                (index === active
                  ? 'bg-[var(--tint-soft)]'
                  : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]')
              }
            >
              <span className="w-7 h-7 rounded-full bg-[var(--tint-soft)] text-[var(--tint-text)] text-[11px] font-semibold flex items-center justify-center shrink-0">
                {(item.name || item.email).slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] text-[var(--label)]">{item.name || item.email}</span>
                {item.name && (
                  <span className="block truncate text-[11px] text-[var(--label-secondary)]">{item.email}</span>
                )}
              </span>
              <span className="text-[10px] text-[var(--label-secondary)] shrink-0 flex items-center gap-0.5">
                {item.sentCount > 0 ? (
                  <Send className="w-2.5 h-2.5" />
                ) : item.receivedCount > 0 ? (
                  <Mail className="w-2.5 h-2.5" />
                ) : (
                  <Users className="w-2.5 h-2.5" />
                )}
                {badgeFor(item)}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
