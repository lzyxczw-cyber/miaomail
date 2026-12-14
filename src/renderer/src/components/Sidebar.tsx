import React, { useState } from 'react'
import {
  Inbox,
  Star,
  Archive,
  ShieldAlert,
  Send,
  FileEdit,
  Sparkles,
  Plus,
  Settings,
  Cpu,
  MessageSquareText,
  Reply,
  Mail,
  Users,
  Trash2,
  Pencil,
  MoreHorizontal,
  RefreshCw
} from 'lucide-react'
import type { Account, AiCategory, FolderCounts, McpStatus } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import appIcon from '../assets/icon.png'

export type NavView =
  | { type: 'folder'; folder: 'inbox' | 'starred' | 'archive' | 'sent' | 'drafts' | 'spam' | 'trash' }
  | { type: 'needsReply' }
  | { type: 'category'; category: AiCategory }

interface SidebarProps {
  accounts: Account[]
  selectedAccountId: string | undefined
  onSelectAccount: (accountId: string | undefined) => void
  nav: NavView
  onSelectNav: (nav: NavView) => void
  counts: FolderCounts
  mcpStatus: McpStatus | null
  onCompose: () => void
  onAddAccount: () => void
  onEditAccount: (account: Account) => void
  onRetrySync: (account: Account) => Promise<void>
  onDeleteAccount: (account: Account) => Promise<void>
  onOpenSettings: (tab?: 'ai' | 'rules' | 'mcp' | 'notify' | 'icloud') => void
  onOpenChat: () => void
  onOpenContacts: () => void
}

