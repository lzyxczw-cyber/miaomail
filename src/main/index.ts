import fs from 'fs'
import path from 'path'
import { app, BrowserWindow, Menu, nativeImage, Notification, powerMonitor, shell } from 'electron'
import { DatabaseService } from './services/db'
import { MailService } from './services/mail'
import { AiService } from './services/ai'
import { LocalMcpService } from './services/mcp'
import { registerIpcHandlers } from './ipc'

let mainWindow: BrowserWindow | null = null
let dbService: DatabaseService | null = null
let mcpService: LocalMcpService | null = null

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
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  win.webContents.setWindowOpenHandler((details) => {
    if (details.url.startsWith('http://') || details.url.startsWith('https://')) {
      shell.openExternal(details.url)
    }
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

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

  dbService = new DatabaseService()
  await dbService.init()

  const mailService = new MailService(dbService)
  const aiService = new AiService(dbService)
  mcpService = new LocalMcpService(dbService, mailService, (log) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('mcp:activity', log)
    }
  })

  registerIpcHandlers(dbService, mailService, aiService, mcpService)

  try {
    await mcpService.start()
  } catch (err) {
    console.warn('[mcp] failed to auto-start MCP server:', err)
  }

  mainWindow = createWindow()
  const checkReport = () => {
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

app.on('before-quit', () => {
  dbService?.flush()
  mcpService?.stop().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
