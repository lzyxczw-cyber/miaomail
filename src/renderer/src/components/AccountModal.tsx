import React, { useState } from 'react'
import { X, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'
import type { AccountInput, MailProviderId } from '@shared/types'
import { MAIL_PROVIDER_PRESETS } from '@shared/presets'

interface AccountModalProps {
  onClose: () => void
  onSaved: () => void
}

export const AccountModal: React.FC<AccountModalProps> = ({ onClose, onSaved }) => {
  const defaultPreset = MAIL_PROVIDER_PRESETS[0]
  const [provider, setProvider] = useState<MailProviderId>(defaultPreset.id)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [imapHost, setImapHost] = useState(defaultPreset.imapHost)
  const [imapPort, setImapPort] = useState(defaultPreset.imapPort)
  const [imapSecure, setImapSecure] = useState(defaultPreset.imapSecure)
  const [smtpHost, setSmtpHost] = useState(defaultPreset.smtpHost)
  const [smtpPort, setSmtpPort] = useState(defaultPreset.smtpPort)
  const [smtpSecure, setSmtpSecure] = useState(defaultPreset.smtpSecure)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  const currentPreset = MAIL_PROVIDER_PRESETS.find((p) => p.id === provider)

  const handleSelectProvider = (id: MailProviderId) => {
    setProvider(id)
    const preset = MAIL_PROVIDER_PRESETS.find((p) => p.id === id)
    if (preset && id !== 'custom') {
      setImapHost(preset.imapHost)
      setImapPort(preset.imapPort)
      setImapSecure(preset.imapSecure)
      setSmtpHost(preset.smtpHost)
      setSmtpPort(preset.smtpPort)
      setSmtpSecure(preset.smtpSecure)
    }
    setFeedback(null)
  }

  const buildInput = (): AccountInput => ({
    name: name.trim() || email.trim(),
    email: email.trim(),
    provider,
    imapHost: imapHost.trim(),
    imapPort: Number(imapPort),
    imapSecure,
    smtpHost: smtpHost.trim(),
    smtpPort: Number(smtpPort),
    smtpSecure,
    username: username.trim() || email.trim(),
    password
  })

  const handleTest = async () => {
    setTesting(true)
    setFeedback(null)
    try {
      const res = await window.mailAgent.accounts.test(buildInput())
      if (res.ok) {
        setFeedback({ ok: true, msg: 'IMAP 与 SMTP 连接均验证通过！' })
      } else {
        setFeedback({ ok: false, msg: res.error || '连接失败' })
      }
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !imapHost.trim() || !smtpHost.trim() || !password) {
      setFeedback({ ok: false, msg: '请完整填写邮箱地址、服务器信息和授权码/密码。' })
      return
    }
    setSaving(true)
    try {
      const saved = await window.mailAgent.accounts.save(buildInput())
      window.mailAgent.mail.syncAccount(saved.id).catch(() => {})
      onSaved()
      onClose()
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[540px] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--separator)] flex items-center justify-between">
          <h3 className="text-[15px] font-semibold">添加邮箱账号</h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <div>
            <label className="block text-[12px] font-medium mb-1.5">选择邮箱服务商</label>
            <div className="grid grid-cols-3 gap-1.5">
              {MAIL_PROVIDER_PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => handleSelectProvider(p.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[12px] text-left border transition-colors ${
                    provider === p.id
                      ? 'border-[#0088FF] bg-[#0088FF]/10 text-[#0088FF] font-medium'
                      : 'border-[var(--separator)] hover:bg-[var(--bg-secondary)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            {currentPreset?.hint && (
              <p className="mt-2 text-[11px] text-[var(--label-secondary)] bg-[var(--bg-secondary)] px-3 py-2 rounded-lg">
                {currentPreset.hint}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1">邮箱地址 *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[#0088FF] focus:outline-none text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1">显示名称</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：工作邮箱"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[#0088FF] focus:outline-none text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-medium mb-1">密码 / 授权码 *</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="加密存于 macOS 钥匙串"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[#0088FF] focus:outline-none text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1">登录用户名（可选）</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="默认同邮箱地址"
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[#0088FF] focus:outline-none text-[13px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-1">
            <div className="col-span-2">
              <label className="block text-[12px] font-medium mb-1">IMAP 服务器</label>
              <input
                type="text"
                value={imapHost}
                onChange={(e) => setImapHost(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1">IMAP 端口</label>
              <input
                type="number"
                value={imapPort}
                onChange={(e) => setImapPort(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
              />
            </div>

            <div className="col-span-2">
              <label className="block text-[12px] font-medium mb-1">SMTP 服务器</label>
              <input
                type="text"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium mb-1">SMTP 端口</label>
              <input
                type="number"
                value={smtpPort}
                onChange={(e) => setSmtpPort(Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
              />
            </div>
          </div>

          {feedback && (
            <div
              className={`flex items-start gap-2 px-3 py-2 rounded-lg text-[12px] ${
                feedback.ok
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'bg-red-500/10 text-red-600 dark:text-red-400'
              }`}
            >
              {feedback.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{feedback.msg}</span>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-[var(--separator)]">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-50"
            >
              {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              测试连接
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
                disabled={saving}
                className="px-4 py-1.5 rounded-lg text-[12px] font-medium bg-[#0088FF] hover:bg-[#0077E6] text-white disabled:opacity-50"
              >
                {saving ? '保存中…' : '保存并同步'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
