---
name: organize
description: Help the user organize Telegram with tg-digest — sort chats into folders, archive or mute noisy groups and channels, clear unread piles. Use when the user asks to organize, declutter or sort their Telegram chats.
---

# Organize Telegram

1. **Look first.** Call `list_chats` (and `list_folders`). Names, types, unread counts, muted/archived state and last activity are enough. Don't read message text unless the user asks; organizing doesn't need it.
2. **Propose a plan** as a short list or table: folders to create (Telegram folder names are at most 12 characters) and which chats go in each, chats to archive (for example ones silent for months, or channels with large unread piles the user never opens), and chats to mute.
3. **Ask the user to confirm or change the plan.** Apply nothing before they agree.
4. **Apply** with `add_to_folder`, `archive_chats`, `mute_chats` and, only if asked, `mark_read`. Adding chats to a folder Claude may read (such as **Digest**) lets Claude read them, so tg-digest asks the user directly first; if the app can't show that question, it returns a terminal command for the user instead. Unmuting or unarchiving a chat that such a folder would then include asks the same way; if the app can't ask, the user can do it in Telegram. These tools exist only when organizing tools are on. If they're missing, tell the user to run `node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" write-tools on` and then reconnect tg-digest with `/mcp`, or give them the plan to apply by hand in Telegram.
5. **Report what changed.** Everything can be undone: `archive_chats` with `archived: false`, `mute_chats` with `"off"`, and `remove_from_folder`.

To leave groups and channels the user doesn't need, use the `cleanup` skill instead.

Telegram limits how many folders a user can have and how many chats a folder can hold (more with Premium). An error from Telegram while editing folders usually means one of these limits was reached.
