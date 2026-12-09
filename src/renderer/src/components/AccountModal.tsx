import React, { useState } from 'react'
import {
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  HelpCircle,
  ShieldCheck,
  Sparkles,
  Trash2
} from 'lucide-react'
import type { Account, AccountInput, MailProviderId } from '@shared/types'
import { MAIL_PROVIDER_PRESETS, detectMailProviderByEmail, type MailProviderPreset } from '@shared/presets'
import appIcon from '../assets/icon.png'

interface AccountModalProps {
  account?: Account
  onClose: () => void
  onSaved: (input: AccountInput) => Promise<unknown>
  onDeleted: (account: Account) => Promise<void>
  notify: (text: string, tone?: 'info' | 'error') => void
}

const CUSTOM_PRESET = MAIL_PROVIDER_PRESETS.find((preset) => preset.id === 'custom')!

function getTroubleshootingTips(errorMsg: string, preset?: MailProviderPreset): string[] {
  const lower = errorMsg.toLowerCase()
  const tips: string[] = []
  if (
    lower.includes('auth') ||
    lower.includes('login') ||
    lower.includes('password') ||
    lower.includes('535') ||
    lower.includes('invalid credentials') ||
    lower.includes('authentication')
  ) {
    tips.push(`请确认填写的是「${preset?.passwordLabel || '客户端授权码'}」，而不是平时登录网页版的密码。`)
    tips.push('检查授权码首尾是否不小心多复制了空格，或授权码是否已过期。')
    tips.push('确认已在邮箱网页版设置中手动开启了 IMAP/SMTP 服务。')
  } else if (
    lower.includes('timeout') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('network')
  ) {
    tips.push('请检查当前网络或代理设置是否可访问该邮箱服务器。')
    tips.push('展开「高级设置」核对 IMAP / SMTP 服务器地址、端口与 SSL 选项。')
  } else {
    tips.push('可先核对邮箱地址是否完整（含 @ 后缀），再参照上方步骤重新生成授权码。')
  }
  return tips
}

