# MailAgent (V1)

> 本地优先的 macOS AI 邮箱客户端 —— 支持接入常用邮箱、自填 AI API（BYOK）智能分拣与写作，并内置本地 **MCP Server** 供其他 AI Agent 安全协同处理邮件。

## 核心特性

### 1. 常用邮箱接入与本地优先存储
* 内置常用邮箱预设：**QQ 邮箱、网易 163/126、Gmail、Outlook / Office365、iCloud、腾讯企业邮、阿里企业邮** 及任意自定义 IMAP/SMTP。
* 邮件元数据与正文保存在本地 SQLite 数据库，HTML 邮件经 DOMPurify 净化后在沙箱 iframe 中渲染。
* 邮箱授权码、AI API Key 通过 Electron `safeStorage` 使用 macOS 钥匙串保护，加密后保存到本地数据库。系统加密不可用时会提示保存失败。

### 2. BYOK 多模型 AI 智能管理
* 原生兼容 **OpenAI 兼容接口**（DeepSeek、OpenAI、通义千问、Kimi、OpenRouter、本地 Ollama 等）以及 **Anthropic Claude**、**Google Gemini**。
* **自动分拣与摘要**：新邮件同步后自动生成中文一句话摘要、智能分类（重要 / 工作 / 账单财务 / 个人 / 系统通知 / 订阅推广）、优先级评分、待办事项与“是否需要回复”标记。
* **自然语言规则**：用自然语言编写规则（如“将发票与账单类邮件归类到账单财务”），由 AI 自动判定并执行动作。
* **AI 帮写回复 & 问收件箱 AI**：支持按语气（专业/简洁/友好）结合原邮件上下文生成草稿，支持自然语言检索和问答本地邮件。

### 3. 内置本地 MCP Server（与其他 Agent 互联）
* 客户端内置 **Streamable HTTP MCP Server**（仅监听 `127.0.0.1`，默认端口 `3847`，带随机 Bearer Token 鉴权），并附带 `scripts/mcp-bridge.mjs` 支持 Stdio 桥接。
* 暴露 7 个标准化 MCP Tool：
  * `list_accounts` — 获取已配置邮箱与文件夹统计
  * `search_emails` — 按关键词、分类、未读/待回复状态检索本地邮件
  * `get_email` — 读取指定邮件完整内容、附件与 AI 分析结果
  * `get_inbox_digest` — 获取未读邮件与待回复邮件的 AI 简报与待办
  * `create_draft` — 安全创建本地草稿供人工审核
  * `organize_email` — 标记已读/星标/归档/修改分类
  * `send_email` — 直接发送邮件（**默认关闭**，需在设置中手动开启）
* 客户端「设置 → MCP 服务」支持一键复制 **Cursor / Antigravity (Streamable HTTP)** 与 **Claude Desktop (Stdio Bridge)** 的配置 JSON，并实时展示外部 Agent 调用日志。

---

## 技术栈

* **桌面框架**：Electron + `electron-vite` + React 19 + TypeScript + Tailwind CSS
* **邮件协议**：`imapflow` + `mailparser` + `nodemailer`
* **本地数据库**：`sql.js` (SQLite WASM，零原生编译依赖)
* **AI SDK**：Vercel AI SDK (`ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, `zod`)
* **MCP 协议**：`@modelcontextprotocol/sdk` (Streamable HTTP + Stdio Bridge)

---

## 本地开发与构建（macOS）

```bash
# 使用 pnpm 8 安装依赖（锁文件版本 6）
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

> 首次打开如果不方便立即输入真实邮箱授权码，可点击首页的 **「载入演示收件箱」**，立即体验 AI 分拣、收件箱问答和 MCP 互联能力。
