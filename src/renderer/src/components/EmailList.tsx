import React from 'react'
import { Search, RefreshCw, Sparkles, Star, Paperclip, Reply, Trash2, Loader2 } from 'lucide-react'
import type { Draft, EmailSummary } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import appIcon from '../assets/icon.png'

interface EmailListProps {
  title: string
  emails: EmailSummary[]
  drafts: Draft[]
  isDraftsView: boolean
  selectedEmailId: string | null
  onSelectEmail: (email: EmailSummary) => void
  onOpenDraft: (draft: Draft) => void
  onDeleteDraft: (draft: Draft) => void | Promise<void>
  search: string
  onSearchChange: (val: string) => void
  unreadOnly: boolean
  onToggleUnreadOnly: () => void
  syncing: boolean
  triaging: boolean
  onSync: () => void
  onBatchTriage: () => void
  hasAccounts: boolean
  onAddAccount: () => void
  onSeedDemo: () => void
  onSetupAi: () => void
  total: number
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  onBackfill?: () => void
  backfilling?: boolean
}

function formatShortDate(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (Number.isNaN(d.getTime())) return ''
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
  if (sameDay) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export const EmailList: React.FC<EmailListProps> = ({
  title,
  emails,
  drafts,
  isDraftsView,
  selectedEmailId,
  onSelectEmail,
  onOpenDraft,
  onDeleteDraft,
  search,
  onSearchChange,
  unreadOnly,
  onToggleUnreadOnly,
  syncing,
  triaging,
  onSync,
  onBatchTriage,
  hasAccounts,
  onAddAccount,
  onSeedDemo,
  onSetupAi,
  total,
  hasMore,
  loadingMore,
  onLoadMore,
  onBackfill,
  backfilling
}) => {
  return (
    <section className="w-[clamp(272px,28vw,380px)] shrink-0 h-full flex flex-col border-r border-[var(--separator)] bg-[var(--bg)]">
      <div className="h-[46px] app-drag px-3.5 flex items-center justify-between border-b border-[var(--separator)] shrink-0">
        <h2 className="text-[14px] font-semibold truncate">{title}</h2>
        <div className="flex items-center gap-1 app-no-drag">
          <button
            onClick={onBatchTriage}
            disabled={triaging || !hasAccounts}
            title="使用 AI 批量分拣未处理邮件"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium text-[var(--ai-accent)] hover:bg-[var(--ai-soft)] disabled:opacity-40 transition-colors"
          >
            <Sparkles className={`w-3.5 h-3.5 ${triaging ? 'animate-spin' : ''}`} />
            {triaging ? '分拣中' : 'AI 整理'}
          </button>
          <button
            onClick={onSync}
            disabled={syncing || !hasAccounts}
            title="同步最新邮件"
            className="p-1.5 rounded-md text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {!isDraftsView && (
        <div className="px-3 py-2 border-b border-[var(--separator)] flex items-center gap-2 shrink-0">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[var(--label-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="搜索主题、发件人、附件或 AI 摘要…"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] border border-transparent focus:border-[var(--tint)] focus:outline-none placeholder:text-[var(--label-secondary)]"
            />
          </div>
          <button
            onClick={onToggleUnreadOnly}
            className={`px-2 py-1.5 rounded-lg text-[12px] font-medium shrink-0 transition-colors ${
              unreadOnly
                ? 'bg-[var(--tint)] text-white'
                : 'bg-[var(--bg-secondary)] text-[var(--label-secondary)] hover:text-[var(--label)]'
            }`}
          >
            未读
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {!hasAccounts ? (
          <div className="p-6 text-center space-y-3 mt-8">
            <img src={appIcon} alt="喵邮" className="w-16 h-16 mx-auto drop-shadow-sm" draggable={false} />
            <p className="text-[15px] font-semibold">欢迎使用喵邮</p>
            <p className="text-[12px] text-[var(--label-secondary)] leading-relaxed">
              支持 QQ、163、Gmail 及兼容的 IMAP/SMTP 邮箱，凭据加密存储在本机。
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <button
                onClick={onAddAccount}
                className="w-full py-2 rounded-lg bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[13px] font-medium transition-colors"
              >
                添加我的邮箱
              </button>
              <button
                onClick={onSeedDemo}
                className="w-full py-2 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 text-[12px] font-medium transition-colors"
              >
                载入演示收件箱
              </button>
              <button onClick={onSetupAi} className="py-1 text-[12px] text-[var(--tint-text)] hover:underline">
                配置 AI API（可选）
              </button>
            </div>
          </div>
        ) : isDraftsView ? (
          drafts.length === 0 ? (
            <div className="p-8 text-center text-[12px] text-[var(--label-secondary)]">
              暂无草稿。外部 Agent 通过 MCP 创建的草稿也会出现在这里。
            </div>
          ) : (
            <div className="divide-y divide-[var(--separator)]">
              {drafts.map((d) => (
                <div key={d.id} className="group relative">
                  <button
                    onClick={() => onOpenDraft(d)}
                    className="w-full text-left px-3.5 py-3 pr-11 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="text-[13px] font-semibold truncate">{d.toAddresses || '(未填收件人)'}</span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--ai-soft)] text-[var(--ai-accent)] shrink-0">
                        {d.createdBy === 'mcp' ? 'MCP 创建' : d.createdBy === 'ai' ? 'AI 草稿' : '草稿'}
                      </span>
                    </div>
                    <div className="text-[13px] truncate mb-0.5">{d.subject || '(无主题)'}</div>
                    <div className="text-[12px] text-[var(--label-secondary)] line-clamp-2">{d.body || '(空白正文)'}</div>
                  </button>
                  <button
                    onClick={() => onDeleteDraft(d)}
                    title="删除草稿"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-[var(--label-secondary)] opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )
        ) : emails.length === 0 ? (
          <div className="p-8 text-center text-[12px] text-[var(--label-secondary)] space-y-2">
            <p>{search.trim() ? '已同步的邮件中没有找到匹配结果' : '当前视图暂无邮件'}</p>
            {search.trim() && onBackfill && (
              <button
                onClick={onBackfill}
                disabled={backfilling}
                className="text-[var(--tint-text)] hover:underline disabled:opacity-50"
              >
                {backfilling ? '正在载入…' : '载入更早的邮件并重新搜索'}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="divide-y divide-[var(--separator)]">
              {emails.map((email) => {
                const selected = email.id === selectedEmailId
                const catMeta = email.aiCategory ? AI_CATEGORY_META[email.aiCategory] : null
                return (
                  <button
                    key={email.id}
                    onClick={() => onSelectEmail(email)}
                    className={`w-full text-left px-3.5 py-2.5 transition-colors relative ${
                      selected ? 'bg-[var(--tint-soft)]' : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {!email.isRead && <span className="w-2 h-2 rounded-full bg-[var(--tint)] shrink-0" />}
                        <span className={`text-[13px] truncate ${!email.isRead ? 'font-semibold' : 'font-medium'}`}>
                          {email.fromName || email.fromAddress || '(未知发件人)'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 text-[11px] text-[var(--label-secondary)]">
                        {email.hasAttachments && <Paperclip className="w-3 h-3" />}
                        {email.isStarred && <Star className="w-3 h-3 fill-amber-400 text-amber-400" />}
                        <span>{formatShortDate(email.date)}</span>
                      </div>
                    </div>

                    <div
                      className={`text-[13px] truncate mb-1 ${!email.isRead ? 'font-semibold text-[var(--label)]' : 'text-[var(--label)]'}`}
                    >
                      {email.subject || '(无主题)'}
                    </div>

                    <div className="text-[12px] text-[var(--label-secondary)] line-clamp-2 leading-snug">
                      {email.aiSummary ? <span className="text-[var(--label)]/80">{email.aiSummary}</span> : email.snippet}
                    </div>

                    {(catMeta || email.aiPriority === 'high' || email.aiNeedsReply) && (
                      <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
                        {catMeta && (
                          <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${catMeta.colorClass}`}>
                            {catMeta.label}
                          </span>
                        )}
                        {email.aiPriority === 'high' && (
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-red-500/10 text-red-600 dark:text-red-400">
                            高优先级
                          </span>
                        )}
                        {email.aiNeedsReply && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400">
                            <Reply className="w-2.5 h-2.5" />
                            待回复
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
            <div className="px-3.5 py-3 text-center text-[11px] text-[var(--label-secondary)] border-t border-[var(--separator)] flex items-center justify-center gap-3 flex-wrap">
              {hasMore ? (
                <button
                  onClick={onLoadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 text-[12px] disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  加载更多（已显示 {emails.length}/{total}）
                </button>
              ) : (
                <span>共 {total} 封邮件</span>
              )}
              {onBackfill && (
                <button
                  onClick={onBackfill}
                  disabled={backfilling}
                  title="从服务器拉取更早的历史邮件（每次 40 封）"
                  className="inline-flex items-center gap-1 text-[var(--tint-text)] hover:underline disabled:opacity-50"
                >
                  {backfilling && <Loader2 className="w-3 h-3 animate-spin" />}
                  载入更早的邮件
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
