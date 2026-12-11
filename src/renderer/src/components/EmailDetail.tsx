import React, { useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import {
  Star,
  Archive,
  MailOpen,
  Mail,
  Reply,
  ReplyAll,
  Forward,
  Sparkles,
  Paperclip,
  CheckCircle2,
  Wand2,
  ImageOff,
  Image as ImageIcon,
  Trash2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Download,
  ExternalLink,
  Loader2,
  Languages,
  Copy,
  Check,
  RefreshCw,
  X
} from 'lucide-react'
import type { EmailAttachment, EmailMessage, EmailTranslationResult, TranslateTargetLang } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import appIcon from '../assets/icon.png'

const TRANSLATE_LANG_STORAGE_KEY = 'miaomail:translateLang'

const TRANSLATE_LANG_OPTIONS: Array<{ value: TranslateTargetLang; label: string }> = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日本語' },
  { value: 'ko', label: '한국어' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'fr', label: 'Français' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' }
]

interface EmailDetailProps {
  email: EmailMessage | null
  busy: boolean
  showImages: boolean
  onNotify?: (msg: string, tone?: 'info' | 'error') => void
  onToggleImages: () => void
  onRestoreSpam: (email: EmailMessage) => void
  onMarkSpam: (email: EmailMessage) => void
  onToggleStar: (email: EmailMessage) => void
  onToggleArchive: (email: EmailMessage) => void
  onToggleRead: (email: EmailMessage) => void
  onTrash: (email: EmailMessage) => void
  onRestore: (email: EmailMessage) => void
  onDeleteForever: (email: EmailMessage) => void
  onOpenAttachment: (email: EmailMessage, attachment: EmailAttachment) => void
  onSaveAttachment: (email: EmailMessage, attachment: EmailAttachment) => void
  onTriageOne: (email: EmailMessage) => void
  onReply: (email: EmailMessage) => void
  onReplyAll: (email: EmailMessage) => void
  onForward: (email: EmailMessage) => void
  onReplyAi: (email: EmailMessage) => void
}

/**
 * 把正文里的链接统一成 target=_blank（sandbox iframe 内没有脚本，只能靠主进程的
 * window.open / will-frame-navigate 拦截后再用系统浏览器打开）；非 http(s)/mailto 的
 * 链接直接去掉 href，避免点到奇怪协议。
 */
function normalizeLinks(html: string): string {
  try {
    const doc = new DOMParser().parseFromString('<div id="mm-root">' + html + '</div>', 'text/html')
    const root = doc.getElementById('mm-root')
    if (!root) return html
    root.querySelectorAll('a').forEach((anchor) => {
      const href = (anchor.getAttribute('href') || '').trim()
      if (!/^(https?:|mailto:)/i.test(href)) {
        anchor.removeAttribute('href')
        return
      }
      anchor.setAttribute('target', '_blank')
      anchor.setAttribute('rel', 'noopener noreferrer')
    })
    return root.innerHTML
  } catch {
    return html
  }
}

/** 用 DOMPurify 净化 + 追加只读 CSP，双重阻断脚本、表单与远程资源 */
function buildHtmlDocument(rawHtml: string, allowRemoteImages: boolean): string {
  const clean = DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'meta', 'base'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'autofocus', 'srcset', 'ping'],
    ALLOW_UNKNOWN_PROTOCOLS: false
  })

  const body = normalizeLinks(clean)

  const csp = allowRemoteImages
    ? "default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"
    : "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="referrer" content="no-referrer" />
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
  a { color: #df6e1b; text-decoration: underline; cursor: pointer; }
  pre, code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
</style>
</head>
<body>${body}</body>
</html>`
}

export const EmailDetail: React.FC<EmailDetailProps> = ({
  email,
  busy,
  showImages,
  onNotify,
  onToggleImages,
  onRestoreSpam,
  onMarkSpam,
  onToggleStar,
  onToggleArchive,
  onToggleRead,
  onTrash,
  onRestore,
  onDeleteForever,
  onOpenAttachment,
  onSaveAttachment,
  onTriageOne,
  onReply,
  onReplyAll,
  onForward,
  onReplyAi
}) => {
  const [targetLang, setTargetLang] = useState<TranslateTargetLang>(() => {
    try {
      const saved = window.localStorage.getItem(TRANSLATE_LANG_STORAGE_KEY)
      if (saved && TRANSLATE_LANG_OPTIONS.some((item) => item.value === saved)) {
        return saved as TranslateTargetLang
      }
    } catch {
      // ignore storage errors
    }
    return 'zh-CN'
  })
  const [translation, setTranslation] = useState<EmailTranslationResult | null>(null)
  const [translating, setTranslating] = useState(false)
  const [viewMode, setViewMode] = useState<'translated' | 'bilingual' | 'original'>('original')
  const [copied, setCopied] = useState(false)
  const translateSeqRef = useRef(0)

  useEffect(() => {
    translateSeqRef.current += 1
    setTranslation(null)
    setTranslating(false)
    setViewMode('original')
    setCopied(false)

    if (!email?.id) return
    let cancelled = false
    void window.mailAgent.ai
      .getTranslation(email.id, targetLang)
      .then((cached) => {
        if (cancelled || !cached) return
        setTranslation(cached)
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [email?.id, targetLang])

  const handleTranslate = async (lang: TranslateTargetLang = targetLang, force = false): Promise<void> => {
    if (!email) return
    const seq = ++translateSeqRef.current
    const targetEmailId = email.id
    setTranslating(true)
    if (viewMode === 'original') setViewMode('translated')
    try {
      const res = await window.mailAgent.ai.translateEmail(targetEmailId, lang, force)
      if (translateSeqRef.current !== seq) return
      setTranslation(res)
      setViewMode((prev) => (prev === 'bilingual' ? 'bilingual' : 'translated'))
    } catch (err) {
      if (translateSeqRef.current !== seq) return
      if (!translation) setViewMode('original')
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      if (translateSeqRef.current === seq) setTranslating(false)
    }
  }

  const handleLanguageChange = (nextLang: TranslateTargetLang): void => {
    setTargetLang(nextLang)
    try {
      window.localStorage.setItem(TRANSLATE_LANG_STORAGE_KEY, nextLang)
    } catch {
      // ignore storage errors
    }
    void handleTranslate(nextLang, false)
  }

  const handleCopyTranslation = async (): Promise<void> => {
    if (!translation) return
    const text = translation.translatedSubject
      ? `${translation.translatedSubject}\n\n${translation.translatedBody}`
      : translation.translatedBody
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      onNotify?.('译文已复制')
      setTimeout(() => setCopied(false), 1800)
    } catch (err) {
      onNotify?.('复制失败：' + (err instanceof Error ? err.message : String(err)), 'error')
    }
  }

  const sanitizedHtmlDoc = useMemo(() => {
    if (!email?.htmlBody) return ''
    return buildHtmlDocument(email.htmlBody, showImages)
  }, [email?.htmlBody, showImages])

  const hasRemoteImages = useMemo(() => {
    if (!email?.htmlBody) return false
    return /<img[^>]+src\s*=\s*["']?https?:/i.test(email.htmlBody) || /url\(\s*["']?https?:/i.test(email.htmlBody)
  }, [email?.htmlBody])

  if (!email) {
    return (
      <main className="flex-1 h-full flex flex-col items-center justify-center bg-[var(--bg)] text-[var(--label-secondary)] relative">
        <div className="h-[46px] w-full app-drag absolute top-0 left-0 pointer-events-none" />
        <img src={appIcon} alt="喵邮" className="w-14 h-14 opacity-85 mb-3 drop-shadow-sm" draggable={false} />
        <p className="text-[13px]">选择一封邮件开始阅读</p>
      </main>
    )
  }

  const catMeta = email.aiCategory ? AI_CATEGORY_META[email.aiCategory] : null
  const isSpam = Boolean(email.spamReason)

  return (
    <main className="flex-1 h-full flex flex-col bg-[var(--bg)] min-w-0">
      {isSpam && (
        <div className="px-5 py-2 bg-amber-500/10 text-[12px] flex items-center gap-3">
          <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span className="min-w-0 truncate">AI 已拦截 · {email.spamReason}</span>
          <button className="ml-auto shrink-0 underline" onClick={() => onRestoreSpam(email)}>
            恢复到收件箱
          </button>
        </div>
      )}

      <div className="min-h-[46px] app-drag px-4 flex flex-wrap items-center justify-between gap-y-1 border-b border-[var(--separator)] shrink-0">
        <div className="flex flex-wrap items-center gap-1 app-no-drag">
          <button
            onClick={() => onReply(email)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <Reply className="w-3.5 h-3.5" />
            回复
          </button>
          <button
            onClick={() => onReplyAll(email)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <ReplyAll className="w-3.5 h-3.5" />
            全部回复
          </button>
          <button
            onClick={() => onForward(email)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
          >
            <Forward className="w-3.5 h-3.5" />
            转发
          </button>
          <button
            onClick={() => onReplyAi(email)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--ai-soft)] text-[var(--ai-accent)] hover:bg-[var(--ai-soft-hover)] transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
            AI 帮写回复
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1 app-no-drag">
          <button
            onClick={() => {
              if (translating) return
              if (translation && viewMode !== 'original') {
                setViewMode('original')
              } else if (translation && viewMode === 'original') {
                setViewMode('translated')
              } else {
                void handleTranslate(targetLang, false)
              }
            }}
            disabled={translating}
            title="使用 AI 翻译此邮件"
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] disabled:opacity-40 transition-colors ${
              translation && viewMode !== 'original'
                ? 'bg-[var(--ai-soft)] text-[var(--ai-accent)] font-medium hover:bg-[var(--ai-soft-hover)]'
                : 'text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            }`}
          >
            {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
            {translating
              ? '翻译中…'
              : translation && viewMode !== 'original'
                ? '译文中'
                : translation
                  ? '查看译文'
                  : '翻译'}
          </button>

          <button
            onClick={() => onTriageOne(email)}
            disabled={busy}
            title="使用 AI 分析总结此邮件"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40 transition-colors"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {busy ? '分析中…' : email.aiSummary ? '重新分析' : 'AI 总结'}
          </button>

          <button
            onClick={() => onToggleStar(email)}
            title={email.isStarred ? '取消星标' : '加星标'}
            className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Star className={`w-4 h-4 ${email.isStarred ? 'fill-amber-400 text-amber-400' : ''}`} />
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

          {!isSpam && (
            <button
              onClick={() => onMarkSpam(email)}
              title="标记为垃圾邮件"
              className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-amber-600 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ShieldAlert className="w-4 h-4" />
            </button>
          )}

          {email.isDeleted ? (
            <>
              <button
                onClick={() => onRestore(email)}
                title="恢复到收件箱"
                className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  if (window.confirm('永久删除这封邮件？此操作不可恢复。')) onDeleteForever(email)
                }}
                title="永久删除"
                className="p-1.5 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-500/10"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          ) : (
            <button
              onClick={() => onTrash(email)}
              title="移到回收站"
              className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-red-600 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-7 py-5">
        <div className="w-full max-w-[min(1200px,100%)] mx-auto space-y-4">
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-[20px] font-semibold leading-snug tracking-tight select-text break-words [overflow-wrap:anywhere]">
                {email.subject || '(无主题)'}
              </h1>
              {catMeta && (
                <span className={`shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-md ${catMeta.colorClass}`}>
                  {catMeta.label}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between text-[12px] text-[var(--label-secondary)] pb-3 border-b border-[var(--separator)]">
              <div className="min-w-0 select-text">
                <span className="font-medium text-[var(--label)]">
                  {email.fromName || email.fromAddress || '(未知发件人)'}
                </span>
                {email.fromAddress && <span className="ml-1.5">&lt;{email.fromAddress}&gt;</span>}
                {email.toAddresses && <div className="mt-0.5 truncate">收件人：{email.toAddresses}</div>}
                {email.ccAddresses && <div className="mt-0.5 truncate">抄送：{email.ccAddresses}</div>}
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
                  <div className="text-[11px] font-medium text-[var(--label-secondary)]">提取待办：</div>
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

          {email.attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {email.attachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] border border-[var(--separator)]"
                >
                  <Paperclip className="w-3.5 h-3.5 text-[var(--label-secondary)]" />
                  <span className="font-medium max-w-[200px] truncate" title={att.filename}>
                    {att.filename}
                  </span>
                  <span className="text-[11px] text-[var(--label-secondary)]">
                    {att.size > 0 ? Math.max(1, Math.round(att.size / 1024)) + ' KB' : '大小未知'}
                  </span>
                  <button
                    onClick={() => onOpenAttachment(email, att)}
                    title="打开附件"
                    className="p-1 rounded text-[var(--label-secondary)] hover:text-[var(--tint-text)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => onSaveAttachment(email, att)}
                    title="另存为"
                    className="p-1 rounded text-[var(--label-secondary)] hover:text-[var(--tint-text)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {hasRemoteImages && !isSpam && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]">
              {showImages ? (
                <ImageIcon className="w-3.5 h-3.5 text-[var(--ai-accent)] shrink-0" />
              ) : (
                <ImageOff className="w-3.5 h-3.5 text-[var(--label-secondary)] shrink-0" />
              )}
              <span className="min-w-0 flex-1 text-[var(--label-secondary)]">
                {showImages
                  ? '已加载远程图片，发件人可能知道你已阅读这封邮件。'
                  : '为保护隐私，远程图片默认不加载（发件人无法追踪你何时阅读）。'}
              </span>
              <button
                onClick={onToggleImages}
                className="shrink-0 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--bg)] border border-[var(--separator)] hover:border-[var(--tint)] text-[var(--tint-text)]"
              >
                {showImages ? '隐藏图片' : '显示图片'}
              </button>
            </div>
          )}

          {viewMode !== 'original' && (translating || translation) && (
            <div className="rounded-xl p-4 bg-[var(--bg-secondary)] border border-[var(--separator)] space-y-3 select-text">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--ai-accent)]">
                    <Languages className="w-3.5 h-3.5" />
                    AI 翻译
                  </span>
                  {translation?.detectedSourceLang && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] text-[var(--label-secondary)]">
                      {translation.detectedSourceLang} →
                    </span>
                  )}
                  <select
                    value={targetLang}
                    disabled={translating}
                    onChange={(e) => handleLanguageChange(e.target.value as TranslateTargetLang)}
                    className="text-[11px] px-2 py-0.5 rounded-md bg-[var(--bg)] border border-[var(--separator)] text-[var(--label)] outline-none cursor-pointer"
                  >
                    {TRANSLATE_LANG_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="inline-flex items-center rounded-md bg-[var(--bg)] border border-[var(--separator)] p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'translated', label: '译文' },
                        { id: 'bilingual', label: '对照' },
                        { id: 'original', label: '原文' }
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => setViewMode(tab.id)}
                        className={`px-2 py-0.5 rounded transition-colors ${
                          viewMode === tab.id
                            ? 'bg-[var(--ai-soft)] text-[var(--ai-accent)] font-medium'
                            : 'text-[var(--label-secondary)] hover:text-[var(--label)]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {translation && (
                    <button
                      onClick={() => void handleCopyTranslation()}
                      title="复制译文"
                      className="p-1 rounded-md text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  )}

                  <button
                    onClick={() => void handleTranslate(targetLang, true)}
                    disabled={translating}
                    title="重新翻译"
                    className="p-1 rounded-md text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] disabled:opacity-40"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${translating ? 'animate-spin' : ''}`} />
                  </button>

                  <button
                    onClick={() => setViewMode('original')}
                    title="收起译文"
                    className="p-1 rounded-md text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {translating && !translation ? (
                <div className="flex items-center gap-2 py-2 text-[13px] text-[var(--label-secondary)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--ai-accent)]" />
                  正在翻译邮件内容…
                </div>
              ) : (
                translation && (
                  <div className="space-y-2.5">
                    {translation.translatedSubject && translation.translatedSubject !== email.subject && (
                      <div className="text-[16px] font-semibold leading-snug pb-2 border-b border-[var(--separator)] text-[var(--label)]">
                        {translation.translatedSubject}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap text-[14px] leading-7 text-[var(--label)] break-words">
                      {translation.translatedBody}
                    </div>
                    {translation.truncated && (
                      <div className="text-[11px] text-[var(--label-secondary)] pt-1">
                        邮件正文较长，已翻译前 12,000 字。
                      </div>
                    )}
                  </div>
                )
              )}
            </div>
          )}

          {(viewMode === 'original' || viewMode === 'bilingual' || !translation) && (
            <div className="pt-1 select-text">
              {viewMode === 'bilingual' && translation && (
                <div className="text-[11px] font-medium text-[var(--label-secondary)] mb-2">原文内容</div>
              )}
              {email.htmlBody && !isSpam ? (
                <iframe
                  title="email-html-content"
                  sandbox="allow-popups"
                  srcDoc={sanitizedHtmlDoc}
                  className="w-full rounded-lg bg-white border border-[var(--separator)]"
                  style={{ height: 'max(420px, calc(100vh - 320px))' }}
                />
              ) : (
                <div className="whitespace-pre-wrap text-[14px] leading-7 text-[var(--label)] break-words">
                  {email.textBody || email.snippet || '(无正文)'}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 pt-2 pb-4 text-[11px] text-[var(--label-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5" />
            邮件脚本、表单与远程资源已在沙箱中拦截，点击链接会使用系统浏览器打开。
          </div>
        </div>
      </div>
    </main>
  )
}
