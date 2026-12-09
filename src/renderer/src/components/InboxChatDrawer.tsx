import React, { useRef, useState } from 'react'
import { X, Send, Sparkles, Loader2, Mail } from 'lucide-react'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  refs?: Array<{ id: string; subject: string; fromName: string; date: string }>
}

interface InboxChatDrawerProps {
  onClose: () => void
  onOpenEmailById: (emailId: string) => void
}

/** 把模型输出按纯文本渲染：支持换行、短列表，避免把 ** 号原样显示 */
function renderPlainText(content: string) {
  const cleaned = content.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')
  const lines = cleaned.split(/\n+/)
  return lines.map((line, index) => {
    const trimmed = line.trim()
    if (!trimmed) return <div key={index} className="h-1.5" />
    const bullet = trimmed.match(/^[-*•]\s+(.*)$/)
    if (bullet) {
      return (
        <div key={index} className="flex items-start gap-1.5">
          <span className="mt-[7px] w-1 h-1 rounded-full bg-current opacity-50 shrink-0" />
          <span>{bullet[1]}</span>
        </div>
      )
    }
    const numbered = trimmed.match(/^(\d+)[.、)]\s*(.*)$/)
    if (numbered) {
      return (
        <div key={index} className="flex items-start gap-1.5">
          <span className="shrink-0 opacity-70">{numbered[1]}.</span>
          <span>{numbered[2]}</span>
        </div>
      )
    }
    return <div key={index}>{trimmed}</div>
  })
}

export const InboxChatDrawer: React.FC<InboxChatDrawerProps> = ({ onClose, onOpenEmailById }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content:
        '你好！我可以基于你本地同步的邮件回答问题，例如：“最近有哪些需要我回复的邮件？”或“查一下阿里云发票金额”。'
    }
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef = useRef<HTMLDivElement | null>(null)

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault()
    const question = input.trim()
    if (!question || loading) return

    const history = messages
      .filter((message) => message.role === 'user' || message.role === 'assistant')
      .map((message) => ({ role: message.role, content: message.content }))
    setMessages((prev) => [...prev, { role: 'user', content: question }])
    setInput('')
    setLoading(true)

    try {
      const res = await window.mailAgent.ai.chatInbox(question, history)
      setMessages((prev) => [...prev, { role: 'assistant', content: res.answer, refs: res.referencedEmails }])
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const friendly = message
        .replace(/^Error invoking remote method '[^']+':\s*/, '')
        .replace(/^Error:\s*/, '')
        .replace(/^AI_RetryError:\s*/, '')
      setMessages((prev) => [...prev, { role: 'assistant', content: `调用 AI 失败：${friendly}` }])
    } finally {
      setLoading(false)
      window.setTimeout(() => bottomRef.current?.scrollIntoView({ block: 'end' }), 60)
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-[390px] bg-[var(--bg)] border-l border-[var(--separator)] shadow-2xl flex flex-col">
      <div className="h-[46px] app-drag px-4 border-b border-[var(--separator)] flex items-center justify-between shrink-0">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[14px]">
          <Sparkles className="w-4 h-4 text-[var(--ai-accent)]" />
          问收件箱 AI
        </span>
        <button
          onClick={onClose}
          aria-label="关闭"
          className="app-no-drag p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 select-text">
        {messages.map((message, index) => (
          <div key={index} className={`flex flex-col ${message.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                message.role === 'user'
                  ? 'bg-[var(--tint)] text-white whitespace-pre-wrap'
                  : 'bg-[var(--bg-secondary)] text-[var(--label)] space-y-0.5'
              }`}
            >
              {message.role === 'user' ? message.content : renderPlainText(message.content)}
            </div>
            {message.refs && message.refs.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1 max-w-[92%]">
                {message.refs.map((ref) => (
                  <button
                    key={ref.id}
                    onClick={() => onOpenEmailById(ref.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] bg-[var(--ai-soft)] text-[var(--ai-accent)] hover:bg-[var(--ai-soft-hover)] max-w-full truncate"
                    title={ref.fromName}
                  >
                    <Mail className="w-3 h-3 shrink-0" />
                    <span className="truncate">{ref.subject}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="inline-flex items-center gap-1.5 text-[12px] text-[var(--label-secondary)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            正在检索本地邮件并思考…
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={handleSend} className="p-3 border-t border-[var(--separator)] flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="问任何关于你邮件的问题…"
          className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px] focus:border-[var(--tint)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          aria-label="发送"
          className="p-2 rounded-xl bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-40"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  )
}
