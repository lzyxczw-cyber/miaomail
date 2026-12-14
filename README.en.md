# MiaoMail quick start

MiaoMail is a local-first email client for Apple Silicon Macs. It can connect a local AI agent to your inbox through MCP for email search, reading, and inbox digests.

## Try it with Codex

1. Download the arm64 DMG from [GitHub Releases](https://github.com/lzyxczw-cyber/miaomail/releases), move MiaoMail to Applications, and open it.
2. Click **载入演示收件箱** (Load demo inbox) on the welcome screen. The demo works without a real mailbox or an AI API key.
3. Open **设置 → MCP 服务** (Settings → MCP). Click **测试本地服务** (Test local server), then **一键接入** (Connect) next to Codex.
4. Restart Codex or start a new session after the configuration is written. Ask Codex to use MiaoMail to find and open the demo message titled “Q4 客户端架构评审与下周三发版排期确认” and report the two items that need confirmation. You can copy this prompt from the MCP settings panel.

The local test confirms MiaoMail is reachable. A response based on the demo email confirms that the agent has loaded the tools. On a fresh installation, read-only mode exposes search, reading, and inbox digests. MCP searches cover locally synced messages.

## Configure an AI provider (optional)

In **设置 → AI** (Settings → AI), pick a provider and open its API key console. Paste a key from that provider, then keep the preset model or fetch the available models. Test the connection and save. For local Ollama, start the service with a model installed and leave the key blank.

When you use MiaoMail’s AI features with a remote model, the selected provider receives the email content it needs for the request. You can skip AI setup and still send and receive email.

## Local contacts and recipient autocomplete

Recipients you send to (To / Cc / Bcc), senders of incoming mail, and addresses typed into saved drafts are recorded in the local SQLite database. Junk, trash, and your own addresses are skipped, and nothing is uploaded or synced.

While composing, type a name or address in **To / Cc / Bcc** to see suggestions. An empty field lists recent contacts; matching prefers prefix hits, then usage and recency, and addresses already present are excluded. Use ↑/↓ to move, Enter or Tab to complete, Esc to dismiss, or click an entry. A pick is inserted as `Name <email>` with a trailing separator; Enter during IME composition is ignored so Chinese/Japanese input works normally. The sidebar **通讯录** (Contacts) entry opens a searchable list with send/receive counts and last-used time, with actions to compose or remove a contact. The first launch after upgrading backfills the index once from existing mail and sent folders.

## Drag and drop attachments

While composing, drag one or more files anywhere onto the compose window and release — a dashed overlay shows that the window is a drop target. Real local files are staged from their path on disk; virtual files dragged out of a web page or Photos have no path, so their content is read first and staged the same way. Each file must be 25 MB or smaller, and one message can carry up to 20 attachments. Per-file failures (too large, a folder, unreadable) are reported individually without aborting the rest of the batch, staged copies are cleaned up when you remove an attachment or close the composer, and saving a draft keeps its attachments.

## Translate inside the email HTML

Open a message and use **翻译** (Translate) in the reading toolbar. Instead of printing a plain-text translation, MiaoMail splits the sanitized email HTML into text segments, translates them in batches, and writes the result back into the original text nodes. Tables, fonts, colors, bold text, links and buttons keep their exact layout. Text that is split by inline tags is translated as one sentence and reassembled with the same inline formatting. Switch between **译文 / 对照 / 原文** (Translation / Bilingual / Original); the bilingual view adds a muted copy of each original paragraph under its translation. Segments that are already in the target language are skipped, very long messages are budgeted (up to 12,000 characters / 320 segments) with a notice, results are cached locally in SQLite, and plain-text messages fall back to the original whole-body translation.
