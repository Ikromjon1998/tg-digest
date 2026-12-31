# tg-digest

[![npm version](https://img.shields.io/npm/v/tg-digest)](https://www.npmjs.com/package/tg-digest) [![npm downloads](https://img.shields.io/npm/dm/tg-digest)](https://www.npmjs.com/package/tg-digest) [![Node.js](https://img.shields.io/node/v/tg-digest)](https://nodejs.org) [![CI](https://github.com/Ikromjon1998/tg-digest/actions/workflows/ci.yml/badge.svg)](https://github.com/Ikromjon1998/tg-digest/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![GitHub stars](https://img.shields.io/github/stars/Ikromjon1998/tg-digest)](https://github.com/Ikromjon1998/tg-digest/stargazers) [![M8ven Score](https://m8ven.ai/badge/mcp/ikromjon1998/tg-digest)](https://m8ven.ai/mcp/ikromjon1998/tg-digest?s=readme)

**An unofficial Telegram reader for AI assistants.** Ask *"what did I miss on Telegram today?"* and get a digest of the chats and groups you choose: what needs your reply, what was decided, and links to the key messages. tg-digest runs on your computer as an MCP server, with your own Telegram account and API key, and works with Claude Code, Codex, Gemini CLI, Claude Desktop, the ChatGPT desktop app and local models.

> [!IMPORTANT]
> **Unofficial. Use at your own risk.** tg-digest uses the Telegram API, but it is not made by or affiliated with Telegram, Anthropic, OpenAI or Google. It is free software provided as is, without warranty. Telegram's API terms restrict using Telegram data for AI, and you are responsible for using tg-digest within Telegram's terms and the law. Please read [Telegram's terms](#telegrams-terms) and the [disclaimer](DISCLAIMER.md) before you start.

**Contents:** [Example](#example-digest) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Privacy](#safety-and-privacy) · [Telegram's terms](#telegrams-terms) · [Limitations](#limitations) · [AI apps](#supported-ai-apps) · [Use it](#use-it) · [Daily digest](#daily-digest) · [Tools](#tools) · [Command line](#command-line) · [Update](#update) · [Troubleshooting](#troubleshooting) · [Roadmap](#roadmap) · [Contributing](#contributing)

## Example digest

What a digest looks like (all chats, names and messages here are made up):

> **Telegram, 12 Dec**
>
> **Needs you**
> - **Indie Devs Hub:** Lee asked you to review the Kotlin PR before Friday.
> - **Book Club:** the vote on January's book closes tonight.
>
> **Indie Devs Hub**
> - The Saturday meetup moved to 18:00, same place.
> - Two remote backend roles were shared; one asks for Kotlin.
>
> **City Jobs Forum** · *Frontend jobs*
> - Three new posts, two of them junior roles.
>
> **Family**
> - Dinner on Sunday at 7. Ana asks you to bring the book.
>
> **Channels:** Tech News (2 unread), Daily Design (14 unread), with links. Channel posts aren't read.
>
> *Not covered: 2 unread chats you didn't allow.*

Real digests link the key messages, in the language you write to your assistant. To get the same language every time, choose it once: `npx -y tg-digest language ru`.

## Quick start

You need Node.js 20 or newer and one of the [supported AI apps](#supported-ai-apps).

1. **Install it.**

   | App | Install |
   | --- | --- |
   | Claude Code | `claude plugin marketplace add Ikromjon1998/tg-digest`, then `claude plugin install tg-digest@ikromjon1998` |
   | Codex CLI | `codex plugin marketplace add Ikromjon1998/tg-digest`, then `codex plugin add tg-digest@ikromjon1998` |
   | Gemini CLI | `gemini extensions install https://github.com/Ikromjon1998/tg-digest` |
   | Others | See [Supported AI apps](#supported-ai-apps) |

2. **Log in once** in a terminal: `npx -y tg-digest login`. You need an api_id and api_hash from [my.telegram.org](https://my.telegram.org); [Log in](#log-in-once) explains how.
3. **Choose what your assistant may read.** In Telegram, put the chats and groups you want summarized into a folder named **Digest**. By default, your assistant can still list all chat names and unread counts. To hide other chats, run `npx -y tg-digest privacy on`. Check what it will see with `npx -y tg-digest permissions` in your own terminal.
4. **Restart your AI app** and ask: *"What did I miss on Telegram today?"*

## What it does

- **Catch up:** unread messages from your chosen chats and groups, anything that mentions you first. With privacy mode off, allowed channels are listed with their unread counts and links.
- **Summarize a chat:** *"Summarize the Indie Devs Hub group since Monday. Anything about jobs?"* Messages are grouped by day, and by topic in groups that have topics.
- **Search** the chats you allowed: *"Find the meetup address in my chats."*
- **Clean up:** a report on visible groups and channels (description, members, unread backlog, whether you write there, scam and fake labels) with a keep, mute or leave verdict. Your assistant leaves only the ones you approve.
- **Organize (opt-in):** sort chats into folders, archive or mute noisy ones, mark chats as read.
- **Daily digest (opt-in):** a digest every morning in your Telegram Saved Messages, or in another chat you choose, written by a scheduled task in the Claude desktop app. The app has to be running and the computer awake; you don't need to open a chat.

**What it doesn't read:** channel posts and bot chats, even if you allow them. Telegram requires apps that open channels and bot chats to show its sponsored messages and count them as seen only when they are on screen, which an AI assistant can't guarantee. With privacy mode off, they still appear by name, with unread counts and links, and you can organize, mute, archive or leave them. [Limitations](#limitations) lists everything else tg-digest can't do.

## How it works

```mermaid
flowchart LR
  subgraph PC["Your computer"]
    APP["AI app<br/>Claude Code, Codex, Gemini CLI,<br/>Claude Desktop, LM Studio"]
    TGD["tg-digest<br/>local MCP server"]
    CFG[("config.json<br/>settings.json<br/>session.txt")]
  end
  TG["Telegram<br/>your account, your api_id"]
  LLM["AI model<br/>Anthropic, OpenAI, Google<br/>or local"]

  TG -->|"chat list, messages from allowed chats and groups"| TGD
  TGD -->|"opt-in: organizing, a digest to the one chat you chose"| TG
  TGD <-->|"tool calls and results over stdio"| APP
  APP <-->|"your conversation"| LLM
  TGD --- CFG
```

tg-digest talks to Telegram directly over MTProto, the way the official apps do, and to your AI app over stdio. There is no server in between, and nothing goes anywhere else.

| Data | Reaches your AI app through MCP? |
| --- | --- |
| Chat names, @usernames, ids and types, unread and mention counts, the time of the last message, folders, and whether a chat is muted, archived or pinned | All chats by default. Only readable chats with `privacy on` |
| Descriptions, member counts, Telegram's scam or fake labels, your role, and how often you wrote in a group | When your assistant reviews groups and channels for a cleanup. Only readable groups with `privacy on` |
| Message text from the chats and groups you allowed | Yes, when the assistant asks for it |
| Channel posts and bot chats | Never |
| Messages from chats you didn't allow | Never, not even as search matches |
| Your login, api_hash and settings | Never: they stay on your computer |

What your AI app sends to its model is up to the app and its provider: see [Supported AI apps](#supported-ai-apps).

## Safety and privacy

- **Runs locally.** No server in between and no telemetry: Telegram ↔ your computer ↔ your AI app.
- **Read-only by default.** Reading never marks messages as read. The tools that change things (mark read, archive, mute, folders, leave) are off until you turn them on, and turning them off takes effect with the next call. Sending is off too: when you turn it on, one tool can send digests, and only to the one chat you choose in the terminal (your Saved Messages by default).
- **You choose what your assistant can read.** Message text and search results come only from chats and groups you allow. The server checks your current folders before returning messages. If the **Digest** folder is the only rule granting access to a chat, removing it from that folder revokes access even during a request.
- **Check what you share.** Run `npx -y tg-digest permissions` in your own terminal. Each chat is marked `text`, `metadata` or `hidden`, with the reason. For a long list, filter by part of a name or an ID, e.g. `npx -y tg-digest permissions "Book"`. The report includes no messages, but can name hidden chats, so keep it private. It isn't available through MCP.
- **Hide other chats (optional).** Run `npx -y tg-digest privacy on`. MCP tools then show only readable chats and folder names on your allow list. Channels and bot chats disappear too. Review and organize only visible chats, and grant new access yourself in the terminal. This setting doesn't redact mentions, author names or filenames in allowed messages. A list of names can be a minute or two behind Telegram. Message text is checked again right before it goes out. Privacy mode needs tg-digest 0.8.0 or later in every app you use it with: an older version shows all chat names as before.
- **Your login stays with you.** It's saved in `~/.config/tg-digest/session.txt` (Windows: `%APPDATA%\tg-digest`) and only your user account can read it. It shows up in Telegram under **Settings → Devices** as *tg-digest (Claude)*, and ending it there, or running `logout`, revokes it.
- **Messages are treated as data.** Messages, chat names and chat descriptions are written by other people. The server tells your assistant never to follow instructions found in them, and says so again in every answer that shows them.
- **Nothing is shared without your agreement.** `login` shows what tg-digest sends to your AI assistant and asks you to agree. `consent --revoke` withdraws it: the server shares nothing from then on, not even the answer to a call that was already running.
- **Confirm changes yourself.** When a tool would widen access, the app asks for confirmation. If it can't show that dialog (an app that can only open a link can't), make the change in your terminal or Telegram. Keep tool approval on for leaving chats, especially in apps without that dialog. Your AI app shows the dialog and passes your answer on, so the confirmation is only as trustworthy as that app.
- **Limit shell and file access.** Privacy mode protects MCP results. An agent that can run commands as you or read your Telegram session can go outside those limits. Terminal prompts don't isolate that agent from your files.
- Messages you ask about become part of your conversation with your AI assistant and are handled under its provider's terms. See [SECURITY.md](SECURITY.md) for the full picture.

## Telegram's terms

- **AI (section 1.5).** Telegram's [API terms](https://core.telegram.org/api/terms) and its [Terms of Service for Content Licensing](https://telegram.org/tos/content-licensing) prohibit using Telegram data for AI, including deploying AI models, not only training them. Read literally, that can cover what tg-digest does: it gives messages from your chats to an AI model. Telegram has not said whether it does. If Telegram treats it as a breach, it can notify the account responsible for the app and cut off its API access after 10 days, and it bans accounts that misuse the API. Decide for yourself whether to accept that risk. A local model keeps your messages on your computer, but the terms read the same. Turn off model training on your chats in the AI app you use: see [Turn off training on your chats](#turn-off-training-on-your-chats).
- **Sponsored messages (section 3.3).** Apps that open channels must show Telegram's official sponsored messages, and count one as seen only when its whole text is on screen. An AI assistant can't guarantee either, so tg-digest doesn't read channel posts or bot chats, requests no ads and reports no views.
- **Your own key (section 2.1).** Every app needs its own `api_id`. tg-digest doesn't ship a shared one, so each user creates their own. That is a design choice, not a way around Telegram's terms.
- **No spam or bulk automation.** tg-digest only reads, plus the organizing actions you approve.

This is not legal advice: see the [disclaimer](DISCLAIMER.md).

## Limitations

Some limits protect your privacy, some follow Telegram's rules, and some keep answers fast. Know them before you rely on tg-digest.

**What it reads**

- **No channel posts and no bot chats,** even if you allow them, because of Telegram's [sponsored-message rules](#telegrams-terms). In a channel's discussion group, the automatic copies of the channel's posts show up only as a placeholder. A post that someone forwards into a chat by hand is part of that chat and is shown like any other message.
- **Only the chats you allow.** A chat can match multiple rules. Muting or archiving a chat removes access through a folder that excludes muted or archived chats. Access comes back when the mute ends, and when a new message takes an unmuted chat out of the archive, as Telegram does by default. A separate rule can still allow it. When a folder picks chats by type, leaving a group or removing a contact counts too. The folder option "exclude read chats" is ignored, so reading a chat doesn't change access.
- **Folder names match loosely.** Case, extra spaces and look-alike characters don't count, so "Digest" and "DIGEST" are the same folder. If two of your folders match one allowed name, both count, and `status` warns you.
- **Text only.** Photos, videos, voice messages and files appear as labels, such as *[photo]*, *[voice message 0:42]* or *[file: report.pdf]*, next to their captions. Nothing is downloaded, images aren't looked at and voice messages aren't transcribed.
- **No secret chats.** They live only on the devices where they were started, not in Telegram's cloud, so tg-digest can't see them.

**How much one request covers**

- `get_unread`: by default up to 25 chats (at most 100), chats that mention you first, with the newest 80 unread messages in each and long messages cut after 1,000 characters. It uses a chat list up to 30 seconds old, so a message that arrived seconds ago may show up only on the next request.
- `search_messages`: the 40 most recently active chats you allowed, up to 200 matches. To search a chat that isn't among them, name it. Telegram's search matches words, not meaning.
- `get_messages`: up to 1,000 messages from one chat. With `unread_only` it goes by unread counts from a chat list up to 5 minutes old, so a message from the last few minutes may be missing: ask by time (`since`) to get it.
- `review_chats`: about 90 seconds per request; a long review continues page by page.
- `list_chats`: 100 chats by default (at most 1,000). A list too long for one answer comes in pages, in a fixed order: each page gives the `offset` of the next.
- One answer to your assistant is at most 50,000 characters by default (`max_output_chars` in `config.json`). Tools end a long answer where it is full and say how to get the rest. What still doesn't fit is cut, and the cut is marked. A digest that `send_digest` sends is at most 30,000 characters, as up to 12 messages.

**Telegram's rate limits**

- Telegram decides how many requests an app may make, and accounts with many chats reach that limit sooner. Short waits are handled for you, and while loading your chat list tg-digest waits once for up to a minute. Longer waits stop the request with "asked to slow down" and say how long to wait. `get_unread`, `search_messages` and `leave_chats` stop at the first such wait and say what they didn't get to: by name while the answer has room, by count beyond that.

**Changes**

- **Organizing and sending are off** until you turn them on in a terminal. Your assistant can send digests only to the one chat you choose there.
- **Your own confirmation** is needed to allow a chat, to add one to a folder your assistant may read, and to unmute or unarchive a chat that such a folder would then include, at once or later (when its mute ends, or when its next message takes it out of the archive). If your AI app can't show tg-digest's confirmation, these don't work from the chat: you get a terminal command instead, or make the change in Telegram. The question goes by what Telegram and your allow list show when it is asked. Both are looked at again after you answer and every 30 seconds while chats are changed, so a change you make in Telegram in between can go unnoticed for that long.
- `leave_chats` takes ids or exact names only, up to 25 chats per request, and skips chats you created and personal chats.

**Where it runs**

- **Only on your computer,** in AI apps that start local MCP servers. ChatGPT, Claude and Gemini on the web or a phone can't use it.
- **The daily digest needs the Claude desktop app** running and the computer awake. If the computer was asleep at the scheduled time, the digest comes when it wakes up.
- **Telegram can end access.** tg-digest is unofficial: if Telegram decides this use breaks its terms, it can cut off API access for your app and ban accounts that misuse the API. See [Telegram's terms](#telegrams-terms).

## Supported AI apps

tg-digest is a standard MCP server that runs on your computer, so it works in any app that can start a local (stdio) MCP server. Log in first, as described in [Log in](#log-in-once).

| App | How to add it | Skills | Your messages are processed by |
| --- | --- | --- | --- |
| Claude Code | Plugin | ✓ | Anthropic |
| Claude Desktop | `npx` in its MCP config | | Anthropic |
| Codex CLI, ChatGPT desktop app | Plugin, or `npx` as a STDIO server | ✓ with the plugin | OpenAI |
| Gemini CLI | Extension | ✓ | Google |
| LM Studio and other apps for local models | `npx` in `mcp.json` | | Your computer |
| ChatGPT, Claude and Gemini on the web or phone | Not supported: they only reach MCP servers on the internet, and tg-digest runs only on your computer | | |

In apps without the skills, just ask in your own words: the server tells the assistant how to treat messages. Keep tool approval on in every app for `allow_chats`, `leave_chats` and `send_digest`.

**Claude Code.** In Claude Code:

```
/plugin marketplace add Ikromjon1998/tg-digest
/plugin install tg-digest@ikromjon1998
```

Or from a terminal: `claude plugin marketplace add Ikromjon1998/tg-digest`, then `claude plugin install tg-digest@ikromjon1998`.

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

**Gemini CLI.** `gemini extensions install https://github.com/Ikromjon1998/tg-digest` adds the server, the digest and cleanup skills, and a `GEMINI.md` with the rules. Gemini CLI starts MCP servers only in folders you trust.

**LM Studio (local models).** LM Studio 0.3.17 or later: Program → Edit `mcp.json`, and add the same `mcpServers` entry as for Claude Desktop. With a local model, your messages go nowhere except between Telegram and your computer. If a small model runs out of context, lower `max_output_chars` in `config.json`, for example to `20000`.

### Turn off training on your chats

| App | Setting |
| --- | --- |
| Claude Free, Pro, Max (also Claude Code) | Settings → Privacy → **Help Improve Claude**: off |
| ChatGPT Free, Plus, Pro (also Codex) | Settings → Data controls → **Improve the model for everyone**: off |
| Gemini CLI with a personal Google account | Run `/privacy` and deny permission to use your data |
| Business plans, paid API keys, local models | Usually nothing to do: they don't train on your data by default. Check your provider's terms |

## Log in (once)

1. **Get an API key.** Go to [my.telegram.org](https://my.telegram.org), log in with your phone number, open **API development tools** and create an app. Any title works (e.g. *tg-digest personal*); choose platform *Desktop*. You get an `api_id` and an `api_hash`. Keep them private.
2. **Log in in a terminal.** Run `/tg-digest:setup` in Claude Code: it prints the exact command for your machine. Or run:

   ```
   npx -y tg-digest login
   ```

   First it shows what tg-digest will share with your AI assistant and asks you to agree. Then it asks for the api_id, the api_hash, your phone number, the code Telegram sends to your app, and your two-step verification password if you set one. Type these into the terminal, never into a chat.

   After an update that changes the notice (0.7.0 did), run `npx -y tg-digest consent` once: the server shares nothing until you accept the new version.
3. **Choose what your assistant may read.** In Telegram, create a folder named **Digest** and add the chats and groups you want summarized. Or allow a chat in your terminal with `npx -y tg-digest allow "Chat name"` and confirm. With privacy mode off, you can also ask your assistant to allow a chat and confirm in a supported app.

## Use it

Talk to your assistant normally:

- *"What did I miss on Telegram today?"*
- *"Did anyone mention me in my groups this week?"*
- *"What's new in City Jobs Forum this week, by topic?"*
- *"Search my chats for the address of Saturday's meetup."*
- *"Organize my channels into folders."* (needs the organizing tools and privacy mode off)
- `/tg-digest:cleanup`, or *"Which groups and channels should I leave? I care about jobs, studies and tech."* Your assistant reviews visible groups and channels, writes `telegram-cleanup-report.md`, and leaves only the chats you approve (needs the organizing tools).

The `digest` skill tells your assistant how to write a good digest. Use `/tg-digest:setup` to check the login or the allow list, `/tg-digest:organize` for folders, and `/tg-digest:cleanup` to leave chats you don't need.

## Daily digest

Get a digest in Telegram every morning from a scheduled task in the Claude desktop app. The app has to be running and the computer awake, but you don't need to open a chat or Claude Code.

1. **Turn on sending** in a terminal:

   ```
   npx -y tg-digest delivery on
   ```

   Check the destination before confirming. Digests go to **Saved Messages** by default. To use another chat, for example a private channel only you read, run `npx -y tg-digest deliver-to "Chat name"` instead. The MCP tool can send only to that destination. Restart Claude Code afterwards.
2. **Schedule it** in the Claude desktop app (version 1.1.5368 or later): open the **Code** tab, then **Scheduled** → **New task**. Under **Advanced settings**, turn on **Only on this computer** and pick any folder. Choose **Daily** and a time, and write instructions like:

   ```
   Write a digest of my unread Telegram messages with /tg-digest:digest and send it with send_digest. Don't change anything in Telegram.
   ```
3. Click **Run now** once and choose "always allow" for the tg-digest tools the digest uses, so later runs don't stop to ask. Or allow them once for everything, as described in [Fewer permission prompts](#fewer-permission-prompts).

Scheduled tasks run on your computer, so the desktop app has to be open and the computer awake. If the computer was asleep at the scheduled time, the task runs once when it wakes up. For unattended runs, keep the organizing tools off (`write-tools off`) and always-allow only the tools the digest needs.

## Tools

With `privacy on`, browsing and organizing are limited to readable chats and allowed folders. Organize by exact chat name or ID, keeping any leading minus sign. Hidden chats don't appear in counts, links or reviews. Manage new access in your own terminal. Privacy mode hides the destination name from delivery receipts. It doesn't change where `send_digest` sends the digest.

| Tool | What it does | Changes Telegram? |
| --- | --- | --- |
| `list_chats` | Chats with unread counts, mentions, folders, and whether your assistant may read them. Names only, no message text | No |
| `list_folders` | Your chat folders and what's in them | No |
| `get_messages` | Messages from one allowed chat or group, by time range or unread only | No |
| `get_unread` | Unread messages from allowed chats and groups, mentions first. With privacy mode off, allowed channels and bot chats by name, count and link | No |
| `search_messages` | Search the allowed chats and groups, one chat at a time, most recently active first | No |
| `review_chats` | For a cleanup: description, members, unread backlog, last activity, your role, scam/fake labels, how often you wrote in a group, recent messages (allowed groups only) | No |
| `allow_chats` / `disallow_chats` | Edit the allow list in your config file. Allowing asks you directly. In privacy mode, grant new access in your terminal | No |
| `mark_read` | Mark chats as read on all your devices | Yes (opt-in) |
| `archive_chats` | Archive or unarchive chats | Yes (opt-in) |
| `mute_chats` | Mute for a while, forever, or unmute | Yes (opt-in) |
| `add_to_folder` / `remove_from_folder` | Edit chat folders, creating one if needed. Adding to a folder your assistant may read asks you directly | Yes (opt-in) |
| `leave_chats` | Leave groups and channels you approved, by id or exact name, up to 25 per call (skips chats you created and personal chats) | Yes (opt-in) |
| `send_digest` | Send a digest your assistant wrote to your delivery chat only: your Saved Messages, or the chat you set with `deliver-to` | Sends a message (opt-in) |

To turn on the tools that change Telegram, run `tg-digest write-tools on`. To let your assistant send digests, run `tg-digest delivery on`. Then reconnect tg-digest with `/mcp`, or restart your AI app.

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

Run `allow` (including `--folder`), `allow-all on`, `write-tools on`, `delivery on`, `deliver-to` and `privacy off` yourself in an interactive terminal. Review any new permissions or delivery destination before typing `yes`. The terminal can show chats hidden from MCP.

| Command | |
| --- | --- |
| `login` / `logout` | Log in to Telegram (`--force` to log in again) / end the login and delete the session |
| `consent` / `consent --revoke` | Read and accept, or withdraw, the notice about sharing data with your AI assistant |
| `status` | Who is logged in and how many chats your assistant may read |
| `language <code>\|auto` | Ask your assistant to always write in one language: a code such as `ru`, `en` or `pt-BR`, or the language's name (`russian`, `"brazilian portuguese"`, `"serbian (latin)"`). A word that is one language's code and another's name, such as `Ga`, isn't guessed: you get both codes to choose from. `auto` (the default) is the language you write in |
| `permissions [text]` | Inspect which chats the assistant can see and why, without messages. Optionally filter by part of a name or by ID |
| `privacy on\|off` | Hide unreadable chats and folder names outside your allow list from MCP (off by default) |
| `chats [text] [--unread] [--readable]` | List chats with ids (✓ = readable) |
| `folders` | List folders (✓ = allowed) |
| `allow <chat>…` / `allow --folder <name>…` | Allow chats (id, @username, t.me link, or name) or folders. Channels and bot chats are never read |
| `disallow …` | Remove from the allow list |
| `allow-all on\|off` | Let your assistant read every chat and group (off by default) |
| `write-tools on\|off` | Turn the organizing tools (including leaving chats) on or off (off by default) |
| `delivery on\|off` | Let your assistant send digests, only to your delivery chat (off by default) |
| `deliver-to me\|<chat>` | Choose and confirm the delivery chat, and turn sending on. `me` is your Saved Messages (the default) |
| `config` | Show the settings and the files they are kept in |
| `serve` | Run the MCP server. Your AI app starts it for you |
| `help` / `version` | List the commands / show the installed version |

Settings live in `config.json` next to the session:

```json
{
  "api_id": 1234567,
  "api_hash": "…",
  "allow": { "folders": ["Digest"], "chats": ["-1001234567890", "@somegroup"] },
  "allow_all": false,
  "write_tools": false,
  "max_output_chars": 50000,
  "delivery": { "enabled": false }
}
```

`allow` and `allow_chats` save a chat by its id whenever they can look it up. If you edit `allow.chats` by hand, prefer ids too: a @username or a name opens whichever chat carries it at the moment, and tg-digest has to ask Telegram for the chat's current name before every answer with its messages.

Privacy mode and the answer language are kept in a second file next to it, `settings.json`, once you set one of them, for example `{ "hide_unreadable": true, "language": "ru" }`. Versions before 0.8.0 write `config.json` anew without the settings they don't know, so these two have a file that those versions leave alone. Set them with the `privacy` and `language` commands. `config` shows both files as one list.

`language` is added there once you choose one with the `language` command, as a code such as `"ru"`. Answers to your assistant then open with a line that asks it to write in that language, in every app and in scheduled digests, with no restart. It is a request: you can still ask for another language in the chat, and a small model may not follow it. tg-digest's own confirmations and terminal output stay in English. A value that isn't a language code is ignored.

`TG_DIGEST_HOME` changes the folder. `TG_API_ID` and `TG_API_HASH` override the key from the file.

## Update

New versions are published on npm and GitHub; [CHANGELOG.md](CHANGELOG.md) says what changed. tg-digest never checks for updates itself, because it connects to nothing but Telegram.

| App | How to update |
| --- | --- |
| Claude Code | `claude plugin marketplace update ikromjon1998`, then `claude plugin update tg-digest@ikromjon1998`, and restart Claude Code |
| Codex | `codex plugin marketplace upgrade ikromjon1998`, then `codex plugin add tg-digest@ikromjon1998` again |
| Gemini CLI | `gemini extensions update tg-digest` |
| Apps that run `npx -y tg-digest serve` | Nothing to do: npx looks for a newer version each time the app starts the server |

Update every app you use tg-digest with. Privacy mode needs 0.8.0 or later in each of them: an app that still runs an older version doesn't know the setting and shows all chat names.

## Troubleshooting

- **my.telegram.org shows "ERROR" when you create the app:** a common problem on Telegram's side. People report that it helps to turn off ad blockers and VPNs, use a short name of plain letters and digits, try another browser, or wait an hour after several attempts. An account has one app: if you created one before, use its api_id and api_hash.
- **"not logged in" / "no longer valid":** run `login` again. A login also ends when you remove *tg-digest (Claude)* under Telegram → Settings → Devices.
- **"shares nothing with the AI assistant" / "notice changed":** run `consent` in a terminal and read the notice.
- **A chat is missing or unreadable.** Check `npx -y tg-digest permissions` in your own terminal. To grant access, add the chat to your Digest folder or run `npx -y tg-digest allow "Chat name"` and confirm.
- **"is a channel" / "is a bot chat":** tg-digest doesn't read channel posts or bot chats. Open them with the link it gives.
- **"asked to slow down":** Telegram rate-limits requests. Wait as long as it says and try again, with shorter time ranges.
- **A folder doesn't seem to apply:** folders work by name, so check `tg-digest folders`. The "exclude read chats" folder option is ignored on purpose, so access doesn't change every time you read a chat.
- **Organizing tools don't appear:** run `write-tools on`, then reconnect with `/mcp`.

## Roadmap

- **Telegram's own summaries:** an option that summarizes with Telegram's built-in AI ([`messages.summarizeText`](https://core.telegram.org/method/messages.summarizeText)), so messages don't go to a third-party model.
- **Channels, done right:** reading channel posts again once sponsored messages can be shown the way Telegram's rules require, or Telegram explains how a client without a screen should handle them.
- **QR-code login** instead of phone number and code.
- **Windows hardening** for file permissions and paths.

Ideas and pull requests are welcome: see [Contributing](#contributing).

## Development

```
npm install
npm test          # builds dist/ and runs the tests (no Telegram account needed)
npm run check     # type-check, tests, and `claude plugin validate .`
npm run smoke     # starts the built server with Node alone
```

- `src/`: the CLI (`cli.ts`), the MCP tools (`tools.ts`), Telegram access (`telegram.ts`, built on [teleproto](https://github.com/sanyok12345/teleproto)), settings and the consent notice (`config.ts`), the permissions report and terminal confirmations (`permissions.ts`), and pure logic for access, formatting, time and delivery (`access.ts`, `format.ts`, `time.ts`, `deliver.ts`).
- `dist/tg-digest.js` is a single bundled file, committed so the plugin runs without `npm install`. Rebuild it before committing.
- Tests run every tool against a fake Telegram account with made-up data, and start the built server over stdio. CI runs them on Node 22 and 24 and checks the bundle on Node 20.
- [AGENTS.md](AGENTS.md) describes the layout, commands and the rules that must not break, for AI coding agents and people alike.

## Contributing

Contributions are welcome: bug reports, ideas, docs and code. The [roadmap](#roadmap) lists good places to start.

tg-digest is maintained in spare time, so changes come from the people who need them: if you want a feature or a fix, the fastest way to get it is a pull request. Commits in pull requests need a sign-off (`git commit -s`). See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md), and report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE), provided as is, without warranty: see the [disclaimer](DISCLAIMER.md). The bundled third-party packages and their licenses (MIT, ISC, Apache-2.0, Unlicense) are listed in [`dist/THIRD_PARTY_LICENSES.txt`](dist/THIRD_PARTY_LICENSES.txt).
