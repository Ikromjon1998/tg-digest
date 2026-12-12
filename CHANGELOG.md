# Changelog

## 0.6.1

- **On npm.** `npx -y tg-digest <command>` replaces `npx -y github:Ikromjon1998/tg-digest <command>` everywhere: shorter, versioned and faster to start. Pin a version with `npx -y tg-digest@0.6.1`.
- The Release workflow publishes to npm from GitHub Actions with provenance, without a stored token.
- README badges.
- Test data and README examples use made-up names and places only.

## 0.6.0

- **Codex plugin.** `codex plugin marketplace add Ikromjon1998/tg-digest`, then `codex plugin add tg-digest@ikromjon1998`: the server and the skills, in the portable Agent Plugins format (`plugin.json`, `mcp.json`).
- **Quick start** at the top of the README, with one install line each for Claude Code, Codex and Gemini CLI.
- **AGENTS.md** for AI coding agents and contributors: layout, commands, the rules that must not break, and recipes. Codex and Claude Code (2.1.277 or later) read it natively, and Gemini CLI through `.gemini/settings.json`.
- DISCLAIMER.md: a contact for Telegram or other rights holders.

## 0.5.2

- Fewer permission prompts: the digest skill reads all allowed chats with one `get_unread` call instead of one call per chat.
- README and the setup skill: how to allow the reading tools once in `~/.claude/settings.json`, so daily digests run without prompts while tools that change Telegram keep asking.

## 0.5.1

- **Works beyond Claude.** Gemini CLI extension (`gemini extensions install https://github.com/Ikromjon1998/tg-digest`), where the skills load too. README setup for the ChatGPT desktop app and Codex, Claude Desktop, and LM Studio for local models, and which apps can't run it (ChatGPT and Gemini on the web).
- The notice, the disclaimer and the README say how to turn off training on your chats in Claude, ChatGPT and Codex, and Gemini CLI. You don't need to accept the notice again.
- Skills show the `npx` command when they run outside Claude Code.

## 0.5.0

- **Daily digest in Telegram.** The new `send_digest` tool sends a digest Claude wrote to one chat you choose in the terminal: your Saved Messages by default, or another chat with `deliver-to`. It is off by default; turn it on with `delivery on`. Claude can't choose the chat, links are shown as plain URLs, and long digests are split into several messages.
- `deliver-to` refuses bots and channels you don't manage, and asks before choosing a chat other people can read.
- README: how to get a digest every morning with a scheduled task in the Claude desktop app. `status` shows where digests go.

## 0.4.0

- **Updated notice.** The consent notice now also says that tg-digest is provided as is, without warranty, and what you are responsible for: Telegram's terms (including turning off model training on your chats), other people's messages, and the actions you approve. It links to the new [DISCLAIMER.md](DISCLAIMER.md). Everyone is asked to accept it once more: run `consent`. Until then the server shares nothing and says why.
- `status` and `consent` say when you agreed to an earlier version of the notice.
- **Contributing:** commits in pull requests need a DCO sign-off (`git commit -s`), checked on every pull request. Added a Code of Conduct, issue and pull request templates, and clearer expectations in `CONTRIBUTING.md`.
- CI runs with read-only repository permissions.

## 0.3.0

- **Consent.** The MCP server shares nothing until the account owner has read and accepted a notice about what is sent to the AI assistant. `login` asks for it; `consent` and `consent --revoke` manage it. If you logged in with an earlier version, run `consent` once.
- **Direct confirmation.** `allow_chats` and `leave_chats` ask the person through the client's confirmation dialog (MCP elicitation) and do nothing if it is declined or fails. Clients without the dialog fall back to their own tool approval.
- `leave_chats` checks every chat first and asks once for the whole list.
- Added `SECURITY.md` (data flow, threat model, reporting) and `CONTRIBUTING.md`.

## 0.2.0

- `review_chats`: review every group and channel for a cleanup (description, members, unread backlog, last activity, your role, scam/fake labels, how many messages you wrote there, recent posts). Pages through large accounts and stops cleanly when Telegram rate-limits.
- `leave_chats` (organizing tools): leave groups and channels you approved. Skips chats you created and personal chats.
- New `cleanup` skill: two-pass review, report file with a keep / mute / leave verdict per chat, and leaving only after approval.

## 0.1.0

- First release: read-only digests (`list_chats`, `list_folders`, `get_messages`, `get_unread`, `search_messages`), allow list by Telegram folder or chat, opt-in organizing tools (mark read, archive, mute, folders), CLI for login and settings.
