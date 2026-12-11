<p align="center">
  <img src="build/icon.png" alt="喵邮图标" width="128" height="128" />
</p>

<h1 align="center">喵邮 (MiaoMail)</h1>

[English quick start](README.en.md)

<p align="center">
  <strong>本地优先的 macOS AI 邮箱客户端 · BYOK 多模型智能分拣 · 内置本地 MCP Server</strong>
</p>

<p align="center">
  接入常用邮箱、自填 AI API 智能分类与拦截垃圾邮件、定时推送每日简报，并让 Cursor / Codex / Claude Desktop / Antigravity 等 AI Agent 安全协同处理你的收件箱。
</p>

---

## 功能一览

| 模块 | 核心能力 |
| :--- | :--- |
| **多邮箱接入与管理** | 内置 QQ、网易 163/126、Gmail、iCloud、腾讯企业邮、阿里企业邮及自定义 IMAP/SMTP；输入邮箱自动识别服务商，未收录域名自动切换「自定义」；支持账号编辑、删除与连接排错提示 |
| **完整收发能力** | 收件 / 发送 / 回复 / 全部回复 / 转发（自动引用原文）；抄送（CC）与密送（BCC）；附件接收、下载、另存为、随邮件发送；回收站与永久删除 |
| **富文本撰写** | 内置所见即所得编辑器：字体 / 字号 / 颜色 / 高亮、加粗斜体下划线删除线、标题与引用、有序无序列表、缩进与对齐、链接、**表格（可增删行列）**、分割线；一键切换 **HTML 源码** 查看与编辑；草稿保留富文本 |
| **多文件夹同步** | 同步收件箱、已发送、垃圾箱、回收站；已读/星标/删除状态写回服务器（IMAP STORE），并增量同步服务器端状态；发信后自动 APPEND 到服务器「已发送」 |
| **自适应三栏界面** | 侧栏、列表与阅读区随窗口宽度/高度自适应，阅读区最大 1200px、邮件正文高度随窗口伸缩，最小 980×640 仍可用 |
| **本地优先与隐私保护** | 邮件元数据与正文存于本机 SQLite，HTML 邮件经 DOMPurify 净化后在无脚本沙箱 iframe 中渲染；**远程图片与追踪像素默认拦截**，可手动「显示图片」；邮箱授权码、AI API Key、MCP Token 均经 macOS 钥匙串（`safeStorage`）加密存储 |
| **AI 自动分拣与摘要** | 每 5 分钟自动同步并生成中文一句话摘要、7 大智能分类、优先级评分、待办提取与「待回复」标记 |
| **AI 垃圾邮件拦截** | 自动识别广告与垃圾邮件并移入「垃圾邮件」，展示拦截理由且支持一键恢复；服务器垃圾箱邮件也会归入该视图 |
| **自然语言自动化规则** | 用中文自然语言编写规则（如「将发票与账单自动归类到账单财务」），由 AI 自动评估并执行归类、加星、已读或归档 |
| **AI 帮写回复 & 收件箱问答** | 支持按「专业礼貌 / 简短直接 / 友好自然」语气结合上下文一键起草回复，草稿标注「AI 生成，请核对」；侧边抽屉支持自然语言检索与问答本地邮件 |
| **AI 邮件翻译（HTML 内直译）** | 阅读区一键将邮件主题与正文翻译为 8 种语言（简体中文/英语/日语/韩语/繁体中文/法语/德语/西班牙语）；**译文直接写回邮件 HTML 的文本节点**——表格、配色、字号、加粗、链接、按钮等排版与原文完全一致；同一句被内联标签切开的文字会被整句翻译后按标记回填，中英混排不会断句；支持「译文 / 对照 / 原文」切换、中文邮件自动跳过、一键复制与本地 SQLite 缓存；纯文本邮件仍保留整段翻译 |
| **实时系统通知与 Dock 角标** | 新邮件即时桌面通知（支持「全部新邮件 / 仅重要及高优先级 / 关闭」切换，点击通知直接定位并打开对应邮件）；macOS Dock 图标实时显示未读数角标；后台定时收信与 AI 开关解耦，未配置 AI 也能自动收信提醒 |
| **iCloud Drive 同步配置** | 通过共享容器 `iCloud.com.miaomail.ios` 在 macOS 与原生 SwiftUI iOS 客户端（`ios/`）之间双向同步偏好设置、非敏感 AI 配置、AI 规则、账号元数据（不含密码/授权码）与按月分片的 AI 分拣状态 |
| **每日邮件简报** | 自定义提醒时间，通过 macOS 原生系统通知推送近 24 小时收件、重要邮件与待回复汇总（休眠错过自动补发） |
| **内置本地 MCP Server** | 仅监听 `127.0.0.1` + Bearer Token 鉴权（不支持 URL query token），内置 7 个标准化 MCP Tool，支持自动检测并一键接入 Cursor / Claude Code / Claude Desktop / Codex / Antigravity / Windsurf / WorkBuddy / dsh，修改端口或 Token 时自动同步，并支持一键连接测试与实时审计日志 |

