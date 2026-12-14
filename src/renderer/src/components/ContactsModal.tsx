import React, { useEffect, useRef, useState } from 'react'
import { Loader2, Mail, MailPlus, Search, Send, Trash2, Users, X } from 'lucide-react'
import type { ContactRecord } from '@shared/types'

interface ContactsModalProps {
  onClose: () => void
  onComposeTo: (email: string) => void
  notify: (text: string, tone?: 'info' | 'error') => void
}

function formatLastUsed(iso: string): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  const diff = Date.now() - time
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前'
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前'
  if (diff < 7 * 86_400_000) return Math.floor(diff / 86_400_000) + ' 天前'
  return new Date(time).toLocaleDateString('zh-CN')
}

function contactBadge(contact: ContactRecord): string {
  if (contact.sentCount > 0) return '已发送'
  if (contact.receivedCount > 0) return '来信'
  return '草稿'
}

/** 通讯录：自动收录的发件人/收件人列表，可搜索、写邮件或移除 */
export const ContactsModal: React.FC<ContactsModalProps> = ({ onClose, onComposeTo, notify }) => {
  const [query, setQuery] = useState('')
  const [contacts, setContacts] = useState<ContactRecord[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busyEmail, setBusyEmail] = useState<string | null>(null)
  const seqRef = useRef(0)

  useEffect(() => {
    const seq = ++seqRef.current
    setLoading(true)
    const timer = window.setTimeout(
      () => {
        void window.mailAgent.contacts
          .list(query, 500, 0)
          .then((result) => {
            if (seqRef.current !== seq) return
            setContacts(result.contacts)
            setTotal(result.total)
          })
          .catch((err) => {
            if (seqRef.current !== seq) return
            notify('读取通讯录失败：' + (err instanceof Error ? err.message : String(err)), 'error')
          })
          .finally(() => {
            if (seqRef.current === seq) setLoading(false)
          })
      },
      query ? 150 : 0
    )
    return () => window.clearTimeout(timer)
  }, [query, notify])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const removeContact = async (contact: ContactRecord): Promise<void> => {
    if (!window.confirm('从通讯录移除 ' + (contact.name || contact.email) + '？')) return
    setBusyEmail(contact.email)
    try {
      await window.mailAgent.contacts.remove(contact.email)
      setContacts((prev) => prev.filter((item) => item.email !== contact.email))
      setTotal((prev) => Math.max(0, prev - 1))
      notify('已从通讯录移除')
    } catch (err) {
      notify('移除失败：' + (err instanceof Error ? err.message : String(err)), 'error')
    } finally {
      setBusyEmail(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-[560px] h-[min(80vh,680px)] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-3 border-b border-[var(--separator)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[var(--tint-text)]" />
            <h3 className="text-[15px] font-semibold">通讯录</h3>
            <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-[var(--bg-secondary)] text-[var(--label-secondary)]">
              {total}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
            title="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[var(--separator)] shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--label-secondary)]" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索姓名或邮箱地址"
              autoFocus
              autoComplete="off"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {loading && contacts.length === 0 ? (
            <div className="h-full flex items-center justify-center gap-2 text-[12px] text-[var(--label-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              正在读取通讯录…
            </div>
          ) : contacts.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-6">
              <div className="w-10 h-10 rounded-full bg-[var(--bg-secondary)] flex items-center justify-center">
                <Users className="w-5 h-5 text-[var(--label-secondary)]" />
              </div>
              <div className="text-[13px] font-medium">{query ? '没有匹配的联系人' : '还没有联系人记录'}</div>
              <div className="text-[11px] leading-5 text-[var(--label-secondary)]">
                {query
                  ? '换个姓名或邮箱片段试试'
                  : '发送邮件、收到来信或保存草稿后，地址会自动收录到这里，写信时可直接联想'}
              </div>
            </div>
          ) : (
            contacts.map((contact) => {
              const lastUsed = formatLastUsed(contact.lastUsedAt)
              const meta = [
                contact.sentCount > 0 ? '发送 ' + contact.sentCount : '',
                contact.receivedCount > 0 ? '来信 ' + contact.receivedCount : '',
                lastUsed
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <div
                  key={contact.email}
                  className="group flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                >
                  <span className="w-9 h-9 rounded-full bg-[var(--tint-soft)] text-[var(--tint-text)] text-[12px] font-semibold flex items-center justify-center shrink-0">
                    {(contact.name || contact.email).slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-medium truncate">{contact.name || contact.email}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--label-secondary)] shrink-0">
                        {contactBadge(contact)}
                      </span>
                    </div>
                    {contact.name && (
                      <div className="text-[11px] text-[var(--label-secondary)] truncate">{contact.email}</div>
                    )}
                    <div className="text-[10px] text-[var(--label-secondary)] truncate">{meta}</div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => onComposeTo(contact.email)}
                      title="给 TA 写邮件"
                      className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--tint-text)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      <MailPlus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => void removeContact(contact)}
                      disabled={busyEmail === contact.email}
                      title="从通讯录移除"
                      className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40"
                    >
                      {busyEmail === contact.email ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--separator)] shrink-0 flex items-center justify-between gap-2">
          <span className="text-[10px] text-[var(--label-secondary)] leading-4">
            地址来自已发送、来信与草稿，只保存在本机。
          </span>
          <div className="flex items-center gap-2 text-[10px] text-[var(--label-secondary)] shrink-0">
            <span className="inline-flex items-center gap-0.5">
              <Send className="w-2.5 h-2.5" /> 已发送
            </span>
            <span className="inline-flex items-center gap-0.5">
              <Mail className="w-2.5 h-2.5" /> 来信
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
