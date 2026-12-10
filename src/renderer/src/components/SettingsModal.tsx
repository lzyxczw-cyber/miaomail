import { ReportSettings } from './ReportSettings'
import React, { useEffect, useRef, useState } from 'react'
import {
  X,
  Sparkles,
  Cpu,
  ListChecks,
  Bell,
  Cloud,
  FolderOpen,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  Plus,
  ChevronDown,
  ChevronRight,
  Plug
} from 'lucide-react'
import type {
  AgentIntegrationInfo,
  AgentTarget,
  AiCategory,
  AiConfig,
  AiRule,
  AppPreferences,
  ICloudSyncConfig,
  ICloudSyncStatus,
  McpActivityLog,
  McpStatus,
  NewMailNotifyMode
} from '@shared/types'
import { AI_CATEGORY_META, AI_PROVIDER_PRESETS } from '@shared/presets'

const MCP_DEMO_PROMPT = '用 miaomail 搜索「Q4 客户端架构评审与下周三发版排期确认」，打开演示邮件，告诉我需要确认哪两件事。'

export type SettingsTab = 'ai' | 'rules' | 'notify' | 'icloud' | 'mcp'

interface SettingsModalProps {
  initialTab?: SettingsTab | 'report'
  onClose: () => void
  onSeedDemo: () => Promise<void>
  onMcpUpdated: (status: McpStatus) => void
  notify: (text: string, tone?: 'info' | 'error') => void
  notifyError: (err: unknown) => void
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = 'ai',
  onClose,
  onSeedDemo,
  onMcpUpdated,
  notify,
  notifyError
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab === 'report' ? 'notify' : initialTab)

  // AI config state
  const [aiCfg, setAiCfg] = useState<AiConfig | null>(null)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [aiTesting, setAiTesting] = useState(false)
  const [aiFeedback, setAiFeedback] = useState<{ ok: boolean; msg: string } | null>(null)
  const [savedAiEndpoint, setSavedAiEndpoint] = useState<{
    provider: AiConfig['provider']
    baseUrl: string
  } | null>(null)
  const providerChanged = Boolean(
    aiCfg?.hasApiKey &&
      savedAiEndpoint &&
      (aiCfg.provider !== savedAiEndpoint.provider ||
        aiCfg.baseUrl.trim() !== savedAiEndpoint.baseUrl.trim())
  )
  const activeAiPreset = aiCfg && AI_PROVIDER_PRESETS.find(
    (preset) => preset.provider === aiCfg.provider && preset.baseUrl === aiCfg.baseUrl.trim()
  )
  const localAi = aiCfg?.provider === 'openai-compatible' &&
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(aiCfg.baseUrl.trim())
  const needsAiKey = !localAi && (!aiCfg?.hasApiKey || providerChanged)

  const [models, setModels] = useState<string[]>([])
  const [modelStatus, setModelStatus] = useState('')
  const [loadingModels, setLoadingModels] = useState(false)
  const modelRequest = useRef(0)

  // Rules state
  const [rules, setRules] = useState<AiRule[]>([])
  const [newRuleName, setNewRuleName] = useState('')
  const [newRuleInstruction, setNewRuleInstruction] = useState('')
  const [newRuleAction, setNewRuleAction] = useState<AiRule['action']>('categorize')
  const [newRuleCategory, setNewRuleCategory] = useState<AiCategory>('finance')

  // MCP state
  const [mcp, setMcp] = useState<McpStatus | null>(null)
  const [mcpPort, setMcpPort] = useState(3847)
  const [mcpError, setMcpError] = useState<string | null>(null)
  const [busyMcp, setBusyMcp] = useState(false)
  const [agentList, setAgentList] = useState<AgentIntegrationInfo[]>([])
  const [busyAgent, setBusyAgent] = useState<AgentTarget | 'sync-all' | null>(null)
  const [agentFeedback, setAgentFeedback] = useState<{ ok: boolean; msg: string } | null>(null)
  const [mcpTestBusy, setMcpTestBusy] = useState(false)
  const [mcpTestFeedback, setMcpTestFeedback] = useState<{ ok: boolean; msg: string } | null>(null)
  const [showManualMcp, setShowManualMcp] = useState(false)
  const [mcpLogs, setMcpLogs] = useState<McpActivityLog[]>([])
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Preferences & Notification state
  const [prefs, setPrefs] = useState<AppPreferences | null>(null)
  const [savingPrefs, setSavingPrefs] = useState(false)

  // iCloud Sync state
  const [icloud, setIcloud] = useState<ICloudSyncStatus | null>(null)
  const [syncingIcloud, setSyncingIcloud] = useState(false)
  const [icloudSummary, setIcloudSummary] = useState<string | null>(null)

  useEffect(() => {
    window.mailAgent.ai
      .getConfig()
      .then((c) => {
        setAiCfg(c)
        setSavedAiEndpoint({ provider: c.provider, baseUrl: c.baseUrl })
      })
      .catch(notifyError)
    window.mailAgent.rules.list().then((r) => setRules(r)).catch(notifyError)
    window.mailAgent.prefs.get().then((p) => setPrefs(p)).catch(notifyError)
    window.mailAgent.icloud.status().then((s) => setIcloud(s)).catch(notifyError)
    window.mailAgent.mcp
      .getStatus()
      .then((s) => {
        setMcp(s)
        setMcpPort(s.port)
        setMcpLogs(s.recentLogs)
      })
      .catch(notifyError)
    window.mailAgent.mcp
      .listAgents()
      .then((list) => setAgentList(list))
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleUpdatePrefs = async (patch: Partial<AppPreferences>) => {
    setSavingPrefs(true)
    try {
      const saved = await window.mailAgent.prefs.save(patch)
      setPrefs(saved)
      notify('通知与收信设置已保存')
    } catch (err) {
      notifyError(err)
    } finally {
      setSavingPrefs(false)
    }
  }

  const handleConfigureICloud = async (patch: Partial<ICloudSyncConfig>) => {
    try {
      const next = await window.mailAgent.icloud.configure(patch)
      setIcloud(next)
      if (patch.enabled) {
        await handleSyncICloudNow()
      }
    } catch (err) {
      notifyError(err)
    }
  }

  const handleSyncICloudNow = async () => {
    setSyncingIcloud(true)
    setIcloudSummary(null)
    try {
      const res = await window.mailAgent.icloud.syncNow()
      const status = await window.mailAgent.icloud.status()
      setIcloud(status)
      if (!res.ok) {
        setIcloudSummary(res.error || '同步失败')
        notify(res.error || 'iCloud 同步失败', 'error')
      } else {
        const msg = `同步完成：拉取规则 ${res.pulled.rules}、账号 ${res.pulled.accounts}、分拣 ${res.pulled.triage}；上传规则 ${res.pushed.rules}、账号 ${res.pushed.accounts}、分拣 ${res.pushed.triage}`
        setIcloudSummary(msg)
        notify('iCloud 配置同步完成')
      }
    } catch (err) {
      notifyError(err)
    } finally {
      setSyncingIcloud(false)
    }
  }

  // 设置页打开时实时追加 MCP 调用记录
  useEffect(() => {
    const unsub = window.mailAgent.mcp.onActivity((log) => {
      setMcpLogs((prev) => [log, ...prev].slice(0, 50))
    })
    return unsub
  }, [])

  // Esc 关闭
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    modelRequest.current++
    setModels([])
    setModelStatus('')
    setLoadingModels(false)
    return () => {
      modelRequest.current++
    }
  }, [aiCfg?.provider, aiCfg?.baseUrl, apiKeyInput])

  const fetchModels = async () => {
    if (!aiCfg) return
    const request = ++modelRequest.current
    setLoadingModels(true)
    setModelStatus('')
    try {
      const ids = await window.mailAgent.ai.listModels({
        provider: aiCfg.provider,
        baseUrl: aiCfg.baseUrl,
        apiKey: apiKeyInput
      })
      if (request !== modelRequest.current) return
      setModels(ids)
      setModelStatus(ids.length ? `已获取 ${ids.length} 个模型` : '服务未返回可选模型，可手动填写')
    } catch (error) {
      if (request === modelRequest.current) setModelStatus(error instanceof Error ? error.message : String(error))
    } finally {
      if (request === modelRequest.current) setLoadingModels(false)
    }
  }

  const refreshAgents = async () => {
    try {
      setAgentList(await window.mailAgent.mcp.listAgents())
    } catch {
      // ignore
    }
  }

  const handleInstallAgent = async (target: AgentTarget) => {
    setBusyAgent(target)
    setAgentFeedback(null)
    try {
      const res = await window.mailAgent.mcp.installAgent(target)
      setAgentFeedback({ ok: res.ok, msg: res.message })
      await refreshAgents()
    } catch (err) {
      setAgentFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAgent(null)
    }
  }

  const handleUninstallAgent = async (target: AgentTarget) => {
    setBusyAgent(target)
    setAgentFeedback(null)
    try {
      const res = await window.mailAgent.mcp.uninstallAgent(target)
      setAgentFeedback({ ok: res.ok, msg: res.message })
      await refreshAgents()
    } catch (err) {
      setAgentFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAgent(null)
    }
  }

  const handleSyncAllAgents = async () => {
    setBusyAgent('sync-all')
    setAgentFeedback(null)
    try {
      const res = await window.mailAgent.mcp.syncAgents()
      if (res.failed.length > 0) {
        setAgentFeedback({
          ok: false,
          msg: `同步完成：成功 ${res.updated.length} 个，失败 ${res.failed.length} 个（${res.failed[0].error}）`
        })
      } else {
        setAgentFeedback({
          ok: true,
          msg: res.updated.length > 0 ? `已同步更新 ${res.updated.length} 个已接入客户端的配置` : '所有已接入客户端配置均已是最新'
        })
      }
      await refreshAgents()
    } catch (err) {
      setAgentFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusyAgent(null)
    }
  }

  const handleTestMcpConnection = async () => {
    setMcpTestBusy(true)
    setMcpTestFeedback(null)
    try {
      const res = await window.mailAgent.mcp.testConnection()
      setMcpTestFeedback({
        ok: res.ok,
        msg: res.ok ? `喵邮本地服务可达 · ${res.toolCount} 个工具可用` : res.error || '本地服务连接失败'
      })
    } catch (err) {
      setMcpTestFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setMcpTestBusy(false)
    }
  }

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(null), 1800)
    } catch (err) {
      notifyError(err)
    }
  }

  const handleApplyAiPreset = (presetId: string) => {
    const preset = AI_PROVIDER_PRESETS.find((item) => item.id === presetId)
    if (!preset || !aiCfg) return
    if (preset.provider !== aiCfg.provider || preset.baseUrl !== aiCfg.baseUrl) {
      setApiKeyInput('')
      setAiFeedback(null)
    }
    setAiCfg({
      ...aiCfg,
      provider: preset.provider,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      fastModel: preset.defaultFastModel
    })
  }

  const handleSaveAi = async () => {
    if (!aiCfg) return
    if (needsAiKey && !apiKeyInput.trim()) {
      setAiFeedback({ ok: false, msg: '请先填写当前服务商的 API Key。' })
      return
    }
    try {
      const saved = await window.mailAgent.ai.saveConfig({
        ...aiCfg,
        apiKey: apiKeyInput.trim() || undefined
      })
      setAiCfg(saved)
      setSavedAiEndpoint({ provider: saved.provider, baseUrl: saved.baseUrl })
      setApiKeyInput('')
      setAiFeedback({ ok: true, msg: 'AI 配置已保存。' })
    } catch (err) {
      setAiFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleTestAi = async () => {
    if (!aiCfg) return
    if (needsAiKey && !apiKeyInput.trim()) {
      setAiFeedback({ ok: false, msg: '请先填写当前服务商的 API Key。' })
      return
    }
    setAiTesting(true)
    setAiFeedback(null)
    try {
      const res = await window.mailAgent.ai.testConnection({
        ...aiCfg,
        apiKey: apiKeyInput.trim() || undefined
      })
      if (res.ok) setAiFeedback({ ok: true, msg: `连接成功！模型回复：${res.reply || '（空）'}` })
      else setAiFeedback({ ok: false, msg: res.error || '测试失败' })
    } catch (err) {
      setAiFeedback({ ok: false, msg: err instanceof Error ? err.message : String(err) })
    } finally {
      setAiTesting(false)
    }
  }

  const handleAddRule = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!newRuleName.trim() || !newRuleInstruction.trim()) return
    try {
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
    } catch (err) {
      notifyError(err)
    }
  }

  const handleToggleRule = async (rule: AiRule) => {
    try {
      await window.mailAgent.rules.save({ ...rule, enabled: !rule.enabled })
      setRules(await window.mailAgent.rules.list())
    } catch (err) {
      notifyError(err)
    }
  }

  const handleDeleteRule = async (id: string) => {
    try {
      await window.mailAgent.rules.delete(id)
      setRules(await window.mailAgent.rules.list())
    } catch (err) {
      notifyError(err)
    }
  }

  const handleUpdateMcp = async (patch: { enabled?: boolean; port?: number; allowSendEmail?: boolean; readOnly?: boolean }) => {
    setBusyMcp(true)
    setMcpError(null)
    try {
      const status = await window.mailAgent.mcp.updateConfig(patch)
      setMcp(status)
      setMcpPort(status.port)
      onMcpUpdated(status)
      setMcpLogs(status.recentLogs)
      setMcpTestFeedback(null)
      await refreshAgents()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setMcpError(message)
      notify(message, 'error')
      // 失败后重新读取真实状态，避免界面显示与实际不一致
      try {
        const status = await window.mailAgent.mcp.getStatus()
        setMcp(status)
        setMcpPort(status.port)
        onMcpUpdated(status)
      } catch {
        // ignore
      }
    } finally {
      setBusyMcp(false)
    }
  }

  const handleRotateToken = async () => {
    if (!window.confirm('重置后旧的 Token 会立即失效，已配置的 Agent 需要更新配置。继续吗？')) return
    setBusyMcp(true)
    setMcpError(null)
    try {
      const status = await window.mailAgent.mcp.rotateToken()
      setMcp(status)
      onMcpUpdated(status)
      setMcpTestFeedback(null)
      await refreshAgents()
      notify('Token 已重置，已自动同步现有 Agent 配置（请按提示刷新对应客户端）')
    } catch (err) {
      notifyError(err)
    } finally {
      setBusyMcp(false)
    }
  }

  const httpConfigSnippet = mcp
    ? JSON.stringify(
        {
          mcpServers: {
            miaomail: {
              url: mcp.endpointUrl,
              headers: { Authorization: `Bearer ${mcp.token}` }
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
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-[740px] h-[84vh] rounded-2xl bg-[var(--bg)] border border-[var(--separator)] shadow-2xl overflow-hidden flex flex-col">
        <div className="px-5 pt-3.5 pb-0 border-b border-[var(--separator)] shrink-0">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[15px] font-semibold">设置与互联</h3>
            <button
              onClick={onClose}
              aria-label="关闭设置"
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[var(--label-secondary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-4 overflow-x-auto">
            {[
              { id: 'ai', label: 'AI 模型', icon: Sparkles },
              { id: 'rules', label: '智能规则', icon: ListChecks },
              { id: 'notify', label: '通知与收信', icon: Bell },
              { id: 'icloud', label: 'iCloud 同步', icon: Cloud },
              { id: 'mcp', label: 'MCP 服务', icon: Cpu }
            ].map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id as SettingsTab)}
                  className={`inline-flex items-center gap-1.5 pb-2.5 text-[13px] font-medium border-b-2 transition-colors shrink-0 ${
                    active
                      ? 'border-[var(--tint)] text-[var(--tint-text)]'
                      : 'border-transparent text-[var(--label-secondary)] hover:text-[var(--label)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'notify' && (
            <div className="space-y-6">
              {prefs && (
                <section className="space-y-4">
                  <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] space-y-4">
                    <div>
                      <div className="text-[13px] font-semibold">新邮件即时系统通知</div>
                      <p className="text-[12px] text-[var(--label-secondary)] mt-0.5">
                        后台拉取到新邮件时弹出 macOS 通知，点击通知可直接打开对应邮件。
                      </p>
                      <div className="grid grid-cols-3 gap-2 mt-2.5">
                        {(
                          [
                            { id: 'all', title: '全部新邮件', desc: '收件箱新未读即提醒' },
                            { id: 'important', title: '仅重要 / 高优', desc: '需开启 AI 自动分拣' },
                            { id: 'off', title: '关闭即时通知', desc: '仅静默同步更新未读' }
                          ] as Array<{ id: NewMailNotifyMode; title: string; desc: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={savingPrefs}
                            onClick={() => void handleUpdatePrefs({ newMailNotify: opt.id })}
                            className={`p-2.5 rounded-lg border text-left transition-colors ${
                              prefs.newMailNotify === opt.id
                                ? 'border-[var(--tint)] bg-[var(--tint-soft)] text-[var(--tint-text)]'
                                : 'border-[var(--separator)] bg-[var(--bg)] hover:bg-black/5 dark:hover:bg-white/5'
                            }`}
                          >
                            <div className="text-[12px] font-medium">{opt.title}</div>
                            <div className="text-[11px] opacity-75 mt-0.5">{opt.desc}</div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-center justify-between pt-3 border-t border-[var(--separator)] cursor-pointer">
                      <div>
                        <div className="text-[13px] font-medium">Dock 图标显示未读邮件数角标</div>
                        <div className="text-[11px] text-[var(--label-secondary)]">
                          在 macOS 程序坞图标右上角实时显示收件箱未读数（超过 99 显示 99+）。
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={prefs.dockBadgeEnabled}
                        disabled={savingPrefs}
                        onChange={(e) => void handleUpdatePrefs({ dockBadgeEnabled: e.target.checked })}
                      />
                    </label>

                    <div className="pt-3 border-t border-[var(--separator)] space-y-2.5">
                      <label className="flex items-center justify-between cursor-pointer">
                        <div>
                          <div className="text-[13px] font-medium">后台定时自动收信（独立于 AI 开关）</div>
                          <div className="text-[11px] text-[var(--label-secondary)]">
                            无需配置 AI 模型与 API Key，客户端运行期间也会按设定间隔自动拉取新邮件。
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={prefs.autoSyncEnabled}
                          disabled={savingPrefs}
                          onChange={(e) => void handleUpdatePrefs({ autoSyncEnabled: e.target.checked })}
                        />
                      </label>
                      {prefs.autoSyncEnabled && (
                        <div className="flex items-center gap-2 text-[12px]">
                          <span className="text-[var(--label-secondary)]">同步间隔</span>
                          <select
                            value={prefs.syncIntervalMinutes}
                            disabled={savingPrefs}
                            onChange={(e) => void handleUpdatePrefs({ syncIntervalMinutes: Number(e.target.value) })}
                            className="px-2.5 py-1 rounded-lg bg-[var(--bg)] border border-[var(--separator)] text-[12px]"
                          >
                            {[1, 3, 5, 10, 15, 30, 60].map((m) => (
                              <option key={m} value={m}>
                                每 {m} 分钟
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}

              <div className="pt-2 border-t border-[var(--separator)]">
                <ReportSettings />
              </div>
            </div>
          )}

          {tab === 'icloud' && icloud && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${icloud.available ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                    <span className="text-[13px] font-semibold">
                      iCloud Drive 配置同步（{icloud.available ? '云盘已就绪' : '未检测到 iCloud Drive'}）
                    </span>
                  </div>
                  <p className="text-[12px] text-[var(--label-secondary)] mt-1">
                    在多台 Mac 间通过 iCloud Drive 自动同步非敏感配置与 AI 分拣结果，节省重复 AI 调用费用。
                  </p>
                  <p className="text-[11px] font-mono text-[var(--label-secondary)] mt-1 truncate" title={icloud.syncDir}>
                    目录：{icloud.syncDir}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-[12px] font-medium shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={icloud.enabled}
                    disabled={!icloud.available}
                    onChange={(e) => void handleConfigureICloud({ enabled: e.target.checked })}
                  />
                  启用同步
                </label>
              </div>

              <div className="p-4 rounded-xl border border-[var(--separator)] space-y-3">
                <div className="text-[12px] font-semibold text-[var(--label-secondary)]">选择同步内容（不含任何明文密码或 API Key）</div>
                {(
                  [
                    {
                      key: 'syncRules',
                      title: '自然语言智能分拣规则',
                      desc: '多台 Mac 共享规则列表（按更新时间双向合并，含删除状态）。'
                    },
                    {
                      key: 'syncPreferences',
                      title: 'AI 模型参数、通知与简报偏好',
                      desc: '同步服务商、模型名称、Base URL 与通知/简报时间（不包含 API Key）。'
                    },
                    {
                      key: 'syncAccountsMeta',
                      title: '邮箱账号列表与服务器设置',
                      desc: '同步邮箱地址与 IMAP/SMTP 配置；新设备出于安全需手动补填一次授权码。'
                    },
                    {
                      key: 'syncTriage',
                      title: 'AI 摘要、分类与归档状态（近 6 个月）',
                      desc: '按邮件 Message-ID 按月分片合并，另一台 Mac 无需重复花钱跑 AI 分拣。'
                    }
                  ] as const
                ).map((item) => (
                  <label key={item.key} className="flex items-center justify-between py-1 cursor-pointer">
                    <div className="pr-4">
                      <div className="text-[13px] font-medium">{item.title}</div>
                      <div className="text-[11px] text-[var(--label-secondary)]">{item.desc}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={icloud[item.key]}
                      onChange={(e) => void handleConfigureICloud({ [item.key]: e.target.checked })}
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-between pt-1">
                <div className="text-[12px] text-[var(--label-secondary)]">
                  {icloud.lastSyncAt
                    ? `上次同步：${new Date(icloud.lastSyncAt).toLocaleString('zh-CN')}`
                    : '尚未同步'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void window.mailAgent.icloud.openFolder()}
                    disabled={!icloud.available}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-40"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    在 Finder 中打开
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSyncICloudNow()}
                    disabled={!icloud.available || syncingIcloud}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white disabled:opacity-40"
                  >
                    {syncingIcloud ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    立即同步
                  </button>
                </div>
              </div>

              {icloudSummary && (
                <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]">
                  {icloudSummary}
                </div>
              )}
              {icloud.lastError && !icloudSummary && (
                <div className="px-3.5 py-2.5 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 text-[12px]">
                  {icloud.lastError}
                </div>
              )}
            </div>
          )}
          {tab === 'ai' && aiCfg && (
            <div className="space-y-4">
              {!aiCfg.hasApiKey && (
                <section className="p-3.5 rounded-xl border border-[var(--separator)] bg-[var(--bg-secondary)] text-[12px]">
                  <h3 className="font-semibold text-[13px]">首次配置 AI</h3>
                  <ol className="list-decimal pl-4 mt-2 space-y-1 text-[var(--label-secondary)]">
                    <li>选择模型服务商，使用预填的接口地址。</li>
                    <li>去服务商控制台创建 API Key 并粘贴到下方。本地 Ollama 可以留空。</li>
                    <li>使用预填模型，或点击「获取模型」选择。测试成功后保存。</li>
                  </ol>
                  <p className="mt-2 text-[var(--label-secondary)]">
                    使用 AI 分析时，必要的邮件内容会发给你选择的模型服务。普通收发和演示查信可以直接使用。
                  </p>
                  <button type="button" onClick={onClose} className="mt-2 text-[var(--tint-text)] hover:underline">
                    稍后配置
                  </button>
                </section>
              )}
              <div>
                <label className="block text-[12px] font-medium mb-1.5">快速选择模型服务商</label>
                <div className="grid grid-cols-4 gap-1.5">
                  {AI_PROVIDER_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleApplyAiPreset(preset.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[12px] border text-left transition-colors ${
                        aiCfg.baseUrl === preset.baseUrl && aiCfg.provider === preset.provider
                          ? 'border-[var(--tint)] bg-[var(--tint-soft)] text-[var(--tint-text)] font-medium'
                          : 'border-[var(--separator)] hover:bg-[var(--bg-secondary)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1">接口协议</label>
                  <select
                    value={aiCfg.provider}
                    onChange={(e) => {
                      const next = e.target.value as AiConfig['provider']
                      if (next !== aiCfg.provider) {
                        setApiKeyInput('')
                        setAiFeedback(null)
                      }
                      setAiCfg({ ...aiCfg, provider: next })
                    }}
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
                    onChange={(e) => {
                      if (e.target.value !== aiCfg.baseUrl) {
                        setApiKeyInput('')
                        setAiFeedback(null)
                      }
                      setAiCfg({ ...aiCfg, baseUrl: e.target.value })
                    }}
                    placeholder="https://api.deepseek.com/v1"
                    className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-medium mb-1">
                  API Key{' '}
                  {aiCfg.hasApiKey && !providerChanged && (
                    <span className="text-emerald-600 dark:text-emerald-400 font-normal">（已加密保存，留空则保持不变）</span>
                  )}
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={aiCfg.hasApiKey && !providerChanged ? '••••••••••••••••' : '粘贴模型服务商的 API Key'}
                    className="w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={fetchModels}
                    disabled={loadingModels}
                    className="shrink-0 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]"
                  >
                    {loadingModels ? '获取中…' : '获取模型'}
                  </button>
                </div>
                {activeAiPreset?.keyUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const url = activeAiPreset.keyUrl
                      if (url) void window.mailAgent.shell.openExternal(url).catch(notifyError)
                    }}
                    className="mt-1 text-xs text-[var(--tint-text)] hover:underline"
                  >
                    打开 {activeAiPreset.label} 的 API Key 控制台
                  </button>
                )}
                <p role="status" className="text-xs text-[var(--label-secondary)]">
                  {modelStatus}
                </p>
                {providerChanged && !localAi && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    切换服务商/地址后请重新填写 API Key，否则测试连接会被拒绝。
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                {(['model', 'fastModel'] as const).map((field) => {
                  const label = field === 'model' ? '主力模型（写作 / 问答）' : '轻量模型（自动分类 / 摘要）'
                  const style =
                    'w-full px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[13px]'
                  return (
                    <div key={field} className="space-y-1">
                      <label htmlFor={field} className="block text-[12px] font-medium">
                        {label}
                      </label>
                      {models.length > 0 && (
                        <select
                          aria-label={label + '列表'}
                          className={style}
                          value={models.includes(aiCfg[field]) ? aiCfg[field] : ''}
                          onChange={(e) => setAiCfg({ ...aiCfg, [field]: e.target.value })}
                        >
                          <option value="" disabled>
                            从列表选择
                          </option>
                          {models.map((id) => (
                            <option key={id} value={id}>
                              {id}
                            </option>
                          ))}
                        </select>
                      )}
                      <input
                        id={field}
                        type="text"
                        value={aiCfg[field]}
                        className={style}
                        onChange={(e) => setAiCfg({ ...aiCfg, [field]: e.target.value })}
                      />
                    </div>
                  )
                })}
              </div>

              <label className="flex items-center gap-2 text-[13px] pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={aiCfg.autoTriageOnSync}
                  onChange={(e) => setAiCfg({ ...aiCfg, autoTriageOnSync: e.target.checked })}
                  className="rounded"
                />
                同步后由 AI 自动分类、生成摘要并识别垃圾邮件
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
                  <span className="break-words">{aiFeedback.msg}</span>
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
                        {Object.entries(AI_CATEGORY_META).map(([key, meta]) => (
                          <option key={key} value={key}>
                            {meta.label}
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
                  <div className="text-center py-6 text-[12px] text-[var(--label-secondary)]">暂无自定义规则</div>
                ) : (
                  rules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-[var(--separator)]"
                    >
                      <div className="min-w-0 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-[13px]">{rule.name}</span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--label-secondary)]">
                            {rule.action === 'archive'
                              ? '自动归档'
                              : rule.action === 'star'
                                ? '加星标'
                                : rule.action === 'mark_read'
                                  ? '标为已读'
                                  : `归类：${rule.targetCategory ? AI_CATEGORY_META[rule.targetCategory].label : ''}`}
                          </span>
                        </div>
                        <p className="text-[12px] text-[var(--label-secondary)] mt-0.5 truncate">{rule.instruction}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <input type="checkbox" checked={rule.enabled} onChange={() => handleToggleRule(rule)} />
                        <button
                          onClick={() => handleDeleteRule(rule.id)}
                          title="删除规则"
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
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--separator)] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${mcp.running ? 'bg-emerald-500' : 'bg-zinc-400'}`} />
                      <span className="font-semibold text-[13px]">本地 MCP Server {mcp.running ? '运行中' : '已停止'}</span>
                    </div>
                    <p className="text-[12px] text-[var(--label-secondary)] mt-0.5">
                      仅监听本机回环地址 <code className="font-mono">{mcp.endpointUrl}</code>，供其他 AI Agent 安全读取与协同处理邮件。
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={handleTestMcpConnection}
                      disabled={mcpTestBusy || !mcp.running}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] bg-[var(--bg)] border border-[var(--separator)] hover:border-[var(--tint)] disabled:opacity-40"
                    >
                      {mcpTestBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plug className="w-3.5 h-3.5" />}
                      测试本地服务
                    </button>
                    <button
                      onClick={() => handleUpdateMcp({ enabled: !mcp.running })}
                      disabled={busyMcp}
                      className={`px-3 py-1.5 rounded-lg text-[12px] font-medium disabled:opacity-50 ${
                        mcp.running
                          ? 'bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/15'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      {busyMcp ? '处理中…' : mcp.running ? '停止服务' : '启动服务'}
                    </button>
                  </div>
                </div>
                {mcpTestFeedback && (
                  <div
                    className={`flex items-center gap-1.5 text-[12px] ${
                      mcpTestFeedback.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {mcpTestFeedback.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{mcpTestFeedback.msg}</span>
                  </div>
                )}
              </div>

              {(mcpError || (mcp.lastError && !mcp.running)) && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-[12px]">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="break-words">
                    {mcpError ||
                      `服务未能启动：${mcp.lastError}（端口可能被其它程序占用，换一个端口再试）`}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium mb-1">监听端口（1024–65535）</label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={mcpPort}
                      onChange={(e) => setMcpPort(Number(e.target.value))}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)] text-[12px]"
                    />
                    <button
                      onClick={() => handleUpdateMcp({ port: mcpPort })}
                      disabled={busyMcp}
                      className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 text-[12px] disabled:opacity-50"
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
                      disabled={busyMcp}
                      title="重置 Token"
                      className="p-1.5 rounded-lg bg-[var(--bg-secondary)] hover:bg-black/10 dark:hover:bg-white/10 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-[var(--separator)]">
                <span>
                  <span className="block text-[13px] font-medium">MCP 只读模式</span>
                  <span className="block text-[11px] text-[var(--label-secondary)]">只允许搜索、读取和查看摘要。</span>
                </span>
                <input
                  type="checkbox"
                  checked={mcp.readOnly}
                  disabled={busyMcp}
                  onChange={(e) => handleUpdateMcp({ readOnly: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between p-3 rounded-xl border border-[var(--separator)] cursor-pointer">
                <div>
                  <div className="text-[13px] font-medium">允许外部 Agent 通过 MCP 直接发送邮件</div>
                  <div className="text-[11px] text-[var(--label-secondary)]">
                    默认关闭。关闭直发后可使用草稿功能。只读模式同时关闭草稿和邮件状态修改。
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={!mcp.readOnly && mcp.allowSendEmail}
                  disabled={busyMcp || mcp.readOnly}
                  onChange={(e) => handleUpdateMcp({ allowSendEmail: e.target.checked })}
                />
              </label>

              <section className="p-3.5 rounded-xl border border-[var(--separator)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-medium">一键接入本机 Agent</div>
                    <div className="text-[11px] text-[var(--label-secondary)]">
                      直接写入对应客户端的 MCP 配置文件（不依赖终端环境变量，修改端口/Token 时自动同步）。
                    </div>
                  </div>
                  <button
                    onClick={() => void refreshAgents()}
                    title="重新检测本机客户端状态"
                    className="p-1.5 rounded-lg text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="rounded-lg bg-[var(--bg-secondary)] p-3 text-[12px] space-y-2">
                  <p>验证 Agent：写入配置后重启客户端或新建会话，载入演示收件箱，再让 Agent 查一封演示邮件。</p>
                  <div className="flex flex-wrap gap-3 text-[var(--tint-text)]">
                    <button type="button" onClick={onSeedDemo} className="hover:underline">载入演示收件箱</button>
                    <button type="button" onClick={() => copyText('demo', MCP_DEMO_PROMPT)} className="hover:underline">
                      {copiedKey === 'demo' ? '已复制' : '复制演示指令'}
                    </button>
                  </div>
                </div>

                {agentList.some((item) => item.configured && item.needsUpdate) && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[12px]">
                    <span>部分已接入客户端的端口或 Token 与当前不一致</span>
                    <button
                      onClick={handleSyncAllAgents}
                      disabled={busyAgent !== null}
                      className="px-2.5 py-1 rounded-md bg-amber-500 text-white text-[11px] font-medium hover:bg-amber-600 disabled:opacity-50"
                    >
                      {busyAgent === 'sync-all' ? '同步中…' : '一键同步全部'}
                    </button>
                  </div>
                )}

                <div className="space-y-1.5">
                  {agentList.map((item) => {
                    const isBusy = busyAgent === item.id || busyAgent === 'sync-all'
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--separator)]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[12px] font-medium">{item.name}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] text-[var(--label-secondary)]">
                              {item.transport === 'http' ? 'HTTP 直连' : 'Stdio 桥接'}
                            </span>
                            {item.configured && !item.needsUpdate ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium">
                                配置已写入
                              </span>
                            ) : item.configured && item.needsUpdate ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-medium">
                                需更新
                              </span>
                            ) : item.detected ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.06] dark:bg-white/[0.1] text-[var(--label)]">
                                已检测到
                              </span>
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.04] dark:bg-white/[0.05] text-[var(--label-secondary)]">
                                未检测到
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--label-secondary)] font-mono truncate mt-0.5" title={item.configPath}>
                            {item.configPath}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={async () => {
                              const res = await window.mailAgent.mcp.revealAgentConfig(item.id)
                              if (!res.ok && res.error) setAgentFeedback({ ok: false, msg: res.error })
                            }}
                            title="在 Finder 中打开配置文件位置"
                            className="p-1.5 rounded-md text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>

                          {!item.configured ? (
                            <button
                              disabled={isBusy}
                              onClick={() => handleInstallAgent(item.id)}
                              className="px-2.5 py-1 rounded-md bg-[var(--tint)] hover:bg-[var(--tint-hover)] text-white text-[11px] font-medium disabled:opacity-50"
                            >
                              {isBusy ? '写入中…' : '一键接入'}
                            </button>
                          ) : item.needsUpdate ? (
                            <>
                              <button
                                disabled={isBusy}
                                onClick={() => handleInstallAgent(item.id)}
                                className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-medium disabled:opacity-50"
                              >
                                {isBusy ? '更新中…' : '更新配置'}
                              </button>
                              <button
                                disabled={isBusy}
                                onClick={() => handleUninstallAgent(item.id)}
                                className="px-2 py-1 rounded-md text-[11px] text-[var(--label-secondary)] hover:text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                              >
                                移除
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                disabled={isBusy}
                                onClick={() => handleInstallAgent(item.id)}
                                className="px-2 py-1 rounded-md text-[11px] text-[var(--label-secondary)] hover:text-[var(--label)] hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                              >
                                {isBusy ? '写入中…' : '重新写入'}
                              </button>
                              <button
                                disabled={isBusy}
                                onClick={() => handleUninstallAgent(item.id)}
                                className="px-2 py-1 rounded-md text-[11px] text-[var(--label-secondary)] hover:text-red-500 hover:bg-red-500/10 disabled:opacity-50"
                              >
                                移除
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>

                {agentFeedback && (
                  <div
                    role="status"
                    className={`flex items-start gap-1.5 px-2.5 py-2 rounded-lg text-[12px] ${
                      agentFeedback.ok
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-red-500/10 text-red-600 dark:text-red-400'
                    }`}
                  >
                    {agentFeedback.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{agentFeedback.msg}</span>
                  </div>
                )}
              </section>

              <div className="rounded-xl border border-[var(--separator)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowManualMcp((prev) => !prev)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-[12px] font-medium bg-[var(--bg-secondary)] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                >
                  <span>手动配置 / 其他 MCP 客户端（JSON 片段）</span>
                  {showManualMcp ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                </button>
                {showManualMcp && (
                  <div className="p-3.5 space-y-3 border-t border-[var(--separator)]">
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
                )}
              </div>

              <div>
                <div className="text-[12px] font-medium mb-1.5">最近外部 Agent 调用记录</div>
                {mcpLogs.length === 0 ? (
                  <div className="text-[12px] text-[var(--label-secondary)] p-3 rounded-xl bg-[var(--bg-secondary)]">
                    暂无调用记录。其他 Agent 接入后，每次搜索、读取或创建草稿都会实时显示在这里。
                  </div>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {mcpLogs.map((log) => (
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