export const AccountModal: React.FC<AccountModalProps> = ({ account, onClose, onSaved, onDeleted, notify }) => {
  const editing = Boolean(account)
  const initialPreset =
    MAIL_PROVIDER_PRESETS.find((preset) => preset.id === account?.provider) || MAIL_PROVIDER_PRESETS[0]
  const [step, setStep] = useState<1 | 2>(editing ? 2 : 1)
  const [provider, setProvider] = useState<MailProviderId>(initialPreset.id)
  const [name, setName] = useState(account?.name || '')
  const [email, setEmail] = useState(account?.email || '')
  const [username, setUsername] = useState(account?.username || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [imapHost, setImapHost] = useState(account?.imapHost || initialPreset.imapHost)
  const [imapPort, setImapPort] = useState(account?.imapPort ?? initialPreset.imapPort)
  const [imapSecure, setImapSecure] = useState(account?.imapSecure ?? initialPreset.imapSecure)
  const [smtpHost, setSmtpHost] = useState(account?.smtpHost || initialPreset.smtpHost)
  const [smtpPort, setSmtpPort] = useState(account?.smtpPort ?? initialPreset.smtpPort)
  const [smtpSecure, setSmtpSecure] = useState(account?.smtpSecure ?? initialPreset.smtpSecure)
  const [showGuide, setShowGuide] = useState(!editing)
  const [showAdvanced, setShowAdvanced] = useState(account?.provider === 'custom')
  const [autoDetectedLabel, setAutoDetectedLabel] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  const currentPreset = MAIL_PROVIDER_PRESETS.find((p) => p.id === provider) || MAIL_PROVIDER_PRESETS[0]

  const applyPreset = (id: MailProviderId, advance = false) => {
    setProvider(id)
    const preset = MAIL_PROVIDER_PRESETS.find((p) => p.id === id)
    if (preset && id !== 'custom') {
      setImapHost(preset.imapHost)
      setImapPort(preset.imapPort)
      setImapSecure(preset.imapSecure)
      setSmtpHost(preset.smtpHost)
      setSmtpPort(preset.smtpPort)
      setSmtpSecure(preset.smtpSecure)
      setShowAdvanced(false)
    } else if (id === 'custom') {
      setShowAdvanced(true)
    }
    setFeedback(null)
    if (advance) {
      setShowGuide(true)
      setStep(2)
    }
  }

  const handleEmailChange = (val: string) => {
    setEmail(val)
    const detected = detectMailProviderByEmail(val)
    if (detected) {
      setAutoDetectedLabel(detected.label)
      if (detected.id !== provider) applyPreset(detected.id, false)
      return
    }
    setAutoDetectedLabel(null)
    // 未收录的域名不能沿用上一个服务商的服务器地址，否则会连错服务器
    const hasDomain = val.includes('@') && val.split('@')[1]?.includes('.')
    if (hasDomain && provider !== 'custom' && !editing) {
      applyPreset('custom', false)
    }
  }

  const buildInput = (): AccountInput => {
    // Gmail 应用专用密码经常带空格（"abcd efgh ijkl mnop"），保存前清理
    const normalizedPassword = provider === 'gmail' ? password.replace(/\s+/g, '') : password.trim()
    return {
      id: account?.id,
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
      password: normalizedPassword
    }
  }

  const validate = (): string | null => {
    if (!email.trim()) return '请填写邮箱地址'
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return '邮箱地址格式不正确'
    if (!imapHost.trim() || !smtpHost.trim()) return '请填写 IMAP / SMTP 服务器地址'
    if (!editing && !password.trim()) return `请填写${currentPreset.passwordLabel}`
    return null
  }

  const handleTest = async () => {
    const problem = validate()
    if (problem) {
      setFeedback({ ok: false, msg: problem })
      return
    }
    setTesting(true)
    setFeedback(null)
    try {
      const res = await window.mailAgent.accounts.test(buildInput())
      if (res.ok) {
        setFeedback({ ok: true, msg: 'IMAP 收件与 SMTP 发件均验证通过，可以保存并开始同步！' })
      } else {
        setFeedback({ ok: false, msg: res.error || '连接失败' })
      }
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault()
    const problem = validate()
    if (problem) {
      setFeedback({ ok: false, msg: problem })
      return
    }
    setSaving(true)
    setFeedback(null)
    try {
      const saved = await onSaved(buildInput())
      notify(editing ? '账号已更新' : '账号已添加，正在同步邮件…')
      if (!editing) {
        const id = (saved as { id?: string } | undefined)?.id
        if (id) void window.mailAgent.mail.syncAccount(id).catch(() => {})
      }
      onClose()
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!account) return
    if (!window.confirm(`删除账号 ${account.email}？本机缓存的该账号邮件与草稿会一并删除，服务器上的邮件不受影响。`)) return
    await onDeleted(account)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[620px] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-3.5 border-b border-[var(--separator)] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <img src={appIcon} alt="喵邮" className="w-6 h-6 rounded-md" draggable={false} />
            <div>
              <h3 className="text-[15px] font-semibold leading-tight">{editing ? '编辑邮箱账号' : '添加邮箱账号'}</h3>
              <p className="text-[11px] text-[var(--label-secondary)]">
                {editing
                  ? '修改服务器配置；不填授权码则沿用已保存的凭据'
                  : step === 1
                    ? '第 1 步 / 共 2 步 · 选择邮箱服务商或输入邮箱自动识别'
                    : `第 2 步 / 共 2 步 · 填写 ${currentPreset.label} 授权信息`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="关闭"
            className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!editing && (
          <div className="px-5 py-2.5 bg-[var(--bg-secondary)]/60 border-b border-[var(--separator)] flex items-center gap-3 text-[12px] shrink-0">
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`inline-flex items-center gap-1.5 font-medium transition-colors ${
                step === 1 ? 'text-[var(--tint-text)]' : 'text-[var(--label-secondary)] hover:text-[var(--label)]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-semibold ${
                  step === 1 ? 'bg-[var(--tint)] text-white' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {step === 1 ? '1' : '✓'}
              </span>
              选择邮箱
            </button>
            <span className="h-px flex-1 bg-[var(--separator)]" />
            <span
              className={`inline-flex items-center gap-1.5 font-medium ${
                step === 2 ? 'text-[var(--tint-text)]' : 'text-[var(--label-secondary)]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-semibold ${
                  step === 2 ? 'bg-[var(--tint)] text-white' : 'bg-black/8 dark:bg-white/10 text-[var(--label-secondary)]'
                }`}
              >
                2
              </span>
              授权与连接
            </span>
          </div>
        )}

        {step === 1 ? (
          <div className="p-5 space-y-5 overflow-y-auto">
            <div>
              <label htmlFor="quick-email" className="block text-[12px] font-medium mb-1.5">
                输入邮箱地址（自动匹配常用服务商）
              </label>
              <div className="flex gap-2">
                <input
                  id="quick-email"
                  type="email"
                  value={email}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      setStep(2)
                    }
                  }}
                  placeholder="例如：you@qq.com、name@163.com、you@gmail.com"
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[12px] font-medium shrink-0 transition-colors"
                >
                  下一步
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {autoDetectedLabel && (
                <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[var(--ai-accent)] font-medium">
                  <Sparkles className="w-3 h-3" />
                  已自动识别为「{autoDetectedLabel}」，点击「下一步」查看获取授权码指引
                </p>
              )}
              {!autoDetectedLabel && email.includes('@') && provider === 'custom' && (
                <p className="mt-1.5 text-[11px] text-[var(--label-secondary)]">
                  未识别到内置服务商，已切换为「自定义 IMAP / SMTP」，请在下一步填写服务器地址。
                </p>
              )}
            </div>

            <div>
              <div className="text-[12px] font-medium mb-2 text-[var(--label-secondary)]">或直接选择你的邮箱服务商</div>
              <div className="grid grid-cols-3 gap-2">
                {MAIL_PROVIDER_PRESETS.map((p) => {
                  const active = provider === p.id
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => applyPreset(p.id, true)}
                      className={`p-3 rounded-xl text-left border transition-all group ${
                        active
                          ? 'border-[var(--tint)] bg-[var(--tint-soft)]'
                          : 'border-[var(--separator)] hover:border-[var(--tint)]/50 hover:bg-[var(--bg-secondary)]'
                      }`}
                    >
                      <div className={`text-[13px] font-medium ${active ? 'text-[var(--tint-text)]' : 'text-[var(--label)]'}`}>
                        {p.label}
                      </div>
                      <div className="text-[11px] text-[var(--label-secondary)] mt-0.5 truncate">{p.badge}</div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] text-[11px] text-[var(--label-secondary)]">
              <ShieldCheck className="w-4 h-4 text-[var(--ai-accent)] shrink-0" />
              <span>喵邮采用本地优先架构，邮箱密码/授权码通过 macOS 钥匙串加密保存在本机，不会上传至任何第三方服务器。</span>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)]">
              <div>
                <div className="text-[13px] font-semibold">{currentPreset.label}</div>
                <div className="text-[11px] text-[var(--label-secondary)]">
                  {provider === 'custom'
                    ? '请在下方的服务器配置中填入 IMAP / SMTP 地址'
                    : `已自动配置 ${imapHost}:${imapPort} · ${smtpHost}:${smtpPort}`}
                </div>
              </div>
              {!editing && (
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-[12px] font-medium text-[var(--tint-text)] hover:underline shrink-0"
                >
                  更换服务商
                </button>
              )}
            </div>

            <div className="rounded-xl border border-[var(--tint)]/25 bg-[var(--tint-soft)]/55 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="w-full px-3.5 py-2.5 flex items-center justify-between text-left"
              >
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tint-text)]">
                  <HelpCircle className="w-3.5 h-3.5" />
                  如何获取「{currentPreset.passwordLabel}」？（3 步完成）
                </span>
                {showGuide ? (
                  <ChevronDown className="w-4 h-4 text-[var(--tint-text)]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--tint-text)]" />
                )}
              </button>

              {showGuide && (
                <div className="px-3.5 pb-3 pt-0.5 space-y-2">
                  <ol className="space-y-1.5 text-[12px] text-[var(--label)]/90 leading-relaxed">
                    {currentPreset.guideSteps.map((text, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="w-4 h-4 rounded-full bg-[var(--tint)] text-white text-[10px] font-semibold inline-flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>
                  {currentPreset.helpUrl && (
                    <div className="pt-1">
                      <a
                        href={currentPreset.helpUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[11px] font-medium text-[var(--tint-text)] hover:border-[var(--tint)] transition-colors"
                      >
                        {currentPreset.helpLabel || '打开网页版设置'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="acc-email" className="block text-[12px] font-medium mb-1">
                    邮箱地址 *
                  </label>
                  <input
                    id="acc-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    placeholder={currentPreset.emailPlaceholder}
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[13px]"
                  />
                </div>
                <div>
                  <label htmlFor="acc-name" className="block text-[12px] font-medium mb-1">
                    备注名称（选填）
                  </label>
                  <input
                    id="acc-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：工作邮箱 / 个人常用"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[13px]"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="acc-password" className="block text-[12px] font-medium mb-1">
                  {currentPreset.passwordLabel} {editing ? '（留空则不变）' : '*'}
                </label>
                <div className="relative">
                  <input
                    id="acc-password"
                    type={showPassword ? 'text' : 'password'}
                    required={!editing}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={editing ? '不修改请留空' : currentPreset.passwordPlaceholder}
                    className="w-full pl-3 pr-9 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? '隐藏授权码' : '显示授权码'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--label-secondary)] hover:text-[var(--label)]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--separator)] overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full px-3.5 py-2 flex items-center justify-between text-[12px] text-[var(--label-secondary)] hover:text-[var(--label)] bg-[var(--bg-secondary)]/50"
              >
                <span className="font-medium">高级设置（IMAP / SMTP 服务器、端口与用户名）</span>
                {showAdvanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>

              {showAdvanced && (
                <div className="p-3.5 space-y-3 border-t border-[var(--separator)]">
                  <div>
                    <label className="block text-[12px] font-medium mb-1">登录用户名（留空则默认与邮箱地址一致）</label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="默认同邮箱地址"
                      className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[12px]"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="col-span-2">
                      <label className="block text-[12px] font-medium mb-1">IMAP 服务器</label>
                      <input
                        type="text"
                        value={imapHost}
                        onChange={(e) => setImapHost(e.target.value)}
                        placeholder="imap.example.com"
                        className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium mb-1">IMAP 端口</label>
                      <input
                        type="number"
                        value={imapPort}
                        onChange={(e) => setImapPort(Number(e.target.value))}
                        className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[12px]"
                      />
                    </div>

                    <div className="col-span-2">
                      <label className="block text-[12px] font-medium mb-1">SMTP 服务器</label>
                      <input
                        type="text"
                        value={smtpHost}
                        onChange={(e) => setSmtpHost(e.target.value)}
                        placeholder="smtp.example.com"
                        className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium mb-1">SMTP 端口</label>
                      <input
                        type="number"
                        value={smtpPort}
                        onChange={(e) => setSmtpPort(Number(e.target.value))}
                        className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] focus:border-[var(--tint)] focus:outline-none text-[12px]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-5 text-[12px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={imapSecure} onChange={(e) => setImapSecure(e.target.checked)} />
                      IMAP 启用 SSL/TLS
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} />
                      SMTP 启用 SSL/TLS
                    </label>
                  </div>
                </div>
              )}
            </div>

            {feedback && (
              <div
                className={`px-3.5 py-2.5 rounded-xl text-[12px] space-y-1.5 ${
                  feedback.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400'
                }`}
              >
                <div className="flex items-start gap-2 font-medium">
                  {feedback.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{feedback.msg}</span>
                </div>
                {!feedback.ok && (
                  <ul className="pl-6 list-disc space-y-0.5 text-[11px] opacity-90">
                    {getTroubleshootingTips(feedback.msg, currentPreset).map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-2.5 border-t border-[var(--separator)]">
              <div className="flex items-center gap-2">
                {!editing && (
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    上一步
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-50"
                >
                  {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  测试连接
                </button>
                {editing && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[12px] text-red-600 dark:text-red-400 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除账号
                  </button>
                )}
              </div>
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
                  className="px-4 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-50 transition-colors"
                >
                  {saving ? '保存中…' : editing ? '保存修改' : '保存并同步'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
