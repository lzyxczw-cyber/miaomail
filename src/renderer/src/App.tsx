import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Account, AccountInput, Draft, EmailMessage, EmailSummary, FolderCounts, McpStatus } from '@shared/types'
import { AI_CATEGORY_META } from '@shared/presets'
import { Sidebar, type NavView } from './components/Sidebar'
import { EmailList } from './components/EmailList'
import { EmailDetail } from './components/EmailDetail'
import { AccountModal } from './components/AccountModal'
import { ComposeModal } from './components/ComposeModal'
import { ContactsModal } from './components/ContactsModal'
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
  trash: 0,
  sent: 0,
  categories: {}
}

const PAGE_SIZE = 50

/** 把主进程抛回来的技术错误整理成用户能看懂的一句话 */
function humanizeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  const withoutPrefix = raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .replace(/^AI_RetryError:\s*/, '')
    .replace(/^Error: Error: /, '')
  return withoutErrorMessage(withoutPrefix) || '操作失败，请稍后重试'
}

function withoutErrorMessage(message: string): string {
  if (/AI_RetryError|Failed after \d+ attempts/i.test(message)) {
    return 'AI 服务暂时不可用（多次重试仍失败），请检查网络或模型配置'
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(message)) return '网络连接失败，请检查网络或代理设置'
  if (/timeout|timed out/i.test(message)) return '请求超时，请稍后重试'
  if (/请先在设置中填写 AI API Key/i.test(message)) return '请先在设置中填写 AI API Key'
  if (/Cannot connect to API/i.test(message)) return '无法连接 AI 服务，请检查服务地址'
  return message.slice(0, 200)
}

