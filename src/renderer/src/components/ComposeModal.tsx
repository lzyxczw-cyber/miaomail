import React, { useEffect, useState } from 'react'
import { X, Send, Wand2, Loader2, Save } from 'lucide-react'
import type { Account, Draft, EmailMessage } from '@shared/types'

interface ComposeModalProps {
  accounts: Account[]
  replyToEmail?: EmailMessage | null
  initialDraft?: Draft | null
  autoGenerateAi?: boolean
  onClose: () => void
  onSent: () => void
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  accounts,
  replyToEmail,
  initialDraft,
  autoGenerateAi,
  onClose,
  onSent
}) => {
  const [accountId, setAccountId] = useState(
    initialDraft?.accountId || replyToEmail?.accountId || accounts[0]?.id || ''
  )
  const [to, setTo] = useState(
    initialDraft?.toAddresses || (replyToEmail ? replyToEmail.fromAddress : '')
  )
  const [cc, setCc] = useState(initialDraft?.ccAddresses || '')
  const [subject, setSubject] = useState(
    initialDraft?.subject ||
      (replyToEmail
        ? /^re:/i.test(replyToEmail.subject)
          ? replyToEmail.subject
          : `Re: ${replyToEmail.subject}`
        : '')
  )
  const [body, setBody] = useState(initialDraft?.body || '')
  const [tone, setTone] = useState<'professional' | 'concise' | 'friendly'>('professional')
  const [aiHint, setAiHint] = useState('')
  const [generating, setGenerating] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleAiDraft = async () => {
    if (!replyToEmail) return
    setGenerating(true)
    setError(null)
    try {
      const res = await window.mailAgent.ai.draftReply(replyToEmail.id, tone, aiHint)
      setSubject(res.subject)
      setBody(res.body)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    if (autoGenerateAi && replyToEmail) {
      handleAiDraft()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSaveDraft = async () => {
    if (!accountId) return
    await window.mailAgent.drafts.save({
      id: initialDraft?.id,
      accountId,
      toAddresses: to,
      ccAddresses: cc,
      subject,
      body,
      inReplyToEmailId: replyToEmail?.id || initialDraft?.inReplyToEmailId || null
    })
    onSent()
    onClose()
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!accountId || !to.trim()) {
      setError('请选择发件账号并填写收件人')
      return
    }
    setSending(true)
    setError(null)
    try {
      await window.mailAgent.emails.send({
        accountId,
        to: to.trim(),
        cc: cc.trim() || undefined,
        subject: subject.trim() || '(无主题)',
        text: body,
        inReplyTo: replyToEmail?.messageId,
        draftId: initialDraft?.id
      })
      onSent()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[660px] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        <div className="px-5 py-3.5 border-b border-[var(--separator)] flex items-center justify-between shrink-0">
          <h3 className="text-[15px] font-semibold">
            {replyToEmail ? '回复邮件' : initialDraft ? '编辑草稿' : '撰写新邮件'}
          </h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSend} className="flex-1 flex flex-col overflow-hidden">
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
            </div>
            <div className="flex items-center gap-2">
              <label className="w-14 text-[12px] text-[var(--label-secondary)]">收件人</label>
              <input
                type="text"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="recipient@example.com"
                className="flex-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
              />
            </div>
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

            {replyToEmail && (
              <div className="pt-1.5 flex items-center gap-2">
                <select
                  value={tone}
                  onChange={(e) =>
                    setTone(e.target.value as 'professional' | 'concise' | 'friendly')
                  }
                  className="px-2 py-1 rounded-lg bg-[var(--ai-soft)] text-[var(--ai-accent)] text-[12px] font-medium"
                >
                  <option value="professional">专业礼貌</option>
                  <option value="concise">简短直接</option>
                  <option value="friendly">友好自然</option>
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
                  disabled={generating}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[var(--ai-accent)] hover:bg-[var(--ai-accent-hover)] text-white text-[12px] font-medium disabled:opacity-50 shrink-0"
                >
                  {generating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  AI 生成
                </button>
              </div>
            )}
          </div>

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="输入邮件正文…"
            className="flex-1 p-4 bg-transparent resize-none focus:outline-none text-[14px] leading-relaxed min-h-[220px]"
          />

          {error && (
            <div className="mx-4 mb-2 px-3 py-2 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-[12px]">
              {error}
            </div>
          )}

          <div className="px-4 py-3 border-t border-[var(--separator)] flex items-center justify-between shrink-0">
            <button
              type="button"
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10"
            >
              <Save className="w-3.5 h-3.5" />
              存草稿
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-1.5 rounded-lg text-[12px] hover:bg-black/5 dark:hover:bg-white/10"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                发送
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
