import React, { useCallback, useEffect, useState } from 'react'
import type { Account, Draft, EmailMessage, FolderCounts, McpStatus } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import { Sidebar, type NavView } from './components/Sidebar'
import { EmailList } from './components/EmailList'
import { EmailDetail } from './components/EmailDetail'
import { AccountModal } from './components/AccountModal'
import { ComposeModal } from './components/ComposeModal'
import { SettingsModal } from './components/SettingsModal'
import { InboxChatDrawer } from './components/InboxChatDrawer'

const EMPTY_COUNTS: FolderCounts = {
  spam: 0,
  inbox: 0,
  unread: 0,
  starred: 0,
  needsReply: 0,
  archive: 0,
  drafts: 0,
  categories: {}
}

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined)
  const [nav, setNav] = useState<NavView>({ type: 'folder', folder: 'inbox' })
  const [counts, setCounts] = useState<FolderCounts>(EMPTY_COUNTS)
  const [emails, setEmails] = useState<EmailMessage[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [selectedEmail, setSelectedEmail] = useState<EmailMessage | null>(null)
  const [search, setSearch] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [triaging, setTriaging] = useState(false)
  const [triagingId, setTriagingId] = useState<string | null>(null)
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // Modals / drawers
  const [showAccountModal, setShowAccountModal] = useState(false)
  const [composeState, setComposeState] = useState<{
    open: boolean
    replyTo?: EmailMessage | null
    draft?: Draft | null
    autoAi?: boolean
  }>({ open: false })
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean
    tab: 'ai' | 'rules' | 'mcp' | 'report'
  }>({ open: false, tab: 'ai' })
  const [showChat, setShowChat] = useState(false)

  const notify = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev))
    }, 3200)
  }, [])

  const refreshData = useCallback(async () => {
    const [accs, cnts, mcp] = await Promise.all([
      window.mailAgent.accounts.list(),
      window.mailAgent.emails.counts(selectedAccountId),
      window.mailAgent.mcp.getStatus()
    ])
    setAccounts(accs)
    setCounts(cnts)
    setMcpStatus(mcp)

    if (nav.type === 'folder' && nav.folder === 'drafts') {
      const dr = await window.mailAgent.drafts.list(selectedAccountId)
      setDrafts(dr)
      setEmails([])
      return
    }

    const list = await window.mailAgent.emails.list({
      accountId: selectedAccountId,
      folder: nav.type === 'folder' && nav.folder !== 'drafts' ? nav.folder : 'inbox',
      aiCategory: nav.type === 'category' ? nav.category : undefined,
      needsReply: nav.type === 'needsReply' ? true : undefined,
      unreadOnly,
      search: search.trim() || undefined,
      limit: 100
    })
    setEmails(list)
    setSelectedEmail((prev) => (prev ? list.find((e) => e.id === prev.id) || list[0] || null : list[0] || null))
  }, [nav, search, selectedAccountId, unreadOnly])

  useEffect(() => {
    refreshData()
  }, [refreshData])

  // Subscribe to real-time MCP activity from external Agents
  useEffect(() => {
    const unsub = window.mailAgent.mcp.onActivity((log) => {
      notify(`MCP Agent 调用了 ${log.tool}：${log.summary}`)
      refreshData()
    })
    return unsub
  }, [notify, refreshData])

  useEffect(() => window.mailAgent.ai.onProgress(failed => {
    void refreshData()
    if (failed) notify(`${failed} 封分拣失败，可点击「AI 整理」重试`)
  }), [notify, refreshData])

  // macOS keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        if (accounts.length > 0) setComposeState({ open: true })
        else setShowAccountModal(true)
      } else if (e.metaKey && e.key === ',') {
        e.preventDefault()
        setSettingsModal({ open: true, tab: 'ai' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [accounts.length])

  const handleSelectEmail = async (email: EmailMessage) => {
    setSelectedEmail(email)
    if (!email.isRead) {
      const updated = await window.mailAgent.emails.updateFlags(email.id, { isRead: true })
      if (updated) setSelectedEmail(updated)
      refreshData()
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      if (selectedAccountId) {
        const res = await window.mailAgent.mail.syncAccount(selectedAccountId)
        notify(`同步完成：新拉取 ${res.fetched} 封邮件${res.triaged ? `，AI 已整理 ${res.triaged} 封` : ''}`)
      } else {
        const results = await window.mailAgent.mail.syncAll()
        const fetched = results.reduce((sum, r) => sum + r.fetched, 0)
        const errs = results.filter((r) => r.error)
        if (errs.length > 0) {
          notify(`部分账号同步失败：${errs[0].error}`)
        } else {
          notify(`全部同步完成：共新拉取 ${fetched} 封邮件`)
        }
      }
      await refreshData()
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err))
    } finally {
      setSyncing(false)
    }
  }

  const handleBatchTriage = async () => {
    setTriaging(true)
    try {
      const { count, failed } = await window.mailAgent.ai.triageBatch(selectedAccountId, 15)
      if (failed) {
        notify(`已整理 ${count} 封，${failed} 封失败，可点击「AI 整理」重试`)
      } else if (count === 0) {
        notify('当前没有待整理的邮件')
      } else {
        notify(`AI 已完成 ${count} 封邮件的智能分类与摘要`)
      }
      await refreshData()
    } catch (err) {
      notify(`AI 整理失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setTriaging(false)
    }
  }

  const handleTriageOne = async (email: EmailMessage) => {
    setTriagingId(email.id)
    try {
      const updated = await window.mailAgent.ai.triageEmail(email.id)
      setSelectedEmail(updated)
      notify('AI 分析完成')
      await refreshData()
    } catch (err) {
      notify(`AI 分析失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setTriagingId(null)
    }
  }

  const handleSeedDemo = async () => {
    const res = await window.mailAgent.accounts.seedDemo()
    notify(`已载入 ${res.count} 封演示邮件，可以直接体验 AI 管理与 MCP 接口`)
    await refreshData()
  }

  const viewTitle = (() => {
    if (nav.type === 'needsReply') return '待回复'
    if (nav.type === 'category') return `AI · ${AI_CATEGORY_META[nav.category].label}`
    return {
      spam: '垃圾邮件',
      inbox: '收件箱',
      starred: '星标邮件',
      archive: '已归档',
      sent: '已发送',
      drafts: '草稿箱'
    }[nav.folder]
  })()

  return (
    <div className="h-screen w-screen flex overflow-hidden bg-[var(--bg)] text-[var(--label)] relative">
      <Sidebar
        accounts={accounts}
        selectedAccountId={selectedAccountId}
        onSelectAccount={setSelectedAccountId}
        nav={nav}
        onSelectNav={(next) => {
          setNav(next)
          setUnreadOnly(false)
        }}
        counts={counts}
        mcpStatus={mcpStatus}
        onCompose={() =>
          accounts.length > 0 ? setComposeState({ open: true }) : setShowAccountModal(true)
        }
        onAddAccount={() => setShowAccountModal(true)}
        onOpenSettings={(tab = 'ai') => setSettingsModal({ open: true, tab })}
        onOpenChat={() => setShowChat(true)}
      />

      <EmailList
        title={viewTitle}
        emails={emails}
        drafts={drafts}
        isDraftsView={nav.type === 'folder' && nav.folder === 'drafts'}
        selectedEmailId={selectedEmail?.id || null}
        onSelectEmail={handleSelectEmail}
        onOpenDraft={(draft) => setComposeState({ open: true, draft })}
        search={search}
        onSearchChange={setSearch}
        unreadOnly={unreadOnly}
        onToggleUnreadOnly={() => setUnreadOnly((v) => !v)}
        syncing={syncing}
        triaging={triaging}
        onSync={handleSync}
        onBatchTriage={handleBatchTriage}
        hasAccounts={accounts.length > 0}
        onAddAccount={() => setShowAccountModal(true)}
        onSeedDemo={handleSeedDemo}
      />

      <EmailDetail
        email={selectedEmail}
        triagingId={triagingId}
        onRestoreSpam={async (email) => {
          await window.mailAgent.emails.restoreSpam(email.id)
          await refreshData()
          notify('已恢复到收件箱')
        }}
        onToggleStar={async (e) => {
          const u = await window.mailAgent.emails.updateFlags(e.id, { isStarred: !e.isStarred })
          if (u) setSelectedEmail(u)
          refreshData()
        }}
        onToggleArchive={async (e) => {
          await window.mailAgent.emails.updateFlags(e.id, { isArchived: !e.isArchived })
          setSelectedEmail(null)
          notify(e.isArchived ? '已移回收件箱' : '已归档')
          refreshData()
        }}
        onToggleRead={async (e) => {
          const u = await window.mailAgent.emails.updateFlags(e.id, { isRead: !e.isRead })
          if (u) setSelectedEmail(u)
          refreshData()
        }}
        onTriageOne={handleTriageOne}
        onReply={(email, withAiDraft) =>
          setComposeState({ open: true, replyTo: email, autoAi: Boolean(withAiDraft) })
        }
      />

      {showAccountModal && (
        <AccountModal onClose={() => setShowAccountModal(false)} onSaved={refreshData} />
      )}

      {composeState.open && (
        <ComposeModal
          accounts={accounts}
          replyToEmail={composeState.replyTo}
          initialDraft={composeState.draft}
          autoGenerateAi={composeState.autoAi}
          onClose={() => setComposeState({ open: false })}
          onSent={() => {
            notify('操作已完成')
            refreshData()
          }}
        />
      )}

      {settingsModal.open && (
        <SettingsModal
          initialTab={settingsModal.tab}
          onClose={() => setSettingsModal({ ...settingsModal, open: false })}
          onMcpUpdated={(status) => setMcpStatus(status)}
        />
      )}

      {showChat && (
        <InboxChatDrawer
          onClose={() => setShowChat(false)}
          onOpenEmailById={async (id) => {
            const found = await window.mailAgent.emails.get(id)
            if (found) setSelectedEmail(found)
          }}
        />
      )}

      {/* Subtle macOS toast */}
      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-zinc-900/90 dark:bg-zinc-100/90 text-white dark:text-zinc-900 text-[12px] font-medium shadow-lg backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  )
}
