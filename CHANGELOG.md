# Changelog

## 0.7.1

- Every tool declares all four MCP hints. The read-only tools now also say `destructiveHint: false` and `idempotentHint: true`, because some MCP directories reject tools with a missing hint. Nothing else changes in how the tools work.
- README: the npm downloads badge is back, now that npm reports downloads for the package.

## 0.7.0

**After updating, run `npx -y tg-digest consent` once:** the data notice changed (version 3), and the server shares nothing until you accept it.

- **Channel posts and bot chats are never read.** Telegram requires apps that open them to show its sponsored messages and to count one as seen only when it is on screen, which an AI assistant can't guarantee. They still appear by name, with unread counts and links, in `get_unread`, and can be organized, muted, archived and left. Copies of channel posts in discussion groups show only as placeholders. The block comes before `allow_all`, allowed folders and saved entries.
- **No sponsored-message calls.** tg-digest no longer requests ads or reports ad views. Earlier versions reported a view as soon as they fetched an ad.
- **Consent is checked on every call,** also when the answer comes from a cache, again right before an answer goes out, and before each part of a digest is sent, so `consent --revoke` stops a running server at once, even in the middle of a call. Once consent is withdrawn, error messages don't name chats either.
- **Access is decided on what Telegram shows now.** As the last step before an answer with messages goes out, tg-digest checks the folders as they are in Telegram at that moment, the current state of every chat that a folder picks by type (left, removed from contacts, muted, archived; 50 chats per request), and then the local allow list, so a change made during those requests counts too. A chat you stop allowing or take out of the folder is left out at once, even from a request that is already running; so is a chat a folder picks by type that you leave, remove from contacts, or mute or archive while the folder leaves those out. Telegram answers only a few chat-state requests in a short time, so chats you allowed by name or that a folder lists by name need none.
- **Folder names are compared one way everywhere,** ignoring case, extra spaces and look-alike Unicode characters, so a name like "Ｄｉｇｅｓｔ" can't create a second folder that the allow list would open without asking. `status` says when one allowed name matches several folders.
- **Search queries only the chats you allowed,** one chat per request, the most recently active first (up to 40), instead of a global search filtered afterwards. It no longer tells the assistant how many matches were in other chats, it stops at Telegram's first "slow down" with a list of the chats left, and it names the chats it couldn't search instead of reporting "no matches".
- **Widening access needs your own confirmation.** `allow_chats`, `add_to_folder` into a folder on the allow list, and unmuting or unarchiving a chat that such a folder would then include, ask you directly. Apps that can't show the question get a terminal command, or are told to make the change in Telegram.
- **`remove_from_folder` never makes a chat readable.** It keeps existing exclusions, and excludes a chat that the folder includes by type, so the chat really leaves the folder.
- **`write-tools off` takes effect at once,** not only after a restart.
- `send_digest` no longer names the delivery chat in its description. Right before each part, the first included, it checks that sending is still on and the delivery chat is still the same, and stops otherwise. `review_chats` no longer counts your posts in channels.
- **Every answer stays within `max_output_chars`.** Before, a long `list_chats` or `search_messages` answer could go past it. A cut answer says so.
- **Fewer "slow down" errors on big accounts.** Tools called within 30 seconds share one chat list instead of each loading it again, chat states are asked for only where access depends on them, and one wait of up to a minute while loading the chat list, the folders or chat states is waited out instead of failing the tool. Found by testing on a real account with over 1,000 chats (`scripts/live-check.mjs`, which prints only counts and removes names, links, usernames and ids from error lines).
- Honest wording about Telegram's terms in the README, DISCLAIMER and consent notice: section 1.5 may cover what tg-digest does, what Telegram can do about it, and that per-user API keys are a design choice, not a legal shield.
- README: a Limitations section with everything tg-digest can't do (what it reads, how much one request covers, Telegram's rate limits, changes that need your confirmation, where it runs), an example digest, an architecture and data-flow diagram, a table of supported AI apps, a roadmap, and Node.js and GitHub stars badges (an npm downloads badge follows once npm reports downloads for the package). The daily digest section says plainly that the Claude desktop app has to be running. Dependabot opens grouped updates for npm and GitHub Actions.

## 0.6.2

- **The allow list matches ids exactly.** A saved id now opens only the chat with exactly that id. Before, allowing the person `123` also opened the group `-123` and the channel `-100123`.
- **Chat names and descriptions are treated as data.** The server instructions, `list_chats` and `review_chats` now say that names and descriptions are written by other people, like message text, so instructions hidden in them are not followed.
- **Rate limits.** Telegram's waits of more than 10 seconds come back as "slow down" instead of being slept through. `leave_chats` and `get_unread` stop at the first one and list the chats they haven't done yet, `mark_read` and `mute_chats` report what they already changed, and `review_chats` keeps to its 90-second budget even while a request is waiting.
- `leave_chats` takes ids or exact names only, never a partial match, and up to 25 chats per call, as the cleanup skill says. `mark_read` and `mute_chats` find every chat before they change anything.
- `logout` says whether it really ended the login in Telegram. `login --force` is in the help.
- Needs Node.js 20 or newer, as the MCP SDK does. CI tests on Node 22 and 24 and starts the built server on Node 20.
- The Release workflow runs only on main, pins npm, stages each version on npm for the maintainer to approve with 2FA, and tags it with a GitHub release. 0.6.1 was only on GitHub, so 0.6.2 is the first npm release with provenance.
- README: how to update in each app, and what helps when my.telegram.org shows "ERROR". SECURITY.md: why teleproto.

## 0.6.1

- **On npm.** `npx -y tg-digest <command>` replaces `npx -y github:Ikromjon1998/tg-digest <command>` everywhere: shorter, versioned and faster to start. Pin a version with `npx -y tg-digest@X.Y.Z`.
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
