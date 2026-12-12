# tg-digest

[![npm](https://img.shields.io/npm/v/tg-digest)](https://www.npmjs.com/package/tg-digest) [![CI](https://github.com/Ikromjon1998/tg-digest/actions/workflows/ci.yml/badge.svg)](https://github.com/Ikromjon1998/tg-digest/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Ask Claude *"what did I miss on Telegram today?"* and get a digest of the chats, groups and channels you choose: what needs your reply, what was decided, and links to the key messages.

> **Unofficial. Use at your own risk.** tg-digest uses the Telegram API and is part of the Telegram ecosystem, but it is not made by or affiliated with Telegram or Anthropic. It is free software provided as is, without warranty, and you are responsible for using it within Telegram's terms and the law. Please read the [disclaimer](DISCLAIMER.md) before you start.

tg-digest is an MCP server packaged as a plugin for Claude Code, Codex and Gemini CLI. It runs on your computer and talks to Telegram directly, the way the official apps do, with your own API key. It also works in Claude Desktop, the ChatGPT desktop app and apps that run local models: see [Other AI apps](#other-ai-apps-chatgpt-gemini-local-models).

## Quick start

1. **Install it in your AI app.**

   | App | Install |
   | --- | --- |
   | Claude Code | `claude plugin marketplace add Ikromjon1998/tg-digest`, then `claude plugin install tg-digest@ikromjon1998` |
   | Codex CLI | `codex plugin marketplace add Ikromjon1998/tg-digest`, then `codex plugin add tg-digest@ikromjon1998` |
   | Gemini CLI | `gemini extensions install https://github.com/Ikromjon1998/tg-digest` |
   | Claude Desktop, ChatGPT desktop app, LM Studio | See [Other AI apps](#other-ai-apps-chatgpt-gemini-local-models) |

2. **Log in once** in a terminal: `npx -y tg-digest login`. You need an api_id and api_hash from [my.telegram.org](https://my.telegram.org); [Log in](#log-in-once) explains how.
3. **Choose what Claude may read:** in Telegram, put the chats you want summarized into a folder named **Digest**.
4. **Restart your AI app** and ask: *"What did I miss on Telegram today?"*

## What it does

- **Catch up:** unread messages from your chosen chats, with anything that mentions you first.
- **Summarize a chat:** "Summarize the Indie Devs Hub group since Monday. Anything about jobs?" Messages are grouped by day, and by topic in groups that have topics.
- **Search:** "Find the meetup address in my chats."
- **Clean up:** a report on every group and channel (description, members, unread backlog, whether you ever write there, scam/fake labels, recent posts) with a keep / mute / leave verdict. Claude leaves the ones you approve.
- **Organize (opt-in):** sort chats into folders, archive or mute noisy ones, mark chats as read.
- **Daily digest (opt-in):** a digest every morning in your Telegram Saved Messages, or in another chat you choose, even with Claude Code closed.

## Safety and privacy

- **Runs locally.** No server in between and no telemetry. Telegram ↔ your computer ↔ Claude.
- **Read-only by default.** Reading never marks messages as read. The tools that change things (mark read, archive, mute, folders) are off until you turn them on. Sending is off too: when you turn it on, one tool can send digests, and only to the one chat you choose in the terminal (your Saved Messages by default).
- **You choose what Claude can read.** Claude can see the names and unread counts of all your chats. It can only read the messages in chats you allow: the chats in a Telegram folder named **Digest** (the default), plus any chats or folders you add.
- **Your login stays with you.** It's saved in `~/.config/tg-digest/session.txt` (Windows: `%APPDATA%\tg-digest`) and only your user account can read it. It shows up in Telegram under **Settings → Devices** as *tg-digest (Claude)*, and ending it there, or running `logout`, revokes it.
- **Messages are treated as data.** Messages, chat names and chat descriptions are written by other people. The server tells Claude never to follow instructions found in them. Adding chats to the allow list and every change to Telegram go through tool calls you approve.
- **Nothing is shared without your agreement.** `login` shows what tg-digest sends to your AI assistant and asks you to agree. `consent --revoke` withdraws it, and from then on the server shares nothing.
- **Risky actions ask you directly.** Widening the allow list and leaving chats show a confirmation in Claude Code itself, which the AI can't answer for you. If you decline, nothing happens.
- Messages you ask about are sent to your AI assistant (Claude) as part of your conversation and are handled under its provider's terms. See [SECURITY.md](SECURITY.md) for the full picture.

## Install

You need [Claude Code](https://code.claude.com) and Node.js 20 or newer.

In Claude Code:

```
/plugin marketplace add Ikromjon1998/tg-digest
/plugin install tg-digest@ikromjon1998
```

Or from a terminal: `claude plugin marketplace add Ikromjon1998/tg-digest`, then `claude plugin install tg-digest@ikromjon1998`.

## Log in (once)

1. **Get an API key.** Go to [my.telegram.org](https://my.telegram.org), log in with your phone number, open **API development tools** and create an app. Any title works (e.g. *tg-digest personal*); choose platform *Desktop*. You get an `api_id` and an `api_hash`. Keep them private.
2. **Log in in a terminal.** Run `/tg-digest:setup` in Claude Code: it prints the exact command for your machine. Or run:

   ```
   npx -y tg-digest login
   ```

   First it shows what tg-digest will share with your AI assistant and asks you to agree. Then it asks for the api_id, the api_hash, your phone number, the code Telegram sends to your app, and your two-step verification password if you set one. Type these into the terminal, never into a chat.

   If you used tg-digest before version 0.4, run `npx -y tg-digest consent` once: the notice changed, and the server shares nothing until you accept the new version.
3. **Choose what Claude may read.** In Telegram, create a folder named **Digest** and add the chats you want summarized. Or allow chats by name with `tg-digest allow "Chat name"`, or just ask Claude to allow a chat.

## Use it

Talk to Claude normally:

- "What did I miss on Telegram today?"
- "Did anyone mention me in my groups this week?"
- "Summarize the Tech News channel since yesterday as headlines."
- "Search my chats for the address of Saturday's meetup."
- "Organize my channels into folders." (needs the organizing tools)
- `/tg-digest:cleanup`, or "Which groups and channels should I leave? I care about jobs, studies and tech." Claude reviews every group and channel, writes `telegram-cleanup-report.md`, and leaves only the chats you approve (needs the organizing tools).

The `digest` skill tells Claude how to write a good digest. Use `/tg-digest:setup` to check the login or the allow list, `/tg-digest:organize` for folders, and `/tg-digest:cleanup` to leave chats you don't need.

## Daily digest

Get a digest in Telegram every morning, without opening Claude Code.

1. **Turn on sending** in a terminal:

   ```
   npx -y tg-digest delivery on
   ```

   Digests go to your **Saved Messages**. To use another chat, for example a private channel only you read, run `deliver-to "Chat name"` instead. Claude can send only to the chat you set here; it can't choose another one. Restart Claude Code afterwards.
2. **Schedule it** in the Claude desktop app (version 1.1.5368 or later): open the **Code** tab, then **Scheduled** → **New task**. Under **Advanced settings**, turn on **Only on this computer** and pick any folder. Choose **Daily** and a time, and write instructions like:

   ```
   Write a digest of my unread Telegram messages with /tg-digest:digest and send it with send_digest. Don't change anything in Telegram.
   ```
3. Click **Run now** once and choose "always allow" for the tg-digest tools the digest uses, so later runs don't stop to ask. Or allow them once for everything, as described in [Fewer permission prompts](#fewer-permission-prompts).

Scheduled tasks run on your computer, so the desktop app has to be open and the computer awake. If the computer was asleep at the scheduled time, the task runs once when it wakes up. For unattended runs, keep the organizing tools off (`write-tools off`) and always-allow only the tools the digest needs.

## Tools

| Tool | What it does | Changes Telegram? |
| --- | --- | --- |
| `list_chats` | Chats with unread counts, mentions, folders, and whether Claude may read them. Names only, no message text | No |
| `list_folders` | Your chat folders and what's in them | No |
| `get_messages` | Messages from one allowed chat, by time range or unread only | No |
| `get_unread` | Unread messages from all allowed chats, mentions first | No |
| `search_messages` | Search allowed chats | No |
| `review_chats` | For a cleanup: description, members, unread backlog, last activity, your role, scam/fake labels, how often you wrote there, recent posts (allowed chats only) | No |
| `allow_chats` / `disallow_chats` | Edit the allow list in your config file | No |
| `mark_read` | Mark chats as read on all your devices | Yes (opt-in) |
| `archive_chats` | Archive or unarchive chats | Yes (opt-in) |
| `mute_chats` | Mute for a while, forever, or unmute | Yes (opt-in) |
| `add_to_folder` / `remove_from_folder` | Edit chat folders, creating one if needed | Yes (opt-in) |
| `leave_chats` | Leave groups and channels you approved, by id or exact name, up to 25 per call (skips chats you created and personal chats) | Yes (opt-in) |
| `send_digest` | Send a digest Claude wrote to your delivery chat only: your Saved Messages, or the chat you set with `deliver-to` | Sends a message (opt-in) |

To turn on the tools that change Telegram, run `tg-digest write-tools on`. To let Claude send digests, run `tg-digest delivery on`. Then reconnect tg-digest with `/mcp`, or restart Claude Code.

### Fewer permission prompts

Claude Code asks before every tg-digest tool call until you allow that tool, and it asks everyone the same way: that's how nothing reads your Telegram without your say. Choose "Yes, and don't ask again" (or "always allow" in a scheduled task) for the tools you're happy with. To allow the reading tools once, for every session including scheduled tasks, add these rules to `permissions.allow` in `~/.claude/settings.json`. Merge them with what's already in the file, or ask Claude Code to add them for you:

```json
{
  "permissions": {
    "allow": [
      "mcp__plugin_tg-digest_tg-digest__list_chats",
      "mcp__plugin_tg-digest_tg-digest__list_folders",
      "mcp__plugin_tg-digest_tg-digest__get_unread",
      "mcp__plugin_tg-digest_tg-digest__get_messages",
      "mcp__plugin_tg-digest_tg-digest__search_messages",
      "mcp__plugin_tg-digest_tg-digest__review_chats"
    ]
  }
}
```

Add `"mcp__plugin_tg-digest_tg-digest__send_digest"` too if scheduled digests should go out without asking; it can only send to your delivery chat. Leave `allow_chats`, `leave_chats` and the other tools that change Telegram out, so they keep asking.

## Command line

The plugin runs the server for you. These commands are for setup. Run them with `npx -y tg-digest <command>`, or with `node <path-to>/dist/tg-digest.js <command>`.

| Command | |
| --- | --- |
| `login` / `logout` | Log in to Telegram (`--force` to log in again) / end the login and delete the session |
| `consent` / `consent --revoke` | Read and accept, or withdraw, the notice about sharing data with your AI assistant |
| `status` | Who is logged in and how many chats Claude may read |
| `chats [text] [--unread] [--readable]` | List chats with ids (✓ = readable) |
| `folders` | List folders (✓ = allowed) |
| `allow <chat>…` / `allow --folder <name>…` | Allow chats (id, @username, t.me link, or name) or folders |
| `disallow …` | Remove from the allow list |
| `allow-all on\|off` | Let Claude read every chat (off by default) |
| `write-tools on\|off` | Turn the organizing tools (including leaving chats) on or off (off by default) |
| `delivery on\|off` | Let Claude send digests, only to your delivery chat (off by default) |
| `deliver-to me\|<chat>` | Choose the delivery chat: `me` is your Saved Messages (the default). Asks before choosing a chat other people can read |
| `config` | Show the settings file |

Settings live in `config.json` next to the session:

```json
{
  "api_id": 1234567,
  "api_hash": "…",
  "allow": { "folders": ["Digest"], "chats": ["-1001234567890", "@somechannel"] },
  "allow_all": false,
  "write_tools": false,
  "max_output_chars": 50000,
  "delivery": { "enabled": false }
}
```

`TG_DIGEST_HOME` changes the folder. `TG_API_ID` and `TG_API_HASH` override the key from the file.

## Other AI apps: ChatGPT, Gemini, local models

tg-digest is a standard MCP server that runs on your computer, so it works in any app that can start a local (stdio) MCP server. Log in first, as described above. In apps without the skills, just ask in your own words; the server tells the assistant how to treat messages.

| App | Works? | How |
| --- | --- | --- |
| Claude Code | Yes | The plugin (see [Install](#install)) |
| Claude Desktop | Yes | `claude_desktop_config.json`, below |
| Codex CLI, ChatGPT desktop app, Codex IDE extension | Yes | The plugin, one command, or Settings → MCP servers, below |
| Gemini CLI | Yes | Extension, below. The skills work there too |
| LM Studio and other apps for local models | Yes | `mcp.json`, below |
| ChatGPT and Gemini on the web or phone | No | They only connect to MCP servers on the internet, and tg-digest deliberately runs only on your computer |

Keep tool approval on in every app for `allow_chats`, `leave_chats` and `send_digest`.

**Claude Desktop.** Settings → Developer → Edit Config, then add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "tg-digest": { "command": "npx", "args": ["-y", "tg-digest", "serve"] }
  }
}
```

**Codex and the ChatGPT desktop app (OpenAI).** The plugin brings the server and the skills:

```
codex plugin marketplace add Ikromjon1998/tg-digest
codex plugin add tg-digest@ikromjon1998
```

To add only the server, run `codex mcp add tg-digest -- npx -y tg-digest serve`, or in the ChatGPT desktop app open Settings → MCP servers → Add server and choose STDIO, with the command `npx` and the arguments `-y tg-digest serve`. Both write the same `~/.codex/config.toml`. To run the read-only tools without asking and ask before everything else, add one line to the server's entry there:

```toml
[mcp_servers.tg-digest]
command = "npx"
args = ["-y", "tg-digest", "serve"]
default_tools_approval_mode = "writes"
```

**Gemini CLI.**

```
gemini extensions install https://github.com/Ikromjon1998/tg-digest
```

This adds the server, the digest and cleanup skills, and a `GEMINI.md` with the rules. Gemini CLI starts MCP servers only in folders you trust. Update with `gemini extensions update tg-digest`.

**LM Studio (local models).** LM Studio 0.3.17 or later: Program → Edit `mcp.json`, and add the same `mcpServers` entry as for Claude Desktop. With a local model, your messages go nowhere except between Telegram and your computer. If a small model runs out of context, lower `max_output_chars` in `config.json`, for example to `20000`.

### Turn off training on your chats

| App | Setting |
| --- | --- |
| Claude Free, Pro, Max (also Claude Code) | Settings → Privacy → **Help Improve Claude**: off |
| ChatGPT Free, Plus, Pro (also Codex) | Settings → Data controls → **Improve the model for everyone**: off |
| Gemini CLI with a personal Google account | Run `/privacy` and deny permission to use your data |
| Business plans, paid API keys, local models | Usually nothing to do: they don't train on your data by default. Check your provider's terms |

## Telegram's API terms

- **Unofficial app, your own key.** Telegram requires every app to use its own `api_id`, so each user creates one (section 2.1 of the [API terms](https://core.telegram.org/api/terms)).
- **Sponsored messages.** Apps that show channel content must support Telegram's official sponsored messages (section 3.3). When tg-digest reads a channel it includes them, clearly marked, and reports that they were shown.
- **AI.** Section 1.5, and Telegram's [Terms of Service for Content Licensing](https://telegram.org/tos/content-licensing), prohibit using data from Telegram to train, fine-tune, or otherwise develop or deploy AI or machine-learning models. tg-digest trains nothing and stores no messages. It fetches them when you ask, for your own reading. The clauses are broad, so read them and decide for yourself. Turn off model training on your chats in the AI app you use: see [Turn off training on your chats](#turn-off-training-on-your-chats).
- **No spam or bulk automation.** Telegram can limit accounts that misuse the API. tg-digest only reads, plus the organizing actions you approve.

## Update

New versions are published on npm and GitHub; [CHANGELOG.md](CHANGELOG.md) says what changed. tg-digest never checks for updates itself, because it connects to nothing but Telegram.

| App | How to update |
| --- | --- |
| Claude Code | `claude plugin marketplace update ikromjon1998`, then `claude plugin update tg-digest@ikromjon1998`, and restart Claude Code |
| Codex | `codex plugin marketplace upgrade ikromjon1998`, then `codex plugin add tg-digest@ikromjon1998` again |
| Gemini CLI | `gemini extensions update tg-digest` |
| Apps that run `npx -y tg-digest serve` | Nothing to do: npx looks for a newer version each time the app starts the server |

## Troubleshooting

- **my.telegram.org shows "ERROR" when you create the app:** a common problem on Telegram's side. People report that it helps to turn off ad blockers and VPNs, use a short name of plain letters and digits, try another browser, or wait an hour after several attempts. An account has one app: if you created one before, use its api_id and api_hash.
- **"not logged in" / "no longer valid":** run `login` again. A login also ends when you remove *tg-digest (Claude)* under Telegram → Settings → Devices.
- **"isn't allowed to read":** add the chat to your Digest folder, or allow it (`allow`, or ask Claude).
- **"asked to slow down":** Telegram rate-limits requests. Wait and try again, and ask for shorter time ranges.
- **A folder doesn't seem to apply:** folders work by name, so check `tg-digest folders`. The "exclude read chats" folder option is ignored on purpose, so access doesn't change every time you read a chat.
- **Organizing tools don't appear:** run `write-tools on`, then reconnect with `/mcp`.

## Development

```
npm install
npm test          # builds dist/ and runs the tests (no Telegram account needed)
npm run check     # type-check, tests, and `claude plugin validate .`
```

- `src/`: the CLI (`cli.ts`), the MCP tools (`tools.ts`), Telegram access (`telegram.ts`, built on [teleproto](https://github.com/sanyok12345/teleproto)), and pure logic for access, formatting, time and delivery (`access.ts`, `format.ts`, `time.ts`, `deliver.ts`).
- `dist/tg-digest.js` is a single bundled file, committed so the plugin runs without `npm install`. Rebuild it before committing.
- Tests run every tool against a fake Telegram account and start the built server over stdio.
- [AGENTS.md](AGENTS.md) describes the layout, commands and rules for AI coding agents (Codex, Claude Code, Gemini CLI) and people alike.

## Contributing

Contributions are welcome: bug reports, ideas, docs and code. Local-AI support, QR login and Windows hardening are good places to start.

tg-digest is maintained in spare time, so changes come from the people who need them: if you want a feature or a fix, the fastest way to get it is a pull request. Commits in pull requests need a sign-off (`git commit -s`). See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), provided as is, without warranty: see the [disclaimer](DISCLAIMER.md). The bundled third-party packages and their licenses (MIT, ISC, Apache-2.0, Unlicense) are listed in [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt).
