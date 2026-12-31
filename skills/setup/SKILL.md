---
name: setup
description: Set up or check tg-digest, the unofficial Telegram reader for AI assistants — log in to Telegram, review permissions, hide unreadable chats, choose what the assistant may read, turn organizing tools on or off, log out. Use when the user wants to connect Telegram, when tg-digest reports it is not logged in, or when they ask what the assistant can read.
---

# Set up tg-digest

The command-line tool is:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" <command>
```

Outside Claude Code (for example in Gemini CLI or Codex) that path isn't set: use `npx -y tg-digest <command>`, or the exact command that tg-digest's own messages show.

## 1. Check the current state

Have the user run `status` in their terminal to check the login and settings. For a chat-by-chat view of what is shared and why, give them `node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" permissions` (outside Claude Code, `npx -y tg-digest permissions`). They can append part of a chat name or an ID to filter a long list. It prints no message text but can name hidden chats. Never run these owner commands yourself or ask the user to paste the report.

The user must confirm `allow`, `allow --folder`, `allow-all on`, `write-tools on`, `delivery on`, `deliver-to` and `privacy off` in an interactive terminal. Never answer prompts for them or use the shell or settings file to bypass MCP restrictions.

## 2. Log in (the user does this in their own terminal)

Login is interactive, so the user runs it, not you. Never ask for the login code or a password in the chat.

1. Get an API key once: https://my.telegram.org → log in with the phone number → "API development tools" → create an app (any title, e.g. "tg-digest personal"; platform "Desktop"). This gives an `api_id` and `api_hash`, which stay on their computer.
2. In a terminal run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" login
   ```

   Outside Claude Code: `npx -y tg-digest login`. It first shows what tg-digest shares with the AI assistant and asks them to agree, then asks for the api_id, api_hash, phone number, the code Telegram sends, and the two-step verification password if they set one.
3. The login shows up in Telegram → Settings → Devices as "tg-digest (Claude)". Ending it there, or running `logout`, revokes access.

If tg-digest says it shares nothing until the account owner agrees, or that its notice changed, the user runs `consent` in a terminal: it shows what is shared with the AI assistant and what the user is responsible for, and asks them to type "yes". Never answer it for them. `consent --revoke` withdraws it. The full terms are in DISCLAIMER.md in the plugin folder.

## 3. Choose what the assistant may read

By default all chat names and unread counts are visible, with message text only for allowed chats. Channel posts and bot chats are never read, even if allowed. Telegram requires apps that open them to show its sponsored messages.

To hide unreadable chats (including channels and bot chats) and folders outside the allow list, have the user run `node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" privacy on` (outside Claude Code, `npx -y tg-digest privacy on`). It works in apps that run tg-digest 0.8.0 or later: an app with an older version shows chat names as before, so have the user update tg-digest in every app they use it with. In this mode the user grants new access in the terminal. Review and organize only visible chats. Allowed messages can still mention other people.

- Easiest: in Telegram, create a chat folder named **Digest** and put the chats in it. That folder is allowed by default.
- The user can allow chats and folders by name with `allow "Chat name"` or `allow --folder "Work"` and undo with `disallow`. With privacy mode off, call `allow_chats` only if the user asks. tg-digest asks them directly. In apps that can't show that question, pass along the terminal command.
- `allow-all on` lets the assistant read every eligible chat and group. Suggest it only if the user asks for it.

## 4. Organizing tools (off by default)

Marking as read, archiving, muting, editing folders and leaving chats need `write-tools on`. After turning it on, the tg-digest server has to restart: run `/mcp` and reconnect tg-digest, or restart Claude Code. `write-tools off` needs no restart: it takes effect with the next call.

## 5. Daily digest in Telegram (off by default)

`delivery on` lets the assistant use `send_digest` for the one destination the user chose (Saved Messages by default). `deliver-to "Chat name"` picks another chat, and `deliver-to me` goes back to Saved Messages. Privacy mode hides the destination name in receipts without changing delivery. Restart the AI app afterwards. To get a digest every day, the user creates a local scheduled task in the Claude desktop app (Code tab → Scheduled → New task, **Only on this computer**) with instructions like "Write a digest of my unread Telegram messages with /tg-digest:digest and send it with send_digest." The README's "Daily digest" section has the steps.

## 6. Fewer permission prompts

Claude Code asks before each tg-digest tool call until the user allows that tool. If the prompts bother them, offer to add allow rules for the reading tools to `permissions.allow` in `~/.claude/settings.json`, merged with what is already there: `mcp__plugin_tg-digest_tg-digest__` followed by `list_chats`, `list_folders`, `get_unread`, `get_messages`, `search_messages` and `review_chats`, plus `send_digest` if scheduled digests should go out without asking. Only edit the file after they agree, and never add `allow_chats`, `leave_chats` or the other tools that change Telegram. The README section "Fewer permission prompts" has the full snippet.

## 7. Where things are stored

Settings and the login live in `~/.config/tg-digest` (Windows: `%APPDATA%\tg-digest`; `TG_DIGEST_HOME` overrides). `logout` ends the Telegram login and deletes the saved session.

## 8. One language for every answer (optional)

By default you write in the language the user writes to you. If they want the same language every time, for example in a scheduled digest, they run `language ru` with a code such as `ru`, `en` or `pt-BR`, or the language's name. The tools' answers then open with a line that names the language, with no restart. `language auto` goes back to the default.