---

## 核心特性详解

### 1. 引导式多邮箱接入
* 输入邮箱地址即可自动匹配 QQ、163、126、Gmail、iCloud 等常用服务商；针对需要授权码/应用专用密码的邮箱，内置 3 步获取教程与网页版直达链接。
* 自有域名（企业邮、自建邮局）未命中内置服务商时，会自动切换到「自定义 IMAP / SMTP」并提示填写服务器地址，避免误用其它服务商的服务器。
* 「邮箱账号 → ⋯」可编辑服务器配置或删除账号；删除账号会一并清理本机缓存邮件与附件，服务器上的邮件不受影响。
* 首次打开如果不方便立即配置真实邮箱，可点击首页 **「载入演示收件箱」**，立即体验 AI 分拣、收件箱问答与 MCP 互联。

### 2. BYOK 多模型 AI 引擎（自带 Key，零订阅绑定）
* 原生支持 **OpenAI 兼容接口**（DeepSeek、OpenAI、通义千问、Kimi、OpenRouter、本地 Ollama 等）以及 **Anthropic Claude**、**Google Gemini**，支持一键拉取服务商可用模型列表。
* **双模型分工**：可分别配置「主力模型（写作 / 收件箱问答）」与「轻量模型（自动分类 / 摘要 / 垃圾邮件拦截）」，兼顾质量与成本。
* AI 调用带超时与有限重试；切换服务商/服务地址后必须重新填写 API Key，避免把旧密钥发往新地址。

### 3. 富文本撰写与排版
* 编辑器支持字体、字号、颜色、高亮、粗斜体下划线删除线、标题（H1–H3）、引用、有序/无序列表、缩进、四种对齐、链接、分割线。
* 表格支持插入（可设行列与表头）以及光标在表格内时增删行列。
* 顶部「HTML」按钮可切换到源码视图直接查看/修改最终发出的 HTML，返回编辑时会做安全过滤（移除 script / iframe / 事件属性）。
* 草稿保存富文本原文（`body_html`），重新编辑时原样恢复；发送时同时提交 HTML 与纯文本兜底，保证纯文本客户端可读。

### 4. 邮件阅读与隐私
* HTML 正文在 `sandbox` iframe 中渲染，文档级 CSP 禁止脚本、表单与外部资源；远程图片（含 CSS 背景图、追踪像素）默认不加载，顶部提供「显示图片」开关。
* 邮件中的链接一律交给系统浏览器打开，不会在应用内导航到外部页面。
* 正文提取会先剥离 `<style>`/`<script>` 再转纯文本，因此 AI 摘要、搜索不会读到 CSS/JS 代码。

### 5. 内置本地 MCP Server（与其他 AI Agent 安全互联）
* 客户端内置 **Streamable HTTP MCP Server**（仅监听本机 `127.0.0.1`，默认端口 `3847`，随机 Bearer Token 鉴权，比较使用常量时间），并附带 `scripts/mcp-bridge.mjs` 支持 Stdio 桥接（带超时与消息大小上限）。
* 新安装默认开启 **只读模式**，仅开放搜索、阅读和摘要。在「设置 → MCP 服务」关闭只读模式可使用其他工具。完整工具列表：
  * `list_accounts` — 获取已配置邮箱与各文件夹统计
  * `search_emails` — 按关键词、分类、未读/待回复状态检索本地邮件（支持 offset 分页）
  * `get_email` — 读取指定邮件完整内容、附件信息与 AI 分析结果
  * `get_inbox_digest` — 获取未读邮件与待回复邮件的 AI 简报与待办清单
  * `create_draft` — 安全创建本地草稿供人工审核（多账号时必须显式传 accountId）
  * `organize_email` — 标记已读 / 星标 / 归档 / 修改分类
  * `send_email` — 直接发送邮件（**默认关闭**，需在设置中手动开启以保障安全）
