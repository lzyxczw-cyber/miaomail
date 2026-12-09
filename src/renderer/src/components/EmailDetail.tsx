import React, { useMemo } from 'react'
import DOMPurify from 'dompurify'
import {
  Star,
  Archive,
  MailOpen,
  Mail,
  Reply,
  Sparkles,
  Paperclip,
  CheckCircle2,
  Wand2
} from 'lucide-react'
import type { EmailMessage } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import appIcon from '../assets/icon.png'

interface EmailDetailProps {
  email: EmailMessage | null
  triagingId: string | null
  onRestoreSpam: (email: EmailMessage) => void
  onToggleStar: (email: EmailMessage) => void
  onToggleArchive: (email: EmailMessage) => void
  onToggleRead: (email: EmailMessage) => void
  onTriageOne: (email: EmailMessage) => void
  onReply: (email: EmailMessage, withAiDraft?: boolean) => void
}

export const EmailDetail: React.FC<EmailDetailProps> = ({
  email,
  triagingId,
  onRestoreSpam,
  onToggleStar,
  onToggleArchive,
  onToggleRead,
  onTriageOne,
  onReply
}) => {
  const sanitizedHtmlDoc = useMemo(() => {
    if (!email?.htmlBody) return ''
    const clean = DOMPurify.sanitize(email.htmlBody, {
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick']
    })
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body {
    margin: 0;
    padding: 4px 0;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
    font-size: 14px;
    line-height: 1.65;
    color: #1d1d1f;
    word-break: break-word;
  }
  img { max-width: 100%; height: auto; }
  a { color: #df6e1b; }
  pre, code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
</style>
</head>
<body>${clean}</body>
</html>`
  }, [email?.htmlBody])

  if (!email) {
    return (
      <main className="flex-1 h-full flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--label-secondary)]">
        <div className="h-[46px] w-full app-drag absolute top-0 left-0 pointer-events-none" />
        <img
          src={appIcon}
          alt="喵邮"
          className="w-14 h-14 opacity-85 mb-3 drop-shadow-sm"
          draggable={false}
        />
        <p className="text-[13px]">选择一封邮件开始阅读</p>
      </main>
    )
  }

  const catMeta = email.aiCategory ? AI_CATEGORY_META[email.aiCategory] : null
  const isTriaging = triagingId === email.id

  return (
    <main className="flex-1 h-full flex flex-col bg-[var(--bg)] min-w-0">
      {email.spamReason && <div className="px-5 py-2 bg-amber-500/10 text-sm">
        AI 已拦截 · {email.spamReason}
        <button className="ml-3 underline" onClick={() => onRestoreSpam(email)}>恢复到收件箱</button>
      </div>}
      {/* Action Toolbar */}
      <div className="h-[46px] app-drag px-5 flex items-center justify-between border-b border-[var(--separator)] shrink-0">
        <div className="flex items-center gap-1 app-no-drag">
          <button
            onClick={() => onReply(email, false)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <Reply className="w-3.5 h-3.5" />
            回复
          </button>
          <button
            onClick={() => onReply(email, true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--ai-soft)] text-[var(--ai-accent)] hover:bg-[var(--ai-soft-hover)] transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
            AI 帮写回复
          </button>
        </div>

        <div className="flex items-center gap-1 app-no-drag">
          <button
            onClick={() => onTriageOne(email)}
            disabled={isTriaging}
            title="使用 AI 分析总结此邮件"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 transition-colors"
          >
            <Sparkles className={`w-3.5 h-3.5 ${isTriaging ? 'animate-spin' : ''}`} />
            {isTriaging ? '分析中…' : email.aiSummary ? '重新分析' : 'AI 总结'}
          </button>

          <button
            onClick={() => onToggleStar(email)}
            title={email.isStarred ? '取消星标' : '加星标'}
            className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Star
              className={`w-4 h-4 ${email.isStarred ? 'fill-amber-400 text-amber-400' : ''}`}
            />
          </button>

          <button
            onClick={() => onToggleRead(email)}
            title={email.isRead ? '标为未读' : '标为已读'}
            className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            {email.isRead ? <Mail className="w-4 h-4" /> : <MailOpen className="w-4 h-4" />}
          </button>

          <button
            onClick={() => onToggleArchive(email)}
            title={email.isArchived ? '移回收件箱' : '归档'}
            className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Archive className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Email Content */}
      <div className="flex-1 overflow-y-auto px-7 py-6">
        <div className="max-w-[700px] mx-auto space-y-5">
          {/* Subject & Metadata */}
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-[20px] font-semibold leading-snug tracking-tight select-text">
                {email.subject}
              </h1>
              {catMeta && (
                <span
                  className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md ${catMeta.colorClass}`}
                >
                  {catMeta.label}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between text-[12px] text-[var(--label-secondary)] pb-3 border-b border-[var(--separator)]">
              <div className="min-w-0 select-text">
                <span className="font-medium text-[var(--label)]">{email.fromName}</span>
                {email.fromAddress && <span className="ml-1.5">&lt;{email.fromAddress}&gt;</span>}
                {email.toAddresses && (
                  <div className="mt-0.5 truncate">收件人：{email.toAddresses}</div>
                )}
              </div>
              <div className="shrink-0 ml-4">
                {new Date(email.date).toLocaleString('zh-CN', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </div>
            </div>
          </div>

          {/* AI Triage Card */}
          {email.aiSummary && (
            <div className="rounded-xl p-4 bg-[var(--bg-secondary)] border border-[var(--separator)] space-y-2.5 select-text">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ai-accent)]">
                  <Sparkles className="w-3.5 h-3.5" />
                  AI 智能摘要
                </span>
                <div className="flex items-center gap-2 text-[11px]">
                  {email.aiPriority && (
                    <span
                      className={`px-1.5 py-0.5 rounded font-medium ${
                        email.aiPriority === 'high'
                          ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                          : email.aiPriority === 'medium'
                            ? 'bg-amber-500/12 text-amber-700 dark:text-amber-400'
                            : 'bg-zinc-500/12 text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      优先级：{email.aiPriority === 'high' ? '高' : email.aiPriority === 'medium' ? '中' : '低'}
                    </span>
                  )}
                  {email.aiNeedsReply && (
                    <span className="px-1.5 py-0.5 rounded font-medium bg-amber-500/12 text-amber-700 dark:text-amber-400">
                      建议回复
                    </span>
                  )}
                </div>
              </div>

              <p className="text-[13px] leading-relaxed text-[var(--label)]">{email.aiSummary}</p>

              {email.aiActionItems.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="text-[11px] font-medium text-[var(--label-secondary)]">
                    提取待办：
                  </div>
                  {email.aiActionItems.map((item, idx) => (
                    <div key={idx} className="flex items-start gap-1.5 text-[12px]">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Attachments */}
          {email.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {email.attachments.map((att, idx) => (
                <div
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] border border-[var(--separator)]"
                >
                  <Paperclip className="w-3.5 h-3.5 text-[var(--label-secondary)]" />
                  <span className="font-medium max-w-[220px] truncate">{att.filename}</span>
                  <span className="text-[11px] text-[var(--label-secondary)]">
                    {Math.max(1, Math.round(att.size / 1024))} KB
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Body */}
          <div className="pt-1 select-text">
            {email.htmlBody && !email.spamReason ? (
              <iframe
                title="email-html-content"
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                srcDoc={sanitizedHtmlDoc}
                className="w-full min-h-[420px] rounded-lg bg-white border border-[var(--separator)]"
              />
            ) : (
              <div className="whitespace-pre-wrap text-[14px] leading-7 text-[var(--label)]">
                {email.textBody || email.snippet}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
