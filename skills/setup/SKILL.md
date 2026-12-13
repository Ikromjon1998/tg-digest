---
name: setup
description: Set up or check tg-digest, the unofficial Telegram reader for AI assistants — log in to Telegram, choose which chats Claude may read, turn organizing tools on or off, log out. Use when the user wants to connect Telegram, when tg-digest reports it is not logged in, or when they ask what Claude can read.
---

# Set up tg-digest

The command-line tool is:

```
node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" <command>
```

Outside Claude Code (for example in Gemini CLI or Codex) that path isn't set: use `npx -y tg-digest <command>`, or the exact command that tg-digest's own messages show.

## 1. Check the current state

Run `status` with the Bash tool. It only reads: it shows whether an API key is saved, who is logged in, how many chats Claude may read, and the allow list.

## 2. Log in (the user does this in their own terminal)

Login is interactive, so the user runs it, not you. Never ask for the login code or a password in the chat.

1. Get an API key once: https://my.telegram.org → log in with the phone number → "API development tools" → create an app (any title, e.g. "tg-digest personal"; platform "Desktop"). This gives an `api_id` and `api_hash`, which stay on their computer.
2. In a terminal run:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" login
   ```

   It first shows what tg-digest shares with the AI assistant and asks them to agree, then asks for the api_id, api_hash, phone number, the code Telegram sends, and the two-step verification password if they set one.
3. The login shows up in Telegram → Settings → Devices as "tg-digest (Claude)". Ending it there, or running `logout`, revokes access.

If tg-digest says it shares nothing until the account owner agrees, or that its notice changed, the user runs `consent` in a terminal: it shows what is shared with the AI assistant and what the user is responsible for, and asks them to type "yes". Never answer it for them. `consent --revoke` withdraws it. The full terms are in DISCLAIMER.md in the plugin folder.

## 3. Choose what Claude may read

Names and unread counts of all chats are visible; message text only for allowed chats. Channel posts and bot chats are never read, even if allowed: Telegram requires apps that open them to show its sponsored messages. They still show up by name with unread counts and links, and can be organized.

- Easiest: in Telegram, create a chat folder named **Digest** and put the chats in it. That folder is allowed by default.
- Or allow chats and folders by name: `allow "Chat name"`, `allow --folder "Work"`, and undo with `disallow`. The user can also ask you, and you call `allow_chats`: tg-digest then asks the user directly. In apps that can't show that question, it returns the terminal command instead.
- `allow-all on` lets Claude read every chat. Suggest it only if the user asks for it.

## 4. Organizing tools (off by default)

Marking as read, archiving, muting and editing folders need `write-tools on`. After changing it, the tg-digest server has to restart: run `/mcp` and reconnect tg-digest, or restart Claude Code.

## 5. Daily digest in Telegram (off by default)

`delivery on` lets Claude send digests with `send_digest`, only to the user's Saved Messages. `deliver-to "Chat name"` picks another chat (it asks before choosing a chat other people can read), and `deliver-to me` goes back to Saved Messages. Restart Claude Code afterwards. To get a digest every day, the user creates a local scheduled task in the Claude desktop app (Code tab → Scheduled → New task, **Only on this computer**) with instructions like "Write a digest of my unread Telegram messages with /tg-digest:digest and send it with send_digest." The README's "Daily digest" section has the steps.

## 6. Fewer permission prompts

Claude Code asks before each tg-digest tool call until the user allows that tool. If the prompts bother them, offer to add allow rules for the reading tools to `permissions.allow` in `~/.claude/settings.json`, merged with what is already there: `mcp__plugin_tg-digest_tg-digest__` followed by `list_chats`, `list_folders`, `get_unread`, `get_messages`, `search_messages` and `review_chats`, plus `send_digest` if scheduled digests should go out without asking. Only edit the file after they agree, and never add `allow_chats`, `leave_chats` or the other tools that change Telegram. The README section "Fewer permission prompts" has the full snippet.

## 7. Where things are stored

Settings and the login live in `~/.config/tg-digest` (Windows: `%APPDATA%\tg-digest`; `TG_DIGEST_HOME` overrides). `logout` ends the Telegram login and deletes the saved session.