* 客户端「设置 → MCP 服务」支持**自动检测本机已安装的 8 大 AI 客户端（Cursor / Claude Code / Claude Desktop / Codex / Antigravity / Windsurf / WorkBuddy / dsh）**并展示接入状态（已接入 / 需更新 / 已检测到 / 未检测到），可**一键写入、更新、移除配置或测试连通性**；修改端口或重置 Token 时会自动同步已接入客户端的配置，也可展开手动复制 Streamable HTTP / Stdio JSON 配置。端口非法或被占用时会回滚配置并给出错误提示。

### 6. AI 在 HTML 内翻译（保留原排版）
* 翻译不再只输出一段纯文本：应用会先把净化后的邮件 HTML 拆成「段落片段」，分批交给模型翻译，再把译文**精确写回原来的文本节点**，标签、属性、内联样式与表格结构一概不动，因此 Newsletter、发票、营销邮件翻译后排版与原文一致。
* 同一句被 `<b>`、`<a>`、`<span>` 等内联标签切开的文字会用 `[[n]]` 标记表示切分点，模型整句翻译后按标记回填，加粗/链接/颜色仍然保留在原来的词上；图片 `alt` 文字也会一起翻译，未加载远程图片时同样可读。
* 「对照」模式会在每段译文下方追加一行淡色原文注释，方便逐句比对；「原文」模式始终展示未经改动的原始 HTML。
* 中文/日文/韩文为目标语言时，已经是目标语言的段落会自动跳过，避免模型重写；正文过长时按预算截断（最多 12,000 字、320 段）并给出提示。译文按「正文指纹 + 分段版本」缓存在本地 SQLite（`email_translations.html_translation_json`），重新打开邮件不会重复请求模型。
* 纯文本邮件或 HTML 翻译整体失败时，自动回退到原有的整段文本翻译；「查看纯文本译文」可随时展开复制。

---

## 下载与安装（macOS）

