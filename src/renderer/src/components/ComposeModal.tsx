import React, { useEffect, useMemo, useRef, useState } from 'react'
import { X, Send, Wand2, Loader2, Save, Paperclip, Trash2, AlertCircle, ChevronDown, ChevronUp } from 'lucide-react'
import DOMPurify from 'dompurify'
import type { Account, Draft, EmailAttachment, EmailMessage } from '@shared/types'
import { escapeHtml, htmlToText, plainTextToHtml } from '@shared/html'
import { RichTextEditor } from './RichTextEditor'

interface ComposeModalProps {
  accounts: Account[]
  replyToEmail?: EmailMessage | null
  replyAll?: boolean
  forwardOf?: EmailMessage | null
  initialDraft?: Draft | null
  autoGenerateAi?: boolean
  defaultAccountId?: string
  onClose: () => void
  onSent: (kind: 'sent' | 'draft') => void
  notifyError: (err: unknown) => void
}

type Tone = 'professional' | 'concise' | 'friendly'

interface PickedAttachment {
  id: string
  filename: string
  contentType: string
  size: number
  path: string
}

const TONE_LABEL: Record<Tone, string> = {
  professional: '专业礼貌',
  concise: '简短直接',
  friendly: '友好自然'
}

function toStaged(attachments: Array<EmailAttachment & { path?: string }>): PickedAttachment[] {
  return attachments
    .filter((item) => Boolean(item && item.filename))
    .map((item) => ({
      id: item.id || item.filename,
      filename: item.filename,
      contentType: item.contentType || 'application/octet-stream',
      size: Number(item.size || 0),
      path: item.path || ''
    }))
}

/** 引用原文：把原始邮件（HTML 或纯文本）包进 blockquote（剥离 style 与 img，避免顶层编辑区触发追踪像素） */
function buildQuoteBlock(email: EmailMessage, label = '原始邮件'): string {
  const header = `<p style="margin:0 0 6px;font-size:12px;color:#666"><strong>${escapeHtml(
    label
  )}</strong><br>发件人：${escapeHtml(email.fromName || email.fromAddress)} &lt;${escapeHtml(
    email.fromAddress
  )}&gt;<br>时间：${escapeHtml(new Date(email.date).toLocaleString('zh-CN'))}<br>主题：${escapeHtml(email.subject)}</p>`
  const rawBody = email.htmlBody
    ? DOMPurify.sanitize(email.htmlBody, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'link', 'meta', 'style', 'img'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick']
      })
    : plainTextToHtml(email.textBody || email.snippet || '')
  return `<p><br></p><blockquote style="margin:0;padding:2px 0 2px 12px;border-left:2px solid #d6d6d6;color:#444">${header}<div>${rawBody}</div></blockquote><p><br></p>`
}

function isValidEmailToken(token: string): boolean {
  const angle = token.match(/<([^<>]+)>$/)
  const addr = (angle ? angle[1] : token).trim()
  return /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(addr)
}

