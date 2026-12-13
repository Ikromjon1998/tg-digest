# Security

## Reporting a vulnerability

Please don't open a public issue. Report it privately on GitHub: open the **Security** tab of this repository and choose **Report a vulnerability** (https://github.com/Ikromjon1998/tg-digest/security/advisories/new). If that button isn't there, open an issue that only asks for a private contact, with no details.

Fixes go into the latest version only. tg-digest is maintained in spare time and has no bug bounty, so please allow some time for a reply.

## Where your data goes

- **Local only.** tg-digest runs on your computer as an MCP server that talks to its client over stdio. It opens no network port, has no server of its own, and sends no analytics.
- **Telegram.** It connects only to Telegram, over Telegram's encrypted protocol (MTProto), with your own api_id.
- **Your AI assistant.** When the assistant calls a tool, tg-digest returns chat names, types and unread counts, the text of messages in chats you allowed, and chat descriptions and member counts during a review. Channel posts and bot chats are never read. Nothing is shared until the account owner agrees: `login` shows the notice and asks, and `consent --revoke` withdraws it. Consent is checked on every tool call, also when the answer comes from a cache, and again right before an answer goes out, so withdrawing it stops a running server at once. The assistant's provider handles that data under its own terms (for Claude: https://www.anthropic.com/legal/privacy).
- **On disk.** tg-digest stores only `config.json` (settings, api_id/api_hash, consent) and `session.txt` (the login) in `~/.config/tg-digest` (Windows: `%APPDATA%\tg-digest`). On macOS and Linux both files are readable only by your user (folder 0700, files 0600). On Windows they are protected by your user profile's permissions.
- **Not stored by tg-digest, but kept elsewhere.** Messages are never saved by tg-digest. Your AI client may keep its own history, though: Claude Code saves session transcripts, tool results included, under `~/.claude`. The cleanup skill also writes `telegram-cleanup-report.md` in the folder where you run it.

## The Telegram login

`session.txt` works like a logged-in device: whoever has it can use your Telegram account.

- Don't share or commit it, and don't run tg-digest on a computer other people use.
- It appears in Telegram under **Settings → Devices** as *tg-digest (Claude)*. Terminate it there, or run `logout`, to revoke it.
- Turn on two-step verification in Telegram.

## Safeguards against misuse through the AI

Messages, chat names and chat descriptions are written by other people and can contain instructions meant for the AI (prompt injection). tg-digest is built so that following such instructions can do little harm:

- The server tells the assistant to treat message text, chat names and descriptions as data, and every tool output that shows them repeats that.
- It is read-only by default. **Sending is off by default too.** After `delivery on`, `send_digest` can send only to the one chat set in the terminal (your Saved Messages unless you chose another). The AI can't choose or change that chat, and links in sent digests are shown as plain URLs, so a manipulated digest can't disguise where a link goes.
- Message text can only be read from allowed chats, and never from channels or bot chats, whatever the allow list says. Names and unread counts of all chats are visible.
- Search queries only allowed chats, one chat per request, so nothing from other chats is fetched, and the assistant learns nothing about matches elsewhere.
- **Widening what the assistant may read** (`allow_chats`, or `add_to_folder` into a folder on the allow list) asks you directly, in your client's confirmation dialog (MCP elicitation), outside the model's control. Clients that can't show the dialog get a terminal command instead: access is never widened without your own confirmation.
- **Leaving chats** (`leave_chats`) asks you directly too. Clients that can't show the dialog fall back to their own tool approval, so don't auto-approve `leave_chats` there.
- Removing a chat from a folder never makes it readable: an existing exclusion is kept, and a chat the folder includes by type is excluded instead.
- Tools that change Telegram (mark read, archive, mute, folders, leave) exist only after `write-tools on`, and `write-tools off` takes effect with the next call.
- Chats you created, personal chats and bots are never left.

## Supply chain

- `dist/tg-digest.js` bundles the source with its dependencies: [teleproto](https://github.com/sanyok12345/teleproto) for the Telegram protocol, the official MCP TypeScript SDK, and zod. Their licenses are in `dist/THIRD_PARTY_LICENSES.txt`.
- Why teleproto and not GramJS, which it was forked from in 2025: teleproto ships the current Telegram API layer and is released often, while GramJS's latest release (2.26.22, July 2026) is still on layer 198. The trade-off is that teleproto has a single maintainer. The exact version is bundled into `dist/`, so a new teleproto version reaches users only through a commit in this repository, where the change to the bundle is visible.
- CI rebuilds the bundle on every push and fails if it differs from the committed one.
- `npm audit` reported no known vulnerabilities at the time of release.
- To pin a version, name it: `npx -y tg-digest@X.Y.Z login`, with a version listed on [npm](https://www.npmjs.com/package/tg-digest?activeTab=versions). Versions published by the Release workflow carry npm provenance, so npm shows which commit and workflow built them, and each one has a `vX.Y.Z` tag and a GitHub release.

## Known limitations

- Telegram's API terms (section 1.5) and its Terms of Service for Content Licensing prohibit using Telegram data for AI, including deploying models. Read literally, that can cover what tg-digest does. Telegram has not said whether it does. See [DISCLAIMER.md](DISCLAIMER.md).
- The chat list Telegram sends includes each chat's last message. tg-digest uses only its date and passes no text from it to the assistant.
- `send_digest` sends whatever the assistant wrote. If a message in your chats manipulated the assistant, that text lands in your delivery chat. Use a chat only you read, and treat links in digests as carefully as links in the chats themselves.
- The confirmation dialog is tested with 2025-revision MCP clients (what Claude Code uses today). The path for 2026-07-28-revision clients follows the MCP SDK's documented flow but hasn't been tested with a real client yet. It refuses rather than acts if anything goes wrong.
