import React, { useEffect, useMemo, useRef, useState } from 'react'
import { UserRound, Clock3 } from 'lucide-react'
import type { Contact } from '@shared/types'

interface RecipientInputProps {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  /** 自己的邮箱地址，从联想里排除，避免总是推荐自己 */
  excludeEmails?: string[]
  required?: boolean
  autoFocus?: boolean
  'aria-label'?: string
}

/** 把输入框内容拆成「已完成的地址 + 正在编辑的片段」 */
function splitActiveToken(value: string): { head: string; token: string } {
  const index = Math.max(value.lastIndexOf(','), value.lastIndexOf(';'))
  if (index < 0) return { head: '', token: value }
  return { head: value.slice(0, index + 1), token: value.slice(index + 1) }
}

function contactLabel(contact: Contact): string {
  return contact.name ? contact.name + ' <' + contact.email + '>' : contact.email
}

/**
 * 收件人输入框：输入时联想通讯录（来自历史收发件人），支持上下键选择、回车/空格确认。
 */
export const RecipientInput: React.FC<RecipientInputProps> = ({
  value,
  onChange,
  placeholder,
  excludeEmails,
  required,
  autoFocus,
  'aria-label': ariaLabel
}) => {
  const inputRef = useRef<HTMLInputElement>(null)
  const requestSeq = useRef(0)
  const [suggestions, setSuggestions] = useState<Contact[]>([])
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)

  const { head, token } = useMemo(() => splitActiveToken(value), [value])
  // 已经写成 "名字 <a@b.com>" 的片段用尖括号内的地址做查询
  const query = useMemo(() => {
    const angle = token.match(/<([^<>]*)>?\s*$/)
    const raw = angle ? angle[1] : token
    return raw.replace(/^["']|["']$/g, '').trim()
  }, [token])

  useEffect(() => {
    const seq = ++requestSeq.current
    const timer = setTimeout(() => {
      void window.mailAgent.contacts
        .search(query, 8)
        .then((list) => {
          if (requestSeq.current !== seq) return
          setSuggestions(list)
          setActiveIndex(0)
        })
        .catch(() => {
          if (requestSeq.current !== seq) return
          setSuggestions([])
        })
    }, 120)
    return () => clearTimeout(timer)
  }, [query, open])

  const excluded = useMemo(
    () => new Set((excludeEmails || []).map((item) => item.toLowerCase())),
    [excludeEmails]
  )
  const visible = open
    ? suggestions.filter(
        (item) =>
          item.email.toLowerCase() !== query.toLowerCase() && !excluded.has(item.email.toLowerCase())
      )
    : []

  const accept = (contact: Contact): void => {
    const next = head + contactLabel(contact) + ', '
    onChange(next)
    setOpen(false)
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (!visible.length) {
      if (event.key === 'Escape') setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => (prev + 1) % visible.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => (prev - 1 + visible.length) % visible.length)
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      // 有联想项时先选中联系人，避免直接提交表单
      event.preventDefault()
      accept(visible[Math.min(activeIndex, visible.length - 1)])
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
    }
  }

  return (
    <div className="relative flex-1">
      <input
        ref={inputRef}
        type="text"
        required={required}
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={visible.length > 0}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // 让点击联想项先触发，再收起面板
          window.setTimeout(() => setOpen(false), 120)
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className="w-full px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
      />
      {visible.length > 0 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-30 max-h-64 overflow-auto rounded-xl border border-[var(--separator)] bg-[var(--bg-elevated,#fff)] shadow-xl"
        >
          {visible.map((contact, index) => (
            <button
              key={contact.email}
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => {
                event.preventDefault()
                accept(contact)
              }}
              onMouseEnter={() => setActiveIndex(index)}
              className={
                'w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12.5px] ' +
                (index === activeIndex ? 'bg-[var(--tint)]/12' : 'hover:bg-black/5 dark:hover:bg-white/10')
              }
            >
              {contact.source === 'received' ? (
                <UserRound className="w-3.5 h-3.5 shrink-0 text-[var(--label-secondary)]" />
              ) : (
                <Clock3 className="w-3.5 h-3.5 shrink-0 text-[var(--label-secondary)]" />
              )}
              <span className="truncate font-medium text-[var(--label-primary)]">
                {contact.name || contact.email}
              </span>
              {contact.name && contact.name.toLowerCase() !== contact.email.toLowerCase() && (
                <span className="truncate text-[var(--label-secondary)]">{contact.email}</span>
              )}
              <span className="ml-auto shrink-0 text-[11px] text-[var(--label-tertiary,#9a9a9a)]">
                {contact.useCount > 1 ? '用过 ' + contact.useCount + ' 次' : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