export const Sidebar: React.FC<SidebarProps> = ({
  accounts,
  selectedAccountId,
  onSelectAccount,
  nav,
  onSelectNav,
  counts,
  mcpStatus,
  onCompose,
  onAddAccount,
  onEditAccount,
  onRetrySync,
  onDeleteAccount,
  onOpenSettings,
  onOpenChat,
  onOpenContacts
}) => {
  const [menuFor, setMenuFor] = useState<string | null>(null)

  const isNavActive = (target: NavView): boolean => {
    if (nav.type !== target.type) return false
    if (nav.type === 'folder' && target.type === 'folder') return nav.folder === target.folder
    if (nav.type === 'category' && target.type === 'category') return nav.category === target.category
    return true
  }

  const itemBase =
    'w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[13px] transition-colors app-no-drag'
  const itemActive = 'bg-[var(--tint-soft)] text-[var(--tint-text)] font-medium'
  const itemInactive = 'text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.07]'

  const categories: AiCategory[] = ['important', 'work', 'finance', 'personal', 'notification', 'newsletter', 'other']

  return (
    <aside className="w-[clamp(196px,17vw,240px)] shrink-0 h-full flex flex-col border-r border-[var(--separator)] bg-[var(--bg-sidebar)] backdrop-blur-xl">
      <div className="h-[46px] app-drag flex items-center justify-between pl-[76px] pr-3 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <img src={appIcon} alt="喵邮" className="w-5 h-5 shrink-0 rounded-[5px]" draggable={false} />
          <span className="text-[13px] font-semibold tracking-tight truncate hidden xl:inline">喵邮</span>
        </div>
        <button
          onClick={onCompose}
          title="写新邮件 (⌘N)"
          className="app-no-drag inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[12px] font-medium shadow-sm transition-colors shrink-0"
        >
          <FileEdit className="w-3.5 h-3.5" />
          写邮件
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-5">
        <div className="space-y-0.5">
          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'inbox' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'inbox' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Inbox className="w-4 h-4 opacity-80" />
              收件箱
            </span>
            {counts.unread > 0 && (
              <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--tint)] text-white">
                {counts.unread}
              </span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'needsReply' })}
            className={`${itemBase} ${isNavActive({ type: 'needsReply' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Reply className="w-4 h-4 opacity-80" />
              待回复
            </span>
            {counts.needsReply > 0 && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium">{counts.needsReply}</span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'starred' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'starred' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Star className="w-4 h-4 opacity-80" />
              星标邮件
            </span>
            {counts.starred > 0 && (
              <span className="text-[11px] text-[var(--label-secondary)]">{counts.starred}</span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'drafts' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'drafts' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <FileEdit className="w-4 h-4 opacity-80" />
              草稿箱
            </span>
            {counts.drafts > 0 && (
              <span className="text-[11px] text-[var(--label-secondary)]">{counts.drafts}</span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'sent' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'sent' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Send className="w-4 h-4 opacity-80" />
              已发送
            </span>
            {counts.sent > 0 && <span className="text-[11px] text-[var(--label-secondary)]">{counts.sent}</span>}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'archive' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'archive' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Archive className="w-4 h-4 opacity-80" />
              已归档
            </span>
            {counts.archive > 0 && (
              <span className="text-[11px] text-[var(--label-secondary)]">{counts.archive}</span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'spam' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'spam' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 opacity-80" />
              垃圾邮件
            </span>
            {counts.spam > 0 && (
              <span className="text-[11px] text-[var(--label-secondary)]">{counts.spam}</span>
            )}
          </button>

          <button
            onClick={() => onSelectNav({ type: 'folder', folder: 'trash' })}
            className={`${itemBase} ${isNavActive({ type: 'folder', folder: 'trash' }) ? itemActive : itemInactive}`}
          >
            <span className="flex items-center gap-2">
              <Trash2 className="w-4 h-4 opacity-80" />
              回收站
            </span>
            {counts.trash > 0 && <span className="text-[11px] text-[var(--label-secondary)]">{counts.trash}</span>}
          </button>

          <button
            onClick={onOpenContacts}
            className={`${itemBase} ${itemInactive} mt-1`}
            title="通讯录：写邮件时自动联想收件人"
          >
            <span className="flex items-center gap-2">
              <Users className="w-4 h-4 opacity-80" />
              通讯录
            </span>
          </button>
        </div>

        <div>
          <div className="px-2.5 mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-secondary)] flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              AI 智能分类
            </span>
          </div>
          <div className="space-y-0.5">
            {categories.map((cat) => {
              const meta = AI_CATEGORY_META[cat]
              const cnt = counts.categories[cat] || 0
              const active = isNavActive({ type: 'category', category: cat })
              return (
                <button
                  key={cat}
                  onClick={() => onSelectNav({ type: 'category', category: cat })}
                  className={`${itemBase} ${active ? itemActive : itemInactive}`}
                >
                  <span className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${meta.dotClass}`} />
                    {meta.label}
                  </span>
                  {cnt > 0 && <span className="text-[11px] text-[var(--label-secondary)]">{cnt}</span>}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <div className="px-2.5 mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--label-secondary)]">
              邮箱账号
            </span>
            <button
              onClick={onAddAccount}
              title="添加邮箱账号"
              className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-[var(--label-secondary)] hover:text-[var(--label)]"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-0.5">
            <button
              onClick={() => onSelectAccount(undefined)}
              className={`${itemBase} ${!selectedAccountId ? itemActive : itemInactive}`}
            >
              <span className="flex items-center gap-2 truncate">
                <Mail className="w-3.5 h-3.5 opacity-75 shrink-0" />
                <span className="truncate">全部账号</span>
              </span>
            </button>
            {accounts.map((acc) => (
              <div key={acc.id} className="relative group">
                <button
                  onClick={() => {
                    onSelectAccount(acc.id)
                    setMenuFor(null)
                  }}
                  title={
                    acc.hasPassword === false
                      ? '来自 iCloud 同步，点击右侧「⋯ → 编辑账号」补充授权码'
                      : acc.lastError
                        ? `${acc.lastError}。可在账号操作菜单中重试。`
                        : acc.email
                  }
                  className={`${itemBase} pr-8 ${selectedAccountId === acc.id ? itemActive : itemInactive}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        acc.hasPassword === false
                          ? 'bg-amber-500'
                          : acc.syncStatus === 'error'
                            ? 'bg-red-500'
                            : acc.syncStatus === 'partial'
                              ? 'bg-amber-500'
                              : acc.syncStatus === 'syncing'
                                ? 'bg-amber-400 animate-pulse'
                                : 'bg-emerald-500'
                      }`}
                    />
                    <span className="truncate">{acc.name || acc.email}</span>
                    {acc.lastError && acc.hasPassword !== false && (
                      <span className="text-[10px] text-amber-700 dark:text-amber-300 shrink-0">
                        {acc.syncStatus === 'partial' ? '部分失败' : '同步失败'}
                      </span>
                    )}
                    {acc.hasPassword === false && (
                      <span className="text-[10px] px-1 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                        需授权
                      </span>
                    )}
                  </span>
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    setMenuFor((prev) => (prev === acc.id ? null : acc.id))
                  }}
                  title="账号操作"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-[var(--label-secondary)] opacity-0 group-hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/10"
                >
                  <MoreHorizontal className="w-3.5 h-3.5" />
                </button>
                {menuFor === acc.id && (
                  <div className="absolute right-1 top-full z-30 mt-1 w-[136px] rounded-lg border border-[var(--separator)] bg-[var(--bg)] shadow-xl py-1">
                    <button
                      onClick={() => {
                        setMenuFor(null)
                        onEditAccount(acc)
                      }}
                      className="w-full px-2.5 py-1.5 text-left text-[12px] hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-1.5"
                    >
                      <Pencil className="w-3 h-3" />
                      编辑账号
                    </button>
                    {acc.lastError && acc.hasPassword && (
                      <button
                        onClick={() => {
                          setMenuFor(null)
                          void onRetrySync(acc)
                        }}
                        className="w-full px-2.5 py-1.5 rounded text-left text-[12px] hover:bg-black/5 dark:hover:bg-white/10 flex items-center gap-1.5"
                      >
                        <RefreshCw className="w-3 h-3" />
                        重试同步失败项
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        setMenuFor(null)
                        if (window.confirm(`删除账号 ${acc.email}？本机缓存的该账号邮件与草稿会一并删除，服务器上的邮件不受影响。`)) {
                          await onDeleteAccount(acc)
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-left text-[12px] text-red-600 dark:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3 h-3" />
                      删除账号
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="p-2.5 border-t border-[var(--separator)] space-y-1 shrink-0">
        <button
          onClick={onOpenChat}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[13px] font-medium bg-[var(--ai-soft)] text-[var(--ai-accent)] hover:bg-[var(--ai-soft-hover)] transition-colors"
        >
          <MessageSquareText className="w-4 h-4" />
          问收件箱 AI
        </button>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onOpenSettings('mcp')}
            className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--label-secondary)] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
            title="配置本地 MCP 服务供其他 Agent 接入"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${mcpStatus?.running ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
            <Cpu className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">MCP {mcpStatus?.running ? `:${mcpStatus.port}` : '已关闭'}</span>
          </button>

          <button
            onClick={() => onOpenSettings('ai')}
            className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
            title="AI 与系统设置"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  )
}