export default function App() {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined)
  const [nav, setNav] = useState<NavView>({ type: 'folder', folder: 'inbox' })
  const [counts, setCounts] = useState<FolderCounts>(EMPTY_COUNTS)
  const [emails, setEmails] = useState<EmailSummary[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [backfilling, setBackfilling] = useState(false)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [selectedEmail, setSelectedEmail] = useState<EmailMessage | null>(null)
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null)
  const [showImagesFor, setShowImagesFor] = useState<Record<string, boolean>>({})
  const [search, setSearch] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [triaging, setTriaging] = useState(false)
  const [triagingId, setTriagingId] = useState<string | null>(null)
  const [mcpStatus, setMcpStatus] = useState<McpStatus | null>(null)
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null)

  // Modals / drawers
  const [accountModal, setAccountModal] = useState<{ open: boolean; account?: Account }>({ open: false })
  const [composeState, setComposeState] = useState<{
    open: boolean
    replyTo?: EmailMessage | null
    replyAll?: boolean
    forwardOf?: EmailMessage | null
    draft?: Draft | null
    /** 从通讯录直接写信时预填的收件人 */
    to?: string
    autoAi?: boolean
    defaultAccountId?: string
  }>({ open: false })
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean
    tab: 'ai' | 'rules' | 'mcp' | 'notify' | 'icloud'
  }>({ open: false, tab: 'ai' })
  const [showChat, setShowChat] = useState(false)
  const [showContacts, setShowContacts] = useState(false)

  const requestSeq = useRef(0)
  const selectedEmailIdRef = useRef<string | null>(null)
  selectedEmailIdRef.current = selectedEmailId
  const toastTimer = useRef<number | null>(null)

  const notify = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone })
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      setToast((prev) => (prev && prev.text === text ? null : prev))
    }, tone === 'error' ? 5200 : 3200)
  }, [])

  const notifyError = useCallback((err: unknown) => notify(humanizeError(err), 'error'), [notify])

  const folderForNav = useMemo(() => {
    if (nav.type === 'folder') return nav.folder
    return 'inbox' as const
  }, [nav])

  const loadEmails = useCallback(
    async (offset: number, seq: number) => {
      if (nav.type === 'folder' && nav.folder === 'drafts') {
        const draftsResult = await window.mailAgent.drafts.list(selectedAccountId)
        if (seq !== requestSeq.current) return
        setDrafts(draftsResult)
        setEmails([])
        setTotal(draftsResult.length)
        setHasMore(false)
        setSelectedEmail(null)
        setSelectedEmailId(null)
        return
      }

      const result = await window.mailAgent.emails.list({
        accountId: selectedAccountId,
        folder: nav.type === 'folder' ? folderForNav : 'inbox',
        aiCategory: nav.type === 'category' ? nav.category : undefined,
        needsReply: nav.type === 'needsReply' ? true : undefined,
        unreadOnly,
        search: search.trim() || undefined,
        limit: PAGE_SIZE,
        offset
      })
      if (seq !== requestSeq.current) return
      setEmails((prev) => (offset === 0 ? result.emails : [...prev, ...result.emails]))
      setTotal(result.total)
      setHasMore(result.hasMore)
    },
    [folderForNav, nav, search, selectedAccountId, unreadOnly]
  )

  const refreshData = useCallback(async () => {
    const seq = ++requestSeq.current
    try {
      const [accs, cnts, mcp] = await Promise.all([
        window.mailAgent.accounts.list(),
        window.mailAgent.emails.counts(selectedAccountId),
        window.mailAgent.mcp.getStatus()
      ])
      if (seq !== requestSeq.current) return
      setAccounts(accs)
      setCounts(cnts)
      setMcpStatus(mcp)
      await loadEmails(0, seq)
    } catch (err) {
      console.error('[app] refresh failed', err)
      if (seq === requestSeq.current) notifyError(err)
    }
  }, [loadEmails, notifyError, selectedAccountId])

  // 搜索输入去抖，避免每敲一个字符都发一次 IPC
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshData()
    }, search ? 260 : 0)
    return () => window.clearTimeout(timer)
  }, [refreshData, search])

  // 列表变化后同步当前选中邮件的完整内容
  useEffect(() => {
    let cancelled = false
    const syncSelected = async () => {
      if (!selectedEmailId) {
        setSelectedEmail(null)
        return
      }
      try {
        const full = await window.mailAgent.emails.get(selectedEmailId)
        if (!cancelled) setSelectedEmail(full)
      } catch {
        if (!cancelled) setSelectedEmail(null)
      }
    }
    void syncSelected()
    return () => {
      cancelled = true
    }
  }, [selectedEmailId, emails])

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore) return
    setLoadingMore(true)
    const seq = requestSeq.current
    try {
      await loadEmails(emails.length, seq)
    } catch (err) {
      notifyError(err)
    } finally {
      setLoadingMore(false)
    }
  }, [emails.length, hasMore, loadEmails, loadingMore, notifyError])

  // MCP 实时活动
  useEffect(() => {
    const unsub = window.mailAgent.mcp.onActivity((log) => {
      notify(`MCP Agent 调用了 ${log.tool}：${log.summary}`, log.status === 'ok' ? 'info' : 'error')
      void refreshData()
    })
    return unsub
  }, [notify, refreshData])

  // AI 进度（合并刷新，避免每封邮件刷新一次）
  useEffect(() => {
    let timer: number | null = null
    const unsub = window.mailAgent.ai.onProgress((failed) => {
      if (failed) {
        notify(`${failed} 封分拣失败，可点击「AI 整理」重试`, 'error')
        return
      }
      if (timer) return
      timer = window.setTimeout(() => {
        timer = null
        void refreshData()
      }, 800)
    })
    return () => {
      unsub()
      if (timer) window.clearTimeout(timer)
    }
  }, [notify, refreshData])

  useEffect(() => {
    const unsub = window.mailAgent.mail.onFlagSync((payload) => {
      if (payload.failed > 0) {
        notify(`有 ${payload.failed} 封邮件的已读/星标状态暂时未能写回服务器，稍后会自动重试`, 'error')
      }
    })
    return unsub
  }, [notify])

  // 后台定时收信或 iCloud 同步更新后刷新列表
  useEffect(() => {
    const unsub = window.mailAgent.mail.onSynced(() => {
      void refreshData()
    })
    return unsub
  }, [refreshData])

  // 点击系统新邮件通知后直接切换到对应文件夹并打开该邮件
  useEffect(() => {
    const unsub = window.mailAgent.mail.onOpenEmail(async (emailId) => {
      try {
        const full = await window.mailAgent.emails.get(emailId)
        if (!full) return
        setSearch('')
        setUnreadOnly(false)
        setSelectedAccountId(undefined)
        if (full.spamReason) setNav({ type: 'folder', folder: 'spam' })
        else if (full.isDeleted || full.folder === 'Trash') setNav({ type: 'folder', folder: 'trash' })
        else if (full.folder === 'Sent') setNav({ type: 'folder', folder: 'sent' })
        else if (full.isArchived) setNav({ type: 'folder', folder: 'archive' })
        else setNav({ type: 'folder', folder: 'inbox' })

        selectedEmailIdRef.current = full.id
        setSelectedEmailId(full.id)
        setSelectedEmail(full)
        if (!full.isRead) {
          const updated = await window.mailAgent.emails.updateFlags(full.id, { isRead: true })
          if (updated && selectedEmailIdRef.current === full.id) setSelectedEmail(updated)
        }
        void refreshData()
      } catch (err) {
        notifyError(err)
      }
    })
    return unsub
  }, [notifyError, refreshData])

  // macOS 快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        if (accounts.length > 0) setComposeState({ open: true, defaultAccountId: selectedAccountId })
        else setAccountModal({ open: true })
      } else if (e.metaKey && e.key === ',') {
        e.preventDefault()
        setSettingsModal({ open: true, tab: 'ai' })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [accounts.length, selectedAccountId])

  const applyUpdate = useCallback(
    (updated: EmailMessage | null) => {
      if (!updated) return
      if (updated.id === selectedEmailId) setSelectedEmail(updated)
      void refreshData()
    },
    [refreshData, selectedEmailId]
  )

  const handleSelectEmail = useCallback(
    async (email: EmailSummary) => {
      selectedEmailIdRef.current = email.id
      setSelectedEmailId(email.id)
      try {
        const full = await window.mailAgent.emails.get(email.id)
        if (!full || selectedEmailIdRef.current !== email.id) return
        setSelectedEmail(full)
        if (!full.isRead) {
          const updated = await window.mailAgent.emails.updateFlags(full.id, { isRead: true })
          if (updated && selectedEmailIdRef.current === email.id) setSelectedEmail(updated)
          void refreshData()
        }
      } catch (err) {
        notifyError(err)
      }
    },
    [notifyError, refreshData]
  )

  const handleSync = useCallback(async () => {
    setSyncing(true)
    try {
      if (selectedAccountId) {
        const res = await window.mailAgent.mail.syncAccount(selectedAccountId)
        if (res.error) notify(humanizeError(res.error), 'error')
        else notify(`同步完成：新拉取 ${res.fetched} 封邮件`)
      } else {
        const results = await window.mailAgent.mail.syncAll()
        const fetched = results.reduce((sum, r) => sum + r.fetched, 0)
        const errs = results.filter((r) => r.error)
        if (errs.length > 0) {
          const account = accounts.find((item) => item.id === errs[0].accountId)
          const label = account?.name || account?.email || '邮箱'
          notify(`${label} · ${humanizeError(errs[0].error)}${errs.length > 1 ? `（共 ${errs.length} 个账号有同步问题）` : ''}`, 'error')
        }
        else notify(`全部同步完成：共新拉取 ${fetched} 封邮件`)
      }
      await refreshData()
    } catch (err) {
      notifyError(err)
    } finally {
      setSyncing(false)
    }
  }, [accounts, notify, notifyError, refreshData, selectedAccountId])

  const handleBatchTriage = useCallback(async () => {
    setTriaging(true)
    try {
      const { count, failed } = await window.mailAgent.ai.triageBatch(selectedAccountId, 15)
      if (failed) notify(`已整理 ${count} 封，${failed} 封失败，可点击「AI 整理」重试`, 'error')
      else if (count === 0) notify('当前没有待整理的邮件')
      else notify(`AI 已完成 ${count} 封邮件的智能分类与摘要`)
      await refreshData()
    } catch (err) {
      notifyError(err)
    } finally {
      setTriaging(false)
    }
  }, [notify, notifyError, refreshData, selectedAccountId])

  const handleTriageOne = useCallback(
    async (email: EmailMessage) => {
      setTriagingId(email.id)
      try {
        const updated = await window.mailAgent.ai.triageEmail(email.id)
        setSelectedEmail(updated)
        notify('AI 分析完成')
        await refreshData()
      } catch (err) {
        notifyError(err)
      } finally {
        setTriagingId(null)
      }
    },
    [notify, notifyError, refreshData]
  )

  const handleBackfill = useCallback(async () => {
    const serverFolder =
      nav.type === 'folder' && nav.folder === 'sent'
        ? 'Sent'
        : nav.type === 'folder' && nav.folder === 'spam'
          ? 'Junk'
          : nav.type === 'folder' && nav.folder === 'trash'
            ? 'Trash'
            : 'INBOX'
    // 选中单个账号时只回填该账号；「全部账号」时依次回填所有真实账号
    const targets = (selectedAccountId ? accounts.filter((a) => a.id === selectedAccountId) : accounts).filter(
      (account) => account.imapHost !== 'imap.demo.local'
    )
    if (targets.length === 0) {
      notify('当前没有可回填的邮箱账号', 'error')
      return
    }
    setBackfilling(true)
    try {
      let fetched = 0
      let anyMore = false
      for (const account of targets) {
        const result = await window.mailAgent.mail.backfill(account.id, serverFolder)
        fetched += result.fetched
        anyMore = anyMore || result.hasMore
      }
      if (fetched > 0) notify(`已从服务器载入 ${fetched} 封更早的邮件${anyMore ? '，可继续载入' : ''}`)
      else notify(anyMore ? '这一页没有新邮件，可再试一次' : '服务器上没有更早的邮件了')
      await refreshData()
    } catch (err) {
      notifyError(err)
    } finally {
      setBackfilling(false)
    }
  }, [accounts, nav, notify, notifyError, refreshData, selectedAccountId])

  const handleSeedDemo = useCallback(async () => {
    try {
      const res = await window.mailAgent.accounts.seedDemo()
      notify(`已载入 ${res.count} 封演示邮件，可以查看示例摘要并通过 MCP 查信`)
      await refreshData()
    } catch (err) {
      notifyError(err)
    }
  }, [notify, notifyError, refreshData])

  const handleSaveAccount = useCallback(
    async (input: AccountInput) => {
      const firstMailbox = !input.id && !accounts.some((account) => account.imapHost !== 'imap.demo.local')
      const saved = await window.mailAgent.accounts.save(input)
      await refreshData()
      if (firstMailbox) {
        const aiConfig = await window.mailAgent.ai.getConfig().catch(() => null)
        if (aiConfig && !aiConfig.hasApiKey && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(aiConfig.baseUrl)) {
          setSettingsModal({ open: true, tab: 'ai' })
        }
      }
      return saved
    },
    [accounts, refreshData]
  )

  const handleDeleteAccount = useCallback(
    async (account: Account) => {
      try {
        await window.mailAgent.accounts.delete(account.id)
        if (selectedAccountId === account.id) setSelectedAccountId(undefined)
        notify(`已删除账号 ${account.email}`)
        await refreshData()
      } catch (err) {
        notifyError(err)
      }
    },
    [notify, notifyError, refreshData, selectedAccountId]
  )

  const viewTitle = (() => {
    if (nav.type === 'needsReply') return '待回复'
    if (nav.type === 'category') return `AI · ${AI_CATEGORY_META[nav.category].label}`
    return {
      spam: '垃圾邮件',
      inbox: '收件箱',
      starred: '星标邮件',
      archive: '已归档',
      sent: '已发送',
      drafts: '草稿箱',
      trash: '回收站'
    }[nav.folder]
  })()

  const detailBusy = triagingId !== null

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
          setSelectedEmailId(null)
        }}
        counts={counts}
        mcpStatus={mcpStatus}
        onCompose={() =>
          accounts.length > 0
            ? setComposeState({ open: true, defaultAccountId: selectedAccountId })
            : setAccountModal({ open: true })
        }
        onAddAccount={() => setAccountModal({ open: true })}
        onEditAccount={(account) => setAccountModal({ open: true, account })}
        onRetrySync={async (account) => {
          setSyncing(true)
          try {
            const result = await window.mailAgent.mail.syncAccount(account.id, true)
            if (result.error) notify(humanizeError(result.error), 'error')
            else notify(`重试完成：新拉取 ${result.fetched} 封邮件`)
          } catch (err) {
            notifyError(err)
          } finally {
            setSyncing(false)
          }
        }}
        onDeleteAccount={handleDeleteAccount}
        onOpenSettings={(tab = 'ai') => setSettingsModal({ open: true, tab })}
        onOpenChat={() => setShowChat(true)}
        onOpenContacts={() => setShowContacts(true)}
      />

      <EmailList
        title={viewTitle}
        emails={emails}
        drafts={drafts}
        isDraftsView={nav.type === 'folder' && nav.folder === 'drafts'}
        selectedEmailId={selectedEmailId}
        onSelectEmail={handleSelectEmail}
        onOpenDraft={(draft) => setComposeState({ open: true, draft })}
        onDeleteDraft={async (draft) => {
          try {
            await window.mailAgent.drafts.delete(draft.id)
            notify('草稿已删除')
            await refreshData()
          } catch (err) {
            notifyError(err)
          }
        }}
        search={search}
        onSearchChange={setSearch}
        unreadOnly={unreadOnly}
        onToggleUnreadOnly={() => setUnreadOnly((v) => !v)}
        syncing={syncing}
        triaging={triaging}
        onSync={handleSync}
        onBatchTriage={handleBatchTriage}
        hasAccounts={accounts.length > 0}
        onAddAccount={() => setAccountModal({ open: true })}
        onSeedDemo={handleSeedDemo}
        onSetupAi={() => setSettingsModal({ open: true, tab: 'ai' })}
        total={total}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={loadMore}
        onBackfill={accounts.some((account) =>
          account.imapHost !== 'imap.demo.local' && (!selectedAccountId || account.id === selectedAccountId)
        ) ? handleBackfill : undefined}
        backfilling={backfilling}
      />

      <EmailDetail
        email={selectedEmail}
        busy={detailBusy}
        showImages={selectedEmail ? Boolean(showImagesFor[selectedEmail.id]) : false}
        onNotify={notify}
        onToggleImages={() => {
          if (!selectedEmail) return
          const id = selectedEmail.id
          setShowImagesFor((prev) => ({ ...prev, [id]: !prev[id] }))
        }}
        onRestoreSpam={async (email) => {
          try {
            const updated = await window.mailAgent.emails.restoreSpam(email.id)
            applyUpdate(updated)
            notify('已恢复到收件箱')
          } catch (err) {
            notifyError(err)
          }
        }}
        onMarkSpam={async (email) => {
          try {
            const updated = await window.mailAgent.emails.markSpam(email.id, '用户手动标记为垃圾邮件')
            applyUpdate(updated)
            notify('已标记为垃圾邮件')
            await refreshData()
          } catch (err) {
            notifyError(err)
          }
        }}
        onToggleStar={async (email) => {
          try {
            const updated = await window.mailAgent.emails.updateFlags(email.id, { isStarred: !email.isStarred })
            applyUpdate(updated)
          } catch (err) {
            notifyError(err)
          }
        }}
        onToggleArchive={async (email) => {
          try {
            const updated = await window.mailAgent.emails.updateFlags(email.id, { isArchived: !email.isArchived })
            setSelectedEmailId(null)
            notify(email.isArchived ? '已移回收件箱' : '已归档')
            await refreshData()
            if (updated && updated.id === selectedEmailId) setSelectedEmailId(null)
          } catch (err) {
            notifyError(err)
          }
        }}
        onToggleRead={async (email) => {
          try {
            const updated = await window.mailAgent.emails.updateFlags(email.id, { isRead: !email.isRead })
            applyUpdate(updated)
          } catch (err) {
            notifyError(err)
          }
        }}
        onTrash={async (email) => {
          try {
            await window.mailAgent.emails.trash(email.id)
            setSelectedEmailId(null)
            notify('已移到回收站')
            await refreshData()
          } catch (err) {
            notifyError(err)
          }
        }}
        onRestore={async (email) => {
          try {
            await window.mailAgent.emails.restore(email.id)
            setSelectedEmailId(null)
            notify('已恢复到收件箱')
            await refreshData()
          } catch (err) {
            notifyError(err)
          }
        }}
        onDeleteForever={async (email) => {
          try {
            await window.mailAgent.emails.deleteForever(email.id)
            setSelectedEmailId(null)
            notify('邮件已永久删除')
            await refreshData()
          } catch (err) {
            notifyError(err)
          }
        }}
        onOpenAttachment={async (email, attachment) => {
          try {
            const res = await window.mailAgent.attachments.open(email.id, attachment.id)
            if (!res.ok) notify(res.error || '无法打开附件', 'error')
          } catch (err) {
            notifyError(err)
          }
        }}
        onSaveAttachment={async (email, attachment) => {
          try {
            const res = await window.mailAgent.attachments.save(email.id, attachment.id, attachment.filename)
            if (res.ok) notify('附件已保存到 ' + (res.path || ''))
            else if (res.error) notify(res.error, 'error')
          } catch (err) {
            notifyError(err)
          }
        }}
        onTriageOne={handleTriageOne}
        onReply={(email) => setComposeState({ open: true, replyTo: email, replyAll: false, autoAi: false })}
        onReplyAll={(email) => setComposeState({ open: true, replyTo: email, replyAll: true, autoAi: false })}
        onForward={(email) => setComposeState({ open: true, forwardOf: email })}
        onReplyAi={(email) => setComposeState({ open: true, replyTo: email, replyAll: false, autoAi: true })}
      />

      {accountModal.open && (
        <AccountModal
          account={accountModal.account}
          onClose={() => setAccountModal({ open: false })}
          onSaved={handleSaveAccount}
          onDeleted={handleDeleteAccount}
          notify={notify}
        />
      )}

      {composeState.open && (
        <ComposeModal
          accounts={accounts}
          replyToEmail={composeState.replyTo}
          replyAll={composeState.replyAll}
          forwardOf={composeState.forwardOf}
          initialDraft={composeState.draft}
          initialTo={composeState.to}
          autoGenerateAi={composeState.autoAi}
          defaultAccountId={composeState.defaultAccountId || composeState.draft?.accountId || composeState.replyTo?.accountId}
          onClose={() => setComposeState({ open: false })}
          onSent={(kind) => {
            notify(kind === 'draft' ? '草稿已保存' : '邮件已发送')
            void refreshData()
          }}
          notifyError={notifyError}
        />
      )}

      {settingsModal.open && (
        <SettingsModal
          initialTab={settingsModal.tab}
          onSeedDemo={handleSeedDemo}
          onClose={() => setSettingsModal((prev) => ({ ...prev, open: false }))}
          onMcpUpdated={(status) => setMcpStatus(status)}
          notify={notify}
          notifyError={notifyError}
        />
      )}

      {showContacts && (
        <ContactsModal
          onClose={() => setShowContacts(false)}
          onComposeTo={(email) => {
            setShowContacts(false)
            if (accounts.length === 0) {
              setAccountModal({ open: true })
              return
            }
            setComposeState({ open: true, to: email, defaultAccountId: selectedAccountId })
          }}
          notify={notify}
        />
      )}

      {showChat && (
        <InboxChatDrawer
          onClose={() => setShowChat(false)}
          onOpenEmailById={async (id) => {
            const found = await window.mailAgent.emails.get(id)
            if (found) {
              setSelectedEmailId(found.id)
              setSelectedEmail(found)
            }
          }}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full text-[12px] font-medium shadow-lg backdrop-blur ${
            toast.tone === 'error'
              ? 'bg-red-600/95 text-white'
              : 'bg-zinc-900/90 dark:bg-zinc-100/90 text-white dark:text-zinc-900'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}
