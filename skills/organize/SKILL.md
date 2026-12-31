---
name: organize
description: Help the user organize Telegram with tg-digest — sort chats into folders, archive or mute noisy groups and channels, clear unread piles. Use when the user asks to organize, declutter or sort their Telegram chats.
---

# Organize Telegram

With `privacy on`, organize only readable chats and allowed folders returned by MCP. Use exact chat names or IDs, keeping any leading minus sign. Never look for hidden chats or folders through the shell. The user manages new access in their own terminal. An answer names the chats it changed. A chat it can't name any more, because it stopped being readable during the call or couldn't be checked, is counted without its name ("1 chat not named here"). The line a count stands in says what happened to those chats: changed, failed, not done yet, or left as it is. A long list can also end with a count ("and 12 more") when the names don't fit the answer: the same line says what happened to those chats too. Pass these lines on as they are. Don't guess which chat a count stands for or what happened to a chat the answer doesn't name: the user can check that in Telegram.

1. **Look first.** Call `list_chats` (and `list_folders`). A long list comes in pages: when the line that counts the matches says "Next page: offset N", call again with that `offset`, until it says "That was the last page". A list that fits in one answer has no such note. Names, types, unread counts, muted/archived state and last activity are enough. Don't read message text unless the user asks; organizing doesn't need it.
2. **Propose a plan** as a short list or table: folders to create (Telegram folder names are at most 12 characters) and which chats go in each, chats to archive (for example ones silent for months, or channels with large unread piles the user never opens), and chats to mute.
3. **Ask the user to confirm or change the plan.** Apply nothing before they agree.
4. **Apply** with `add_to_folder`, `archive_chats`, `mute_chats` and, only if asked, `mark_read`. Adding a chat to an allowed folder, unmuting it or unarchiving it can make its messages readable. tg-digest asks the user directly before widening access. If the app can't show that question, pass along the instructions for the terminal or Telegram. Never run the fallback command or confirm for the user. If `mark_read` says that mentions were not cleared in a chat, tell the user, and call it again for that chat when the answer says to.
5. **Report what changed.** For chats that are still visible, offer to undo archiving, muting or folder additions with `archive_chats` (`archived: false`), `mute_chats` (`"off"`) or `remove_from_folder`. If a chat leaves the visible set, the user can make changes in Telegram.

If the organizing tools are off, give the user the plan to apply by hand in Telegram, or have them run `node "${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js" write-tools on` (outside Claude Code, `npx -y tg-digest write-tools on`) in their terminal, confirm and reconnect tg-digest with `/mcp`.

To leave groups and channels the user doesn't need, use the `cleanup` skill instead.

Telegram limits how many folders a user can have and how many chats a folder can hold (more with Premium). An error from Telegram while editing folders usually means one of these limits was reached.