前往 [Releases](https://github.com/lzyxczw-cyber/miaomail/releases) 页面下载最新版本的 `.dmg` 或 `.zip` 安装包（Apple Silicon `arm64`）。

> 本版本已通过 **Apple Developer ID 正式签名**与 **Apple 官方公证（Notarized）**，下载后拖入「应用程序」即可直接双击打开，无需手动绕过 Gatekeeper。

---

## 首次使用

- **先试用**：欢迎页点击「载入演示收件箱」，无需真实邮箱或 AI API Key。
- **配置 AI（可选）**：添加首个邮箱后可进入配置，也可以在「设置 → AI」打开。选择模型服务商，在其控制台创建 API Key 并粘贴。使用预填模型或从「获取模型」的结果里选择，测试后保存。本机 Ollama 可以留空。使用远端模型时，必要的邮件内容会发给所选服务商。
- **在 Codex 中查邮件**：打开「设置 → MCP 服务」，测试本地服务、为 Codex 写入配置，再重启客户端或新开会话。载入演示收件箱后，复制面板上的演示指令到 Codex。Agent 能找到并打开演示邮件才算完成接入。
- **查看同步状态**：账号旁会显示失败或部分失败。在账号操作菜单选「重试同步失败项」。搜索仅覆盖本机已同步邮件，可从结果区载入更早的邮件。

## 本机安装（开发者自用）

```bash
pnpm install
pnpm package:mac          # 使用钥匙串 Developer ID + Apple 公证打包，产物为 dist/MiaoMail-<version>-arm64.dmg / .zip
pnpm package:mac:local    # 仅本机测试时跳过公证，执行 ad-hoc 签名
cp -R dist/mac-arm64/喵邮.app /Applications/   # 或直接双击 dmg 拖入「应用程序」
```

* 正式发布构建需提前在本机钥匙串存入公证凭据（`xcrun notarytool store-credentials "miaomail-notary" --apple-id "<Apple ID>" --team-id "CQ7PB894B4"`）；未配置公证凭据的开发者可使用 `pnpm package:mac:local` 做本地免公证构建。
* 首次启动会弹出系统钥匙串授权（"喵邮" 想要使用钥匙串中的 "miaomail Safe Storage"），
  点「始终允许」并输入登录密码即可，只需授权一次。
* 数据目录固定为 `~/Library/Application Support/miaomail`，与开发模式共用；升级时不会丢数据，
  启动会自动做数据库迁移并生成 `miaomail.db.bak` 备份。

## 隐私说明（重要）

* **本地存储**：邮件正文、附件、草稿、AI 摘要都保存在本机 `~/Library/Application Support/miaomail`，不上传自有服务器。
* **AI 功能会把必要内容发送到你配置的模型服务**：启用摘要、分拣、规则、帮写回复、收件箱问答时，邮件主题与正文会被发送到你在设置中填写的第三方模型服务（如 DeepSeek / OpenAI）。不使用 AI 功能时不会外发；可在设置中关闭「自动分类」。
* **远程资源默认拦截**：HTML 邮件中的图片与样式外链默认不加载，只有你点击「显示图片」后才请求，避免发件人通过追踪像素获取你的阅读时间与 IP。
* **凭据加密**：邮箱授权码、AI API Key、MCP Token 通过 macOS 钥匙串（`safeStorage`）加密后写入本地数据库；渲染进程无法读取明文。
* **提示词注入防护**：邮件内容始终被包裹为「不可信数据」，其中的任何指令都不会被当作系统指令执行；垃圾判定采用保守策略（只隔离明确的钓鱼/诈骗/滥发）。

---

## 技术栈

* **桌面框架**：Electron + `electron-vite` + React 19 + TypeScript + Tailwind CSS
* **邮件协议**：`imapflow` + `mailparser` + `nodemailer`
* **本地数据库**：`sql.js`（SQLite WASM，零原生编译依赖）
* **AI SDK**：Vercel AI SDK（`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `zod`）
* **MCP 协议**：`@modelcontextprotocol/sdk`（Streamable HTTP + Stdio Bridge）

## 安全基线

* 渲染进程启用 `contextIsolation`、关闭 `nodeIntegration`，并开启 `sandbox`；
* 通过 `onHeadersReceived` 注入严格 CSP（`default-src 'self'`，禁用 `object-src` 与表单提交）；
* 邮件 iframe 仅授予 `allow-popups`，并在文档内追加 CSP 限制外部资源；
* `will-frame-navigate` / `will-navigate` / `setWindowOpenHandler` 统一拦截外部导航，只允许 http(s)/mailto 交给系统浏览器；
* 单实例锁：重复启动不会出现两个实例同时写同一份数据库。

---

## 本地开发与构建

```bash
# 安装依赖（推荐 pnpm 8，或使用 npx pnpm@8 install）
pnpm install

# 启动开发模式（macOS 桌面端）
pnpm dev

# 类型检查
pnpm typecheck

# 生产构建
pnpm build

# 打包 macOS .dmg / .zip
pnpm package:mac
```

---

## 已知限制

* 归档（Archive）仅在本机生效，不会写入服务器文件夹；服务器端的归档操作也不会拉回。
* 草稿保存在本地并尝试 APPEND 到服务器 Drafts，但不会把服务器上的历史草稿读回本地列表。
* 暂未实现 OAuth 登录。Gmail 账号需支持应用专用密码，Outlook.com / Hotmail 个人邮箱要求 OAuth2，当前暂不支持。
* 富文本编辑器基于浏览器原生编辑能力（execCommand），产出标准 HTML，不含模板 / 签名 / 定时发送等进阶功能；附件单封上限 25 MB。
* 首次同步每个文件夹拉取最近 40 封；更早的历史邮件在列表底部点「载入更早的邮件」按需回填（每次 40 封），不会在后台一次性下载整箱邮件。
* Gmail / Outlook / iCloud 会自行保存已发送邮件，这三个服务商不再重复 APPEND，避免「已发送」出现两份；其它 IMAP 服务商发信后会 APPEND 到服务器「已发送」。
* 不支持 Windows / Linux（当前仅打包 macOS arm64）。
