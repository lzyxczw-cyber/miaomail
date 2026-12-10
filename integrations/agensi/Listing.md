# MiaoMail Inbox Assistant

**Price** Free

**Summary** Find, read, and summarize your MiaoMail inbox through your local MCP connection.

**Description** Find a message by sender or subject, open the relevant email, or get a short digest of unread messages and items awaiting a reply. The skill reads locally synced messages through MiaoMail's MCP server. Try the built-in demo inbox before adding a real email account.

**Requirements** Apple Silicon Mac, MiaoMail 0.5.1 or later, and a desktop agent connected to the MiaoMail local MCP server.

**Creator profile website** https://github.com/lzyxczw-cyber/miaomail

## Test from Agensi

1. Enable read-only mode in MiaoMail and connect Codex. Load the demo inbox.
2. Load the Agensi skill in the same local Codex session, using a private preview if available.
3. Ask Codex to use MiaoMail to open “Q4 客户端架构评审与下周三发版排期确认”. Expected result: the sender asks to confirm the MCP send confirmation dialog and whether the macOS signing certificate is ready.
4. Check that Codex used the local MiaoMail search and read tools. Keep the listing free.
