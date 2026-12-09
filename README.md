<p align="center">
  <img src="build/icon.png" alt="喵邮图标" width="128" height="128" />
</p>

<h1 align="center">喵邮 (MiaoMail)</h1>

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
| **多邮箱接入与引导** | 内置 QQ、网易 163/126、Gmail、Outlook、iCloud、腾讯企业邮、阿里企业邮及自定义 IMAP/SMTP；输入邮箱自动识别服务商，提供 3 步授权码获取指引与连接排错提示 |
| **本地优先与隐私保护** | 邮件元数据与正文存于本机 SQLite，HTML 邮件经 DOMPurify 净化后在沙箱 iframe 中渲染；邮箱授权码与 AI API Key 经 macOS 钥匙串（`safeStorage`）加密存储，不上传第三方服务器 |
| **AI 自动分拣与摘要** | 每 5 分钟自动同步并生成中文一句话摘要、7 大智能分类、优先级评分、待办提取与「待回复」标记 |
| **AI 垃圾邮件拦截** | 自动识别广告与垃圾邮件并移入「垃圾邮件」，展示拦截理由且支持一键恢复至收件箱 |
| **自然语言自动化规则** | 用中文自然语言编写规则（如「将发票与账单自动归类到账单财务」），由 AI 自动评估并执行归类、加星、已读或归档 |
| **AI 帮写回复 & 收件箱问答** | 支持按「专业礼貌 / 简短直接 / 友好自然」语气结合上下文一键起草回复；侧边抽屉支持自然语言检索与问答本地邮件 |
| **每日邮件简报** | 自定义提醒时间，通过 macOS 原生系统通知推送近 24 小时收件、重要邮件与待回复汇总（休眠错过自动补发） |
| **内置本地 MCP Server** | 仅监听 `127.0.0.1` + Bearer Token 鉴权，内置 7 个标准化 MCP Tool，支持一键配置 Codex / Cursor / Claude Desktop，并实时审计外部 Agent 调用日志 |

---

## 核心特性详解

### 1. 引导式多邮箱接入
* **自动识别与分步引导**：输入邮箱地址即可自动匹配 QQ、163、126、Gmail、Outlook、iCloud 等常用服务商；针对需要授权码/应用专用密码的邮箱，内置 3 步获取教程与网页版直达链接。
* **开箱即体验**：首次打开如果不方便立即配置真实邮箱，可点击首页 **「载入演示收件箱」**，立即体验 AI 分拣、收件箱问答与 MCP 互联。

### 2. BYOK 多模型 AI 引擎（自带 Key，零订阅绑定）
* 原生支持 **OpenAI 兼容接口**（DeepSeek、OpenAI、通义千问、Kimi、OpenRouter、本地 Ollama 等）以及 **Anthropic Claude**、**Google Gemini**，支持一键拉取服务商可用模型列表。
* **双模型分工**：可分别配置「主力模型（写作 / 收件箱问答）」与「轻量模型（自动分类 / 摘要 / 垃圾邮件拦截）」，兼顾质量与成本。

### 3. 内置本地 MCP Server（与其他 AI Agent 安全互联）
* 客户端内置 **Streamable HTTP MCP Server**（仅监听本机 `127.0.0.1`，默认端口 `3847`，带随机 Bearer Token 鉴权），并附带 `scripts/mcp-bridge.mjs` 支持 Stdio 桥接。
* 暴露 **7 个标准化 MCP Tool**：
  * `list_accounts` — 获取已配置邮箱与各文件夹统计
  * `search_emails` — 按关键词、分类、未读/待回复状态检索本地邮件
  * `get_email` — 读取指定邮件完整内容、附件信息与 AI 分析结果
  * `get_inbox_digest` — 获取未读邮件与待回复邮件的 AI 简报与待办清单
  * `create_draft` — 安全创建本地草稿供人工审核
  * `organize_email` — 标记已读 / 星标 / 归档 / 修改分类
  * `send_email` — 直接发送邮件（**默认关闭**，需在设置中手动开启以保障安全）
* 客户端「设置 → MCP 服务」支持**一键配置 Codex / Cursor / Claude Desktop**，也可一键复制 Streamable HTTP / Stdio JSON 配置。

---

## 下载与安装（macOS）

前往 [Releases](https://github.com/lzyxczw-cyber/miaomail/releases) 页面下载最新版本的 `.dmg` 或 `.zip` 安装包（Apple Silicon `arm64`）。

> 本项目当前为自签名本地构建，首次打开若系统提示无法验证开发者，可在「系统设置 → 隐私与安全性」中选择「仍要打开」，或右键点击应用图标选择「打开」。

---

## 技术栈

* **桌面框架**：Electron + `electron-vite` + React 19 + TypeScript + Tailwind CSS
* **邮件协议**：`imapflow` + `mailparser` + `nodemailer`
* **本地数据库**：`sql.js`（SQLite WASM，零原生编译依赖）
* **AI SDK**：Vercel AI SDK（`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `zod`）
* **MCP 协议**：`@modelcontextprotocol/sdk`（Streamable HTTP + Stdio Bridge）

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
