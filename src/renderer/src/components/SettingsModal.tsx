import { ReportSettings } from './ReportSettings'
import React, { useEffect, useRef, useState } from 'react'
import {
  X,
  Sparkles,
  Cpu,
  ListChecks,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  Plus
} from 'lucide-react'
import type { AiCategory, AiConfig, AiRule, McpStatus } from '@shared/types'
import { AI_CATEGORY_META, AI_PROVIDER_PRESETS } from '@shared/presets'

interface SettingsModalProps {
  initialTab?: 'ai' | 'rules' | 'mcp' | 'report'
  onClose: () => void
  onMcpUpdated: (status: McpStatus) => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = 'ai',
  onClose,
  onMcpUpdated
}) => {
  const [tab, setTab] = useState<'ai' | 'rules' | 'mcp' | 'report'>(initialTab)

  // AI config state
  const [aiCfg, setAiCfg] = useState<AiConfig | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [aiTesting, setAiTesting] = useState(false)
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; msg: string } | null>(null)

  const [models, setModels] = useState<string[]>([])
  const [modelStatus, setModelStatus] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const modelRequest = useRef(0)
  useEffect(() => {
    modelRequest.current++
    setModels([])
    setModelStatus('')
    setLoadingModels(false)
    return () => { modelRequest.current++ }
  }, [aiCfg?.provider, aiCfg?.baseUrl, apiKeyInput])

  const fetchModels = async () => {
    if (!aiCfg) return
    const request = ++modelRequest.current
    setLoadingModels(true)
    setModelStatus('')
    try {
      const ids = await window.mailAgent.ai.listModels({
        provider: aiCfg.provider, baseUrl: aiCfg.baseUrl, apiKey: apiKeyInput
      })
      if (request !== modelRequest.current) return
      setModels(ids)
      setModelStatus(ids.length ? `已获取 ${ids.length} 个模型` : '服务未返回可选模型，可手动填写')
    } catch (error) {
      if (request === modelRequest.current) setModelStatus(String(error).replace(/^.*?Error: (?:Error: )?/, ''))
    } finally {
      if (request === modelRequest.current) setLoadingModels(false)
    }
  }

  // Rules state
  const [rules, setRules] = useState<AiRule[]>([])
  const [newRuleName, setNewRuleName] = useState('')
  const [newRuleInstruction, setNewRuleInstruction] = useState('')
  const [newRuleAction, setNewRuleAction] = useState<AiRule['action']>('categorize')
  const [newRuleCategory, setNewRuleCategory] = useState<AiCategory>('finance')

  // MCP state
  const [mcp, setMcp] = useState<McpStatus | null>(null)
  const [mcpPort, setMcpPort] = useState(3847)
  const [agent, setAgent] = useState<'codex' | 'cursor' | 'claude'>('codex')
  const [settingUp, setSettingUp] = useState(false)
  const [setupMessage, setSetupMessage] = useState('')
  const setupAgent = async (action: 'install' | 'share' | 'copy') => {
    setSettingUp(true)
    setSetupMessage('')
    try {
      await window.mailAgent.mcp.configureAgent(agent, action)
      setSetupMessage({ install: '已配置，请重新加载目标客户端。', share: '请选择接收配置指令的应用。', copy: '已复制，可粘贴到本机 Agent 的对话中。' }[action])
    } catch (err) {
      setSetupMessage(String(err).replace(/^.*?Error: (?:Error: )?/, ''))
    } finally { setSettingUp(false) }
  }
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    window.mailAgent.ai.getConfig().then((c) => setAiCfg(c))
    window.mailAgent.rules.list().then((r) => setRules(r))
    window.mailAgent.mcp.getStatus().then((s) => {
      setMcp(s)
      setMcpPort(s.port)
    })
  }, [])

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey(null), 1800)
  }

  const handleApplyAiPreset = (presetId: string) => {
    const p = AI_PROVIDER_PRESETS.find((item) => item.id === presetId)
    if (!p || !aiCfg) return
    setAiCfg({
      ...aiCfg,
      provider: p.provider,
      baseUrl: p.baseUrl,
      model: p.defaultModel,
      fastModel: p.defaultFastModel
    })
    setAiFeedback(null)
  }

  const handleSaveAi = async () => {
    if (!aiCfg) return
    const saved = await window.mailAgent.ai.saveConfig({
      ...aiCfg,
      apiKey: apiKeyInput.trim() || undefined
    })
    setAiCfg(saved)
    setApiKeyInput('')
    setAiFeedback({ ok: true, msg: 'AI 配置已加密保存至本机钥匙串。' })
  }

  const handleTestAi = async () => {
    if (!aiCfg) return
    setAiTesting(true)
    setAiFeedback(null)
    try {
      const res = await window.mailAgent.ai.testConnection({
        ...aiCfg,
        apiKey: apiKeyInput.trim() || undefined
      })
      if (res.ok) {
        setAiFeedback({ ok: true, msg: `连接成功！模型回复：${res.reply}` })
      } else {
        setAiFeedback({ ok: false, msg: res.error || '测试失败' })
      }
    } finally {
      setAiTesting(false)
    }
  }

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newRuleName.trim() || !newRuleInstruction.trim()) return
    await window.mailAgent.rules.save({
      name: newRuleName.trim(),
      instruction: newRuleInstruction.trim(),
      action: newRuleAction,
      targetCategory: newRuleAction === 'categorize' ? newRuleCategory : null,
      enabled: true
    })
    setNewRuleName('')
    setNewRuleInstruction('')
    setRules(await window.mailAgent.rules.list())
  }

  const handleToggleRule = async (rule: AiRule) => {
    await window.mailAgent.rules.save({ ...rule, enabled: !rule.enabled })
    setRules(await window.mailAgent.rules.list())
  }

  const handleDeleteRule = async (id: string) => {
    await window.mailAgent.rules.delete(id)
    setRules(await window.mailAgent.rules.list())
  }

  const handleUpdateMcp = async (patch: {
    enabled?: boolean
    port?: number
    allowSendEmail?: boolean
  }) => {
    const status = await window.mailAgent.mcp.updateConfig(patch)
    setMcp(status)
    setMcpPort(status.port)
    onMcpUpdated(status)
  }

  const handleRotateToken = async () => {
    const status = await window.mailAgent.mcp.rotateToken()
    setMcp(status)
    onMcpUpdated(status)
  }

  const httpConfigSnippet = mcp
    ? JSON.stringify(
        {
          mcpServers: {
            miaomail: {
              url: mcp.endpointUrl,
              headers: {
                Authorization: `Bearer ${mcp.token}`
              }
            }
          }
        },
        null,
        2
      )
    : ''

  const stdioConfigSnippet = mcp
    ? JSON.stringify(
        {
          mcpServers: {
            miaomail: {
              command: 'node',
              args: [mcp.bridgeScriptPath],
              env: {
                MIAOMAIL_MCP_URL: mcp.endpointUrl,
                MIAOMAIL_MCP_TOKEN: mcp.token
              }
            }
          }
        },
        null,
        2
      )
    : ''

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-[700px] h-[82vh] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col">
        {/* Header + Tabs */}
        <div className="px-5 pt-3.5 pb-0 border-b border-[var(--separator)] shrink-0">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[15px] font-semibold">设置与 Agent 互联</h3>
            <button
              onClick={onClose}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-4">
            {[
              { id: 'ai', label: 'AI 模型 (BYOK)', icon: Sparkles },
              { id: 'rules', label: '智能分拣规则', icon: ListChecks },
              { id: 'report', label: '邮件简报', icon: Clock },
              { id: 'mcp', label: 'MCP 服务 (Agent 互联)', icon: Cpu }
            ].map((t) => {
              const Icon = t.icon
              const active = tab === t.id
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id as 'ai' | 'rules' | 'mcp' | 'report')}
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-[13px] font-medium border-b-2 transition-colors ${
                    active
                      ? 'border-[var(--tint)] text-[var(--tint-text)]'
                      : 'border-transparent text-[var(--label-secondary)] hover:text-[var(--label)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'report' && <ReportSettings />}
          {tab === 'ai' && aiCfg && (
            <div className="space-y-4">
              <div>
                <label className="block text-[12px] font-medium mb-1.5">快速选择模型服务商</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {AI_PROVIDER_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleApplyAiPreset(p.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[12px] border text-left transition-colors ${
                        aiCfg.baseUrl === p.baseUrl && aiCfg.provider === p.provider
                          ? 'border-[var(--tint)] bg-[var(--tint-soft)] text-[var(--tint-text)] font-medium'
                          : 'border-[var(--separator)] hover:bg-[var(--bg-secondary)]'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1">接口协议</label>
                  <select
                    value={aiCfg.provider}
                    onChange={(e) =>
                      setAiCfg({ ...aiCfg, provider: e.target.value as AiConfig['provider'] })
                    }
                    className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                  >
                    <option value="openai-compatible">OpenAI 兼容接口</option>
                    <option value="anthropic">Anthropic Claude 原生</option>
                    <option value="google">Google Gemini 原生</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[12px] font-medium mb-1">Base URL</label>
                  <input
                    type="text"
                    value={aiCfg.baseUrl}
                    onChange={(e) => setAiCfg({ ...aiCfg, baseUrl: e.target.value })}
                    placeholder="https://api.deepseek.com/v1"
                    className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium mb-1">
                  API Key{' '}
                  {aiCfg.hasApiKey && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-normal">
                      （已加密保存，留空则保持不变）
                    </span>
                  )}
                </label>
                <div className="flex items-center gap-2">
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={aiCfg.hasApiKey ? '••••••••••••••••' : 'sk-...（本地 Ollama 可留空）'}
                  className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                />
                <button type="button" onClick={fetchModels} disabled={loadingModels}
                  className="shrink-0 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]">
                  {loadingModels ? '获取中…' : '获取模型'}
                </button>
                </div>
                <p role="status" className="text-xs text-[var(--label-secondary)]">{modelStatus}</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {(['model', 'fastModel'] as const).map(field => {
                  const label = field === 'model' ? '主力模型（写作 / 问答）' : '轻量模型（自动分类 / 摘要）'
                  const style = 'w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]'
                  return <div key={field} className="space-y-1">
                    <label htmlFor={field} className="block text-[12px] font-medium">{label}</label>
                    {models.length > 0 && <select aria-label={label + '列表'} className={style}
                      value={models.includes(aiCfg[field]) ? aiCfg[field] : ''}
                      onChange={e => setAiCfg({ ...aiCfg, [field]: e.target.value })}>
                      <option value="" disabled>从列表选择</option>
                      {models.map(id => <option key={id} value={id}>{id}</option>)}
                    </select>}
                    <input id={field} type="text" value={aiCfg[field]} className={style}
                      onChange={e => setAiCfg({ ...aiCfg, [field]: e.target.value })} />
                  </div>
                })}
              </div>

              <label className="flex items-center gap-2 text-[13px] pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiCfg.autoTriageOnSync}
                  onChange={(e) => setAiCfg({ ...aiCfg, autoTriageOnSync: e.target.checked })}
                  className="rounded"
                />
                每 5 分钟同步邮箱，由 AI 自动分类、生成摘要并拦截垃圾邮件
              </label>

              {aiFeedback && (
                <div
                  className={`flex items-start gap-2 px-3 py-2 rounded-lg text-[12px] ${
                    aiFeedback.ok
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {aiFeedback.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{aiFeedback.msg}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[var(--separator)]">
                <button
                  type="button"
                  onClick={handleTestAi}
                  disabled={aiTesting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10"
                >
                  {aiTesting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  测试连通性
                </button>
                <button
                  type="button"
                  onClick={handleSaveAi}
                  className="px-4 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white"
                >
                  保存配置
                </button>
              </div>
            </div>
          )}

          {tab === 'rules' && (
            <div className="space-y-4">
              <p className="text-[12px] text-[var(--label-secondary)]">
                用自然语言定义收件箱自动化规则。AI 在分析新邮件时会评估已启用的规则并自动执行动作。
              </p>

              <form
                onSubmit={handleAddRule}
                className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] space-y-2.5"
              >
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={newRuleName}
                    onChange={(e) => setNewRuleName(e.target.value)}
                    placeholder="规则名称（如：发票自动归类）"
                    className="px-3 py-1.5 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[12px]"
                  />
                  <div className="flex items-center gap-1.5">
                    <select
                      value={newRuleAction}
                      onChange={(e) => setNewRuleAction(e.target.value as AiRule['action'])}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[12px]"
                    >
                      <option value="categorize">归入分类</option>
                      <option value="archive">自动归档</option>
                      <option value="star">自动加星标</option>
                      <option value="mark_read">自动标为已读</option>
                    </select>
                    {newRuleAction === 'categorize' && (
                      <select
                        value={newRuleCategory}
                        onChange={(e) => setNewRuleCategory(e.target.value as AiCategory)}
                        className="px-2 py-1.5 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[12px]"
                      >
                        {Object.entries(AI_CATEGORY_META).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newRuleInstruction}
                    onChange={(e) => setNewRuleInstruction(e.target.value)}
                    placeholder="自然语言条件，例如：包含电子发票、账单扣款或报销凭证的邮件"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[12px]"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[12px] font-medium shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    添加规则
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {rules.length === 0 ? (
                  <div className="text-center py-6 text-[12px] text-[var(--label-secondary)]">
                    暂无自定义规则
                  </div>
                ) : (
                  rules.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-[var(--separator)]"
                    >
                      <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[13px]">{r.name}</span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--label-secondary)]">
                            {r.action === 'archive'
                              ? '自动归档'
                              : r.action === 'star'
                                ? '加星标'
                                : r.action === 'mark_read'
                                  ? '标为已读'
                                  : `归类：${r.targetCategory ? AI_CATEGORY_META[r.targetCategory].label : ''}`}
                          </span>
                        </div>
                        <p className="text-[12px] text-[var(--label-secondary)] mt-0.5 truncate">
                          {r.instruction}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="checkbox"
                          checked={r.enabled}
                          onChange={() => handleToggleRule(r)}
                        />
                        <button
                          onClick={() => handleDeleteRule(r.id)}
                          className="p-1 text-[var(--label-secondary)] hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'mcp' && mcp && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${mcp.running ? 'bg-emerald-500' : 'bg-zinc-400'}`}
                    />
                    <span className="font-semibold text-[13px]">
                      本地 MCP Server {mcp.running ? '运行中' : '已停止'}
                    </span>
                  </div>
                  <p className="text-[12px] text-[var(--label-secondary)] mt-0.5">
                    仅监听本机回环地址 <code className="font-mono">{mcp.endpointUrl}</code>，供其他 AI Agent 安全读取与协同处理邮件。
                  </p>
                </div>
                <button
                  onClick={() => handleUpdateMcp({ enabled: !mcp.running })}
                  className={`px-3 py-1.5 rounded-lg text-[12px] font-medium ${
                    mcp.running
                      ? 'bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/15'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {mcp.running ? '停止服务' : '启动服务'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1">监听端口</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      value={mcpPort}
                      onChange={(e) => setMcpPort(Number(e.target.value))}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
                    />
                    <button
                      onClick={() => handleUpdateMcp({ port: mcpPort })}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 text-[12px]"
                    >
                      应用
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-medium mb-1">Bearer Token（鉴权密钥）</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={mcp.token}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[11px] font-mono"
                    />
                    <button
                      onClick={handleRotateToken}
                      title="重置 Token"
                      className="p-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <label className="flex items-center justify-between p-3 rounded-xl border border-[var(--separator)] cursor-pointer">
                <div>
                  <div className="text-[13px] font-medium">允许外部 Agent 通过 MCP 直接发送邮件</div>
                  <div className="text-[11px] text-[var(--label-secondary)]">
                    默认关闭（推荐）。关闭时外部 Agent 仅可调用 create_draft 生成草稿供你人工审核。
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={mcp.allowSendEmail}
                  onChange={(e) => handleUpdateMcp({ allowSendEmail: e.target.checked })}
                />
              </label>

              <section className="p-3 rounded-xl border border-[var(--separator)] space-y-2">
                <label htmlFor="agent-client" className="block text-[13px] font-medium">连接本机 Agent</label>
                <div className="flex items-center flex-wrap gap-2 text-[12px]">
                  <select id="agent-client" value={agent} disabled={settingUp} onChange={e => {
                    setAgent(e.target.value as typeof agent)
                    setSetupMessage('')
                  }} className="px-2 py-1.5 rounded-lg bg-[var(--bg-secondary)]">
                    <option value="codex">Codex</option><option value="cursor">Cursor</option><option value="claude">Claude Desktop</option>
                  </select>
                  <button disabled={settingUp || !mcp.running} onClick={() => setupAgent('install')}
                    className="px-3 py-1.5 rounded-lg bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-40">一键配置</button>
                  <button disabled={settingUp || !mcp.running} onClick={() => setupAgent('share')}
                    className="px-2 py-1.5 text-[var(--tint-text)] hover:underline">发送给 Agent…</button>
                  <button disabled={settingUp || !mcp.running} onClick={() => setupAgent('copy')}
                    className="px-2 py-1.5 text-[var(--tint-text)] hover:underline">复制配置指令</button>
                </div>
                {setupMessage && <p role="status" className="text-[12px]">{setupMessage}</p>}
              </section>

              {/* Config Snippets */}
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[12px] font-medium">
                      方式 A：Streamable HTTP 配置（Cursor / Antigravity / 现代 MCP 客户端）
                    </span>
                    <button
                      onClick={() => copyText('http', httpConfigSnippet)}
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--tint-text)] hover:underline"
                    >
                      {copiedKey === 'http' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'http' ? '已复制' : '复制 JSON'}
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] text-[11px] font-mono overflow-x-auto select-text">
                    {httpConfigSnippet}
                  </pre>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[12px] font-medium">
                      方式 B：Stdio 桥接配置（Claude Desktop 等仅支持 Stdio 的客户端）
                    </span>
                    <button
                      onClick={() => copyText('stdio', stdioConfigSnippet)}
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--tint-text)] hover:underline"
                    >
                      {copiedKey === 'stdio' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === 'stdio' ? '已复制' : '复制 JSON'}
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] text-[11px] font-mono overflow-x-auto select-text">
                    {stdioConfigSnippet}
                  </pre>
                </div>
              </div>

              {/* Recent MCP Activity */}
              <div>
                <div className="text-[12px] font-medium mb-1.5">最近外部 Agent 调用记录</div>
                {mcp.recentLogs.length === 0 ? (
                  <div className="text-[12px] text-[var(--label-secondary)] p-3 rounded-xl bg-[var(--bg-secondary)]">
                    暂无调用记录。其他 Agent 接入后，每次搜索、读取或创建草稿都会实时显示在这里。
                  </div>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {mcp.recentLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] text-[11px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`font-mono font-semibold ${
                              log.status === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
                            }`}
                          >
                            {log.tool}
                          </span>
                          <span className="truncate text-[var(--label-secondary)]">{log.summary}</span>
                        </div>
                        <span className="text-[10px] text-[var(--label-secondary)] shrink-0 ml-2">
                          {new Date(log.timestamp).toLocaleTimeString('zh-CN')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
