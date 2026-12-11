import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, Menu, Notification, nativeImage, powerMonitor, session, shell } from 'electron'
import { DatabaseService } from './services/db'
import { MailService } from './services/mail'
import { AiService } from './services/ai'
import { LocalMcpService } from './services/mcp'
import { ICloudSyncService } from './services/icloud-sync'
import { registerIpcHandlers } from './ipc'

let mainWindow: BrowserWindow | null = null
let dbService: DatabaseService | null = null
let mcpService: LocalMcpService | null = null
let icloudSyncService: ICloudSyncService | null = null
let shuttingDown = false

// 单实例锁：避免两个实例各自持有一份内存数据库并互相覆盖
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

function createMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: '编辑',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: '窗口',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath, 'build', 'icon.png')
  ]
  return candidates.find((p) => fs.existsSync(p))
}

/** 只允许在系统浏览器打开 http(s)/mailto，其它协议一律丢弃 */
function openExternalSafely(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl)
    if (['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
      console.info('[link] 用系统浏览器打开', rawUrl)
      void shell.openExternal(rawUrl)
    } else {
      console.warn('[link] 忽略不支持的协议', parsed.protocol, rawUrl)
    }
  } catch {
    // 非法 URL 直接忽略
  }
}

function isInternalUrl(rawUrl: string): boolean {
  if (!rawUrl) return true
  if (rawUrl.startsWith('file://')) return true
  if (rawUrl.startsWith('about:')) return true
  if (rawUrl.startsWith('data:')) return true
  if (rawUrl.startsWith('blob:')) return true
  if (rawUrl.startsWith('devtools://')) return true
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl && rawUrl.startsWith(devUrl)) return true
  return false
}

function applyContentSecurityPolicy(): void {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  const scriptSrc = devUrl ? `script-src 'self' 'unsafe-inline' ${devUrl}` : "script-src 'self'"
  const policy = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    // 邮件正文图片由 iframe 自己的 CSP（meta）控制，顶层放开 http(s) 才能让“显示图片”生效
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "frame-src 'self' data: blob:",
    `connect-src 'self' ${devUrl || ''} ws: http://127.0.0.1:* https://127.0.0.1:*`.trim(),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [policy]
      }
    })
  })
}

function createWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const iconPath = resolveAppIconPath()
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: '喵邮',
    ...(iconPath ? { icon: iconPath } : {}),
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 16, y: 16 },
          vibrancy: 'sidebar',
          visualEffectState: 'followWindow'
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  // 邮件正文渲染在 sandbox iframe 里：target=_blank 的链接会走到 window.open 处理器
  win.webContents.setWindowOpenHandler((details) => {
    if (details.url && details.url !== 'about:blank') {
      openExternalSafely(details.url)
    }
    return { action: 'deny' }
  })

  // 邮件正文里的链接不允许在应用内导航：一律交给系统浏览器。
  // 注意：Electron 36 的 will-frame-navigate 只回调一个 event 对象（含 url / preventDefault），
  // 之前的写法按 (event, details) 取参会拿不到 url，导致 iframe 里的链接点击被静默丢弃。
  win.webContents.on('will-frame-navigate', (event) => {
    const target = (event as { url?: string }).url
    if (!target || isInternalUrl(target)) return
    event.preventDefault()
    openExternalSafely(target)
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return
    event.preventDefault()
    openExternalSafely(url)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

if (gotTheLock) {
  // 主进程未捕获异常时先落盘，尽量不丢用户操作
  process.on('uncaughtException', (err) => {
    console.error('[main] uncaught exception', err)
    try {
      dbService?.flush()
    } catch {
      // ignore
    }
  })

  process.on('unhandledRejection', (err) => {
    console.error('[main] unhandled rejection', err)
  })

  app.whenReady().then(async () => {
    app.setName('喵邮')
    const iconPath = resolveAppIconPath()
    if (process.platform === 'darwin') {
      if (iconPath) {
        const dockIcon = nativeImage.createFromPath(iconPath)
        if (!dockIcon.isEmpty()) {
          app.dock?.setIcon(dockIcon)
        }
      }
      app.setAboutPanelOptions({
        applicationName: '喵邮',
        applicationVersion: app.getVersion(),
        version: '',
        credits: '本地优先的 macOS AI 邮箱客户端',
        ...(iconPath ? { iconPath } : {})
      })
    }
    createMenu()
    applyContentSecurityPolicy()

    dbService = new DatabaseService()
    await dbService.init()

    const updateDockBadge = (): void => {
      if (process.platform !== 'darwin' || !dbService) return
      const prefs = dbService.getAppPreferences()
      const unread = dbService.getFolderCounts().unread
      const label = prefs.dockBadgeEnabled && unread > 0 ? (unread > 99 ? '99+' : String(unread)) : ''
      app.dock?.setBadge(label)
    }

    const openEmailInWindow = (emailId: string): void => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        mainWindow = createWindow()
        mainWindow.once('ready-to-show', () => {
          mainWindow?.webContents.send('mail:openEmail', emailId)
        })
        return
      }
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
      mainWindow.webContents.send('mail:openEmail', emailId)
    }

    let onRemoteSyncApplied: (() => void) | null = null
    const mailService = new MailService(dbService)
    const aiService = new AiService(dbService)
    icloudSyncService = new ICloudSyncService(dbService, () => {
      updateDockBadge()
      onRemoteSyncApplied?.()
    })
    mcpService = new LocalMcpService(dbService, mailService, (log) => {
      updateDockBadge()
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('mcp:activity', log)
      }
    })

    const hooks = registerIpcHandlers(dbService, mailService, aiService, mcpService, icloudSyncService, {
      updateDockBadge,
      openEmailInWindow
    })
    onRemoteSyncApplied = hooks.onRemoteConfigSynced

    icloudSyncService.start()
    updateDockBadge()

    try {
      await mcpService.start()
    } catch (err) {
      console.warn('[mcp] failed to auto-start MCP server:', err)
    }

    mainWindow = createWindow()

    const checkReport = (): void => {
      const report = dbService?.takeDueReport()
      if (report && Notification.isSupported()) {
        new Notification({
          title: '喵邮每日简报',
          body: `近 24 小时收到 ${report.received} 封，重要 ${report.important} 封，当前待回复 ${report.pending} 封。`
        }).show()
      }
    }
    checkReport()
    const timer = setInterval(checkReport, 30_000)
    powerMonitor.on('resume', checkReport)

    app.once('before-quit', () => {
      clearInterval(timer)
      powerMonitor.off('resume', checkReport)
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow()
      }
    })
  })

  // 退出前同步落盘；MCP 服务的关闭不阻塞退出流程，避免用户点退出后应用卡住
  app.on('before-quit', () => {
    if (shuttingDown) return
    shuttingDown = true
    icloudSyncService?.stop()
    try {
      dbService?.flush()
    } catch {
      // ignore
    }
    void mcpService?.stop().catch(() => {})
  })

  // 异常退出前尽可能落盘
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      try {
        dbService?.flush()
      } catch {
        // ignore
      }
      process.exit(0)
    })
  }

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
