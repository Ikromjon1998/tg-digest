# Security

## Reporting a vulnerability

Please don't open a public issue. Report it privately on GitHub: open the **Security** tab of this repository and choose **Report a vulnerability** (https://github.com/Ikromjon1998/tg-digest/security/advisories/new). If that button isn't there, open an issue that only asks for a private contact, with no details.

Fixes go into the latest version only. tg-digest is maintained in spare time and has no bug bounty, so please allow some time for a reply.

## Where your data goes

- **Local only.** tg-digest runs on your computer as an MCP server that talks to its client over stdio. It opens no network port, has no server of its own, and sends no analytics.
- **Telegram.** It connects only to Telegram, over Telegram's encrypted protocol (MTProto), with your own api_id.
- **Your AI assistant.** Tools can return chat names, @usernames, ids, types, unread and mention counts, last-message times, folders and muted or archived state, messages in allowed chats, and during reviews descriptions, member counts, your role and how often you wrote in a group. Channel posts and bot chats are never read. The assistant's provider handles that data under its own terms (for Claude: https://www.anthropic.com/legal/privacy).
- **Consent.** Nothing is shared through MCP until the account owner accepts the notice during `login` or `consent`. The server checks consent on every call, on cache reads and before returning an answer. Running `consent --revoke` stops sharing immediately, even for calls in progress.
- **On disk.** tg-digest stores only `config.json` (settings, api_id/api_hash, consent), `settings.json` (privacy mode and the answer language, once you set one of them) and `session.txt` (the login) in `~/.config/tg-digest` (Windows: `%APPDATA%\tg-digest`). On macOS and Linux these files are readable only by your user (folder 0700, files 0600). On Windows they are protected by your user profile's permissions.
- **Not stored by tg-digest, but kept elsewhere.** Messages are never saved by tg-digest. Your AI client may keep its own history, though: Claude Code saves session transcripts, tool results included, under `~/.claude`. The cleanup skill also writes `telegram-cleanup-report.md` in the folder where you run it.

## The Telegram login

`session.txt` works like a logged-in device: whoever has it can use your Telegram account.

- Don't share or commit it, and don't run tg-digest on a computer other people use.
- It appears in Telegram under **Settings → Devices** as *tg-digest (Claude)*. Terminate it there, or run `logout`, to revoke it.
- Turn on two-step verification in Telegram.

## What privacy mode covers

By default, the assistant can list names and unread counts for all chats. With `privacy on`, MCP tools show only readable chats and folder names on the allow list. This hides channel and bot chat entries too, even during cleanup. Allowed messages, author names, captions and file labels can still identify people or mention other chats. Digest delivery still goes to the configured destination, whose name is hidden in the MCP receipt. Organizing tools change only chats that are readable when their turn comes: on your allow list as it is at that moment, and in Telegram as of the tool's last look. That look is at most 30 seconds old, and so is what Telegram said about a chat whose own state (muted, archived, its name) decides. Their answers name a chat only when a look at most five seconds old finds it readable, and count the others without their names.

How current this is: message text goes out only after a check of the chats' states and your folders that is at most five seconds old. If Telegram answers too slowly for that, the tool says so and shares nothing. A list of names waits out one delay that Telegram asks for, so it can be up to about a minute behind Telegram. That includes the list of chats that opens `get_unread` and the names and counts of `review_chats`: only the chats whose messages are shown get the five-second check. Both fetch more after that look, so it can be older when the answer is written. When it is more than two minutes old for a chat that a folder picks by type, `get_unread` leaves that chat out and says that some chats may be missing, and `review_chats` shares nothing and says that Telegram answered too slowly. Your own allow list is read again for every chat after the last request.

Privacy mode needs tg-digest 0.8.0 or later in every app that runs it. An older version doesn't know the setting and lists all chat names, so update tg-digest in each app. The setting is kept in `settings.json`, which older versions don't touch: when one of them saves another setting, privacy stays on. If `settings.json` can't be read, tg-digest shares nothing until you fix or delete the file. A call that was running while you switched privacy has its result withheld, also when you switched it back before the call ended.

Run `npx -y tg-digest permissions` yourself to check what is visible and why. This terminal report shows no message text but can identify hidden chats. Keep it private.

These limits apply to MCP. The owner CLI and Telegram session have wider access. An agent with your shell or file permissions may run the CLI, change settings or use your session directly. Interactive prompts are no substitute for restricting the agent's access to commands and files.

## Safeguards against misuse through the AI

Messages, chat names and chat descriptions are written by other people and can contain instructions meant for the AI (prompt injection). tg-digest is built so that following such instructions can do little harm:

- The server tells the assistant to treat message text, chat names and descriptions as data, and every tool output that shows them repeats that.
- The `language` command saves only a language code, and the server writes the language's name itself. The setting can't carry other words to the assistant, so it needs no confirmation.
- It is read-only by default. **Sending is off by default too.** After `delivery on`, `send_digest` can send only to the one chat set in the terminal (your Saved Messages unless you chose another). MCP tools can't change the destination. Sent digests show links as plain URLs.
- Message text can only be read from allowed chats, and never from channels or bot chats, whatever the allow list says.
- Search queries only chats that were readable when it started, one chat per request, and shows matches only from chats that pass the check right before the answer. The assistant learns nothing about matches elsewhere. A search of one chat that stopped being readable says nothing about its messages, not even that none were found.
- **Widening access through MCP** requires your client's confirmation dialog (MCP elicitation). This includes unmuting or unarchiving a chat when that would make it readable: at once, when a mute ends by itself, or when the next message takes an unmuted chat out of the archive. When a folder goes by who is a contact and Telegram leaves that out for a person, the question is asked if either case would make the chat readable. Without that dialog the server directs you to your terminal or Telegram, also in an app that can only open a link: the question is a form. In privacy mode grant new access yourself in the terminal. The question goes by what Telegram and your allow list show when it is asked. Both are looked at again after you answer, and Telegram again when its last answer about the chats is more than 30 seconds old while chats are changed. A chat the change would open by then that you weren't asked about is left as it is. A change you make in Telegram between two looks can go unnoticed for up to 30 seconds.
- **The dialog belongs to your AI app.** tg-digest sends the question through the app and gets the answer from it. It checks that an answer belongs to the question it asked, about the same chats, and takes it once. A no ends the call, also when nothing would be asked any more, and so does an answer in a form tg-digest can't read. With MCP protocols before 2026-07-28 the app says once, when it connects, whether it can show the dialog, and tg-digest goes by that. It can't check that a person gave it: an app that answers for you looks the same to tg-digest as you do. Use an app you trust. Where that isn't enough, grant access in your terminal, where tg-digest asks you itself.
- **Terminal confirmation.** `allow`, `allow --folder`, `allow-all on`, `write-tools on`, `delivery on`, `deliver-to` and `privacy off` require interactive confirmation when granting permissions or changing the destination.
- **Leaving chats** (`leave_chats`) asks you directly too. Clients that can't show the dialog fall back to their own tool approval, so don't auto-approve `leave_chats` there.
- Removing a chat from a folder never makes it readable: an existing exclusion is kept, and a chat the folder includes by type is excluded instead. A person whose contact status Telegram left out is excluded when either case would keep them in.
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