function findInvalidRecipients(raw: string): string[] {
  return raw
    .split(/[,;]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => !isValidEmailToken(item))
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  accounts,
  replyToEmail,
  replyAll = false,
  forwardOf,
  initialDraft,
  autoGenerateAi,
  defaultAccountId,
  onClose,
  onSent,
  notifyError
}) => {
  const selfAddress = useMemo(() => {
    const account = accounts.find((a) => a.id === (initialDraft?.accountId || defaultAccountId || replyToEmail?.accountId)) || accounts[0]
    return account?.email?.toLowerCase() || ''
  }, [accounts, defaultAccountId, initialDraft?.accountId, replyToEmail?.accountId])

  const initialRecipients = useMemo(() => {
    if (initialDraft) return { to: initialDraft.toAddresses, cc: initialDraft.ccAddresses, bcc: initialDraft.bccAddresses }
    if (replyToEmail) {
      if (!replyAll) {
        return { to: replyToEmail.fromAddress || '', cc: '', bcc: '' }
      }
      const others = [replyToEmail.toAddresses, replyToEmail.ccAddresses]
        .filter(Boolean)
        .join(', ')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => Boolean(item) && (!selfAddress || !item.toLowerCase().includes(selfAddress)))
      return {
        to: replyToEmail.fromAddress || '',
        cc: Array.from(new Set(others)).join(', '),
        bcc: ''
      }
    }
    return { to: '', cc: '', bcc: '' }
  }, [initialDraft, replyAll, replyToEmail, selfAddress])

  const initialSubject = useMemo(() => {
    if (initialDraft) return initialDraft.subject
    if (replyToEmail) return /^re:/i.test(replyToEmail.subject) ? replyToEmail.subject : `Re: ${replyToEmail.subject}`
    if (forwardOf) return /^fwd:/i.test(forwardOf.subject) ? forwardOf.subject : `Fwd: ${forwardOf.subject}`
    return ''
  }, [forwardOf, initialDraft, replyToEmail])

  const initialBodyHtml = useMemo(() => {
    if (initialDraft) return initialDraft.bodyHtml || plainTextToHtml(initialDraft.body || '')
    if (replyToEmail) return buildQuoteBlock(replyToEmail)
    if (forwardOf) return buildQuoteBlock(forwardOf, '转发的邮件')
    return ''
  }, [forwardOf, initialDraft, replyToEmail])

  const [accountId, setAccountId] = useState(
    initialDraft?.accountId || defaultAccountId || replyToEmail?.accountId || accounts[0]?.id || ''
  )
  const [to, setTo] = useState(initialRecipients.to)
  const [cc, setCc] = useState(initialRecipients.cc)
  const [bcc, setBcc] = useState(initialRecipients.bcc)
  const [showCc, setShowCc] = useState(Boolean(initialRecipients.cc))
  const [showBcc, setShowBcc] = useState(Boolean(initialRecipients.bcc))
  const [showHeaders, setShowHeaders] = useState(true)
  const [subject, setSubject] = useState(initialSubject)
  const [bodyHtml, setBodyHtml] = useState(initialBodyHtml)
  const [tone, setTone] = useState<Tone>('professional')
  const [aiHint, setAiHint] = useState('')
  const [aiGenerated, setAiGenerated] = useState(false)
  const [attachments, setAttachments] = useState<PickedAttachment[]>(() =>
    toStaged((initialDraft?.attachments || []) as Array<EmailAttachment & { path?: string }>)
  )
  const [generating, setGenerating] = useState(false)
  const [sending, setSending] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const initialRef = useRef({
    to: initialRecipients.to,
    cc: initialRecipients.cc,
    bcc: initialRecipients.bcc,
    subject: initialSubject,
    body: initialBodyHtml
  })

  const plainBody = useMemo(() => htmlToText(bodyHtml), [bodyHtml])

  const isDirty = () =>
    to !== initialRef.current.to ||
    cc !== initialRef.current.cc ||
    bcc !== initialRef.current.bcc ||
    subject !== initialRef.current.subject ||
    bodyHtml !== initialRef.current.body ||
    attachments.length > 0

  const discardNewAttachments = (list: PickedAttachment[]) => {
    const kept = new Set(
      toStaged((initialDraft?.attachments || []) as Array<EmailAttachment & { path?: string }>).map((item) => item.path)
    )
    const removable = list.filter((item) => item.path && !kept.has(item.path))
    if (removable.length > 0) void window.mailAgent.attachments.discard(removable)
  }

  const closeWithConfirm = () => {
    if (isDirty() && !window.confirm('关闭后本次编辑的内容不会保留（可先点「存草稿」）。确定关闭吗？')) return
    discardNewAttachments(attachments)
    onClose()
  }

  const handleAiDraft = async () => {
    if (!replyToEmail) return
    setGenerating(true)
    setError(null)
    try {
      const res = await window.mailAgent.ai.draftReply(replyToEmail.id, tone, aiHint)
      setSubject(res.subject)
      const quote = initialBodyHtml.includes('<blockquote') ? initialBodyHtml.slice(initialBodyHtml.indexOf('<blockquote')) : ''
      const quoteTail = quote ? `<blockquote${quote.slice('<blockquote'.length)}` : ''
      const generated = plainTextToHtml(res.body)
      setBodyHtml(quoteTail ? generated.replace(/<\/p>$/, '</p><p><br></p>') + quoteTail : generated)
      setAiGenerated(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    if (autoGenerateAi && replyToEmail) {
      void handleAiDraft()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const pickAttachments = async () => {
    try {
      const picked = await window.mailAgent.attachments.pick()
      if (picked.length > 0) setAttachments((prev) => [...prev, ...picked])
    } catch (err) {
      notifyError(err)
    }
  }

  const removeAttachment = (index: number) => {
    const target = attachments[index]
    setAttachments((prev) => prev.filter((_, i) => i !== index))
    if (target?.path) {
      const kept = toStaged((initialDraft?.attachments || []) as Array<EmailAttachment & { path?: string }>)
      if (!kept.some((item) => item.path === target.path)) {
        void window.mailAgent.attachments.discard([target])
      }
    }
  }

  const sanitizeForSend = (html: string): string =>
    DOMPurify.sanitize(html, {
      FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus']
    })

  const handleSaveDraft = async () => {
    if (!accountId) {
      setError('请选择发件账号')
      return
    }
    setSavingDraft(true)
    setError(null)
    try {
      const cleanHtml = sanitizeForSend(bodyHtml)
      await window.mailAgent.drafts.save({
        id: initialDraft?.id,
        accountId,
        toAddresses: to,
        ccAddresses: cc,
        bccAddresses: bcc,
        subject,
        body: htmlToText(cleanHtml),
        bodyHtml: cleanHtml,
        inReplyToEmailId: replyToEmail?.id || initialDraft?.inReplyToEmailId || null,
        createdBy: aiGenerated ? 'ai' : 'user',
        attachments
      })
      onSent('draft')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingDraft(false)
    }
  }

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!accountId) {
      setError('请选择发件账号')
      return
    }
    if (!to.trim()) {
      setError('请填写收件人')
      return
    }
    const invalidTo = findInvalidRecipients(to)
    if (invalidTo.length > 0) {
      setError(`收件人地址格式不正确：${invalidTo.join(', ')}`)
      return
    }
    const invalidCc = findInvalidRecipients(cc)
    if (invalidCc.length > 0) {
      setError(`抄送地址格式不正确：${invalidCc.join(', ')}`)
      return
    }
    const invalidBcc = findInvalidRecipients(bcc)
    if (invalidBcc.length > 0) {
      setError(`密送地址格式不正确：${invalidBcc.join(', ')}`)
      return
    }
    setSending(true)
    setError(null)
    try {
      const cleanHtml = sanitizeForSend(bodyHtml)
      const references = replyToEmail?.messageId || initialDraft?.inReplyToEmailId ? replyToEmail?.messageId : undefined
      await window.mailAgent.emails.send({
        accountId,
        to: to.trim(),
        cc: cc.trim() || undefined,
        bcc: bcc.trim() || undefined,
        subject: subject.trim() || '(无主题)',
        text: htmlToText(cleanHtml),
        html: cleanHtml || undefined,
        inReplyTo: replyToEmail?.messageId || undefined,
        references,
        draftId: initialDraft?.id,
        attachments
      })
      onSent('sent')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-3">
      <div className="w-full max-w-[min(900px,94vw)] h-[min(88vh,860px)] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 py-3 border-b border-[var(--separator)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[15px] font-semibold">
              {replyToEmail ? '回复邮件' : forwardOf ? '转发邮件' : initialDraft ? '编辑草稿' : '撰写新邮件'}
            </h3>
            {aiGenerated && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--ai-soft)] text-[var(--ai-accent)] font-medium">
                AI 生成，请核对
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowHeaders((prev) => !prev)}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
              title={showHeaders ? '收起收件人信息' : '展开收件人信息'}
            >
              {showHeaders ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            <button
              onClick={closeWithConfirm}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
              title="关闭"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSend} className="flex-1 flex flex-col overflow-hidden min-h-0">
          {showHeaders && (
            <div className="p-4 space-y-2.5 border-b border-[var(--separator)] shrink-0">
              <div className="flex items-center gap-2">
                <label className="w-14 text-[12px] text-[var(--label-secondary)]">发件人</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} &lt;{a.email}&gt;
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-1 shrink-0">
                  {!showCc && (
                    <button type="button" onClick={() => setShowCc(true)} className="text-[12px] text-[var(--tint-text)] hover:underline">
                      抄送
                    </button>
                  )}
                  {!showBcc && (
                    <button type="button" onClick={() => setShowBcc(true)} className="text-[12px] text-[var(--tint-text)] hover:underline">
                      密送
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="w-14 text-[12px] text-[var(--label-secondary)]">收件人</label>
                <input
                  type="text"
                  required
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="recipient@example.com，多个地址用逗号分隔"
                  className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
                />
              </div>
              {showCc && (
                <div className="flex items-center gap-2">
                  <label className="w-14 text-[12px] text-[var(--label-secondary)]">抄送</label>
                  <input
                    type="text"
                    value={cc}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="cc@example.com"
                    className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
                  />
                </div>
              )}
              {showBcc && (
                <div className="flex items-center gap-2">
                  <label className="w-14 text-[12px] text-[var(--label-secondary)]">密送</label>
                  <input
                    type="text"
                    value={bcc}
                    onChange={(e) => setBcc(e.target.value)}
                    placeholder="bcc@example.com"
                    className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
                  />
                </div>
              )}
              <div className="flex items-center gap-2">
                <label className="w-14 text-[12px] text-[var(--label-secondary)]">主题</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="邮件主题"
                  className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
                />
              </div>

              {(replyToEmail || initialDraft) && (
                <div className="pt-1.5 flex items-center gap-2">
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as Tone)}
                    className="px-2 py-1 rounded-lg bg-[var(--ai-soft)] text-[var(--ai-accent)] text-[12px] font-medium"
                  >
                    {(Object.keys(TONE_LABEL) as Tone[]).map((key) => (
                      <option key={key} value={key}>
                        {TONE_LABEL[key]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={aiHint}
                    onChange={(e) => setAiHint(e.target.value)}
                    placeholder="可选：告诉 AI 回复要点（如：同意排期，证书已准备好）"
                    className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
                  />
                  <button
                    type="button"
                    onClick={handleAiDraft}
                    disabled={generating || !replyToEmail}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[var(--ai-accent)] hover:bg-[var(--ai-accent-hover)] text-white text-[12px] font-medium disabled:opacity-50 shrink-0"
                  >
                    {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                    AI 生成
                  </button>
                </div>
              )}

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {attachments.map((item, index) => (
                    <span
                      key={`${item.path || item.filename}-${index}`}
                      className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-md bg-[var(--bg-secondary)] border border-[var(--separator)] text-[11px]"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span className="max-w-[160px] truncate">{item.filename}</span>
                      <span className="text-[var(--label-secondary)]">
                        {item.size > 0 ? Math.max(1, Math.round(item.size / 1024)) + ' KB' : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(index)}
                        className="p-0.5 rounded hover:text-red-500"
                        title="移除附件"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <RichTextEditor value={bodyHtml} onChange={setBodyHtml} minHeight={220} />

          {error && (
            <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-[12px] flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          )}

          <div className="px-4 py-3 border-t border-[var(--separator)] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={savingDraft}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-50"
              >
                {savingDraft ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                存草稿
              </button>
              <button
                type="button"
                onClick={pickAttachments}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10"
              >
                <Paperclip className="w-3.5 h-3.5" />
                添加附件
              </button>
              <span className="text-[11px] text-[var(--label-secondary)] hidden sm:inline">
                {plainBody.length} 字
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={closeWithConfirm}
                className="px-3.5 py-1.5 rounded-lg text-[12px] hover:bg-black/5 dark:hover:bg-white/10"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-50"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                发送
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
