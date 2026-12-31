import { isDeepStrictEqual } from "node:util";
import { type ChatInfo, type FolderInfo, checkAccess, nameKey } from "./access.js";
import { type Config, type ConfigStore, consentOutdated, hasConsent } from "./config.js";
import { UserFacingError } from "./telegram.js";

/**
 * A Telegram name must not be able to erase a warning, insert a prompt or reorder its text. It must not pass for
 * another name either, so characters that take no room on screen are shown as escapes too. The one that stays is the
 * selector right after a pictograph: it is how an emoji is written.
 */
export function terminalText(text: string): string {
  return text.replace(/(?<=\p{Extended_Pictographic})\uFE0F|([\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}])/gu, (ch, hidden?: string) =>
    hidden === undefined ? ch : `\\u{${ch.codePointAt(0)!.toString(16)}}`,
  );
}

export function deliveryTarget(cfg: Config): string {
  const chat = cfg.delivery.chat;
  return chat ? `${terminalText(JSON.stringify(chat.title))} (id ${chat.id})` : "your Saved Messages";
}

/** Owner-only snapshot. The CLI has fetched fresh dialogs and folders, never message history. */
export function permissionsView(cfg: Config, chats: ChatInfo[], folders: FolderInfo[], query = ""): string {
  const consent = hasConsent(cfg);
  const counts = { text: 0, metadata: 0, hidden: 0 };
  const needle = nameKey(query);
  const matched = needle
    ? chats.filter((chat) => chat.id === needle || nameKey(chat.title).includes(needle) || chat.usernames.some((u) => `@${u}`.includes(needle)))
    : chats;
  const rows = matched.map((chat) => {
    const access = checkAccess(chat, cfg, folders);
    const visibility = !consent ? "hidden" : access.allowed ? "text" : cfg.hide_unreadable ? "hidden" : "metadata";
    counts[visibility]++;
    const why = access.allowed ? access.via : access.blocked ? "reading blocked for channels and bots" : "outside the allow list";
    return `${visibility.padEnd(8)}  ${chat.id.padEnd(15)}  ${chat.kind.padEnd(10)}  ${terminalText(JSON.stringify(chat.title))}  (${terminalText(why)})`;
  });
  const inactive = consent ? "" : " (inactive without consent)";
  return [
    "Assistant permissions in this Telegram account (local snapshot)",
    consent
      ? "Consent: given."
      : `Consent: ${consentOutdated(cfg) ? "outdated" : "not given"}. All chats are hidden. The reasons below show your configured rules.`,
    `Privacy: ${cfg.hide_unreadable ? "on (hide unreadable chats)" : "off (show metadata for unreadable chats)"}`,
    `Allow all eligible chats: ${cfg.allow_all ? "on" : "off"}`,
    `Organizing tools: ${cfg.write_tools ? (cfg.hide_unreadable ? "on for readable chats" : "on") + inactive : "off"}`,
    `Digest delivery: ${cfg.delivery.enabled ? `on, only to ${deliveryTarget(cfg)}${inactive}` : "off"}`,
    "",
    "Text includes messages. Metadata includes names, unread counts and chat details. This report names hidden chats. Keep it private.",
    `${needle ? `${rows.length} of ${chats.length} chats matched` : `${chats.length} chats`}: ${counts.text} text, ${counts.metadata} metadata only, ${counts.hidden} hidden.`,
    "",
    ...rows,
  ].join("\n");
}

interface Terminal {
  interactive: boolean;
  ask: (prompt: string) => Promise<string>;
}

/** Cover both direct commands and CLI suggestions from an MCP client that cannot ask the person. */
export async function changePermissions(
  store: ConfigStore,
  terminal: Terminal,
  edit: (cfg: Config) => void,
  details: { chatLabels?: Map<string, string>; deliveryWarning?: string } = {},
): Promise<Config> {
  const before = store.loadStored();
  const next = structuredClone(before);
  edit(next);
  if (isDeepStrictEqual(before, next)) return before;

  const warnings: string[] = [];
  for (const id of next.allow.chats) {
    if (!before.allow.chats.includes(id)) warnings.push(`Allow reading messages in ${terminalText(details.chatLabels?.get(id) ?? id)}.`);
  }
  for (const folder of next.allow.folders) {
    if (!before.allow.folders.some((f) => nameKey(f) === nameKey(folder))) {
      warnings.push(`Allow reading current and future chats in every folder named ${terminalText(JSON.stringify(folder))}, except channels and bots.`);
    }
  }
  if (next.allow_all && !before.allow_all) warnings.push("Allow reading all present and future chats, except channels and bots.");
  if (next.write_tools && !before.write_tools) {
    warnings.push("Enable tools to mark chats read, archive, mute, edit folders and leave chats.");
  }
  if (!next.hide_unreadable && before.hide_unreadable) {
    warnings.push("Show names, unread counts and other metadata for all chats, including channels and bots.");
    if (next.write_tools) warnings.push("Organizing tools will also work on unreadable chats.");
  }
  if (next.delivery.enabled && (!before.delivery.enabled || next.delivery.chat?.id !== before.delivery.chat?.id)) {
    warnings.push(`Enable sending digests to ${deliveryTarget(next)}.`);
    if (next.delivery.chat) {
      warnings.push(terminalText(details.deliveryWarning ?? "Anyone with access to this chat could see messages from your other chats."));
    }
  }
  if (warnings.length) {
    if (!terminal.interactive) {
      throw new UserFacingError("Changing these permissions needs an interactive terminal. Run the command yourself in a terminal. Nothing changed.");
    }
    const session = store.loadSession();
    const answer = await terminal.ask(`Your AI assistant will have these permissions:\n${warnings.map((line) => `  • ${line}`).join("\n")}\nType "yes" to confirm: `);
    if (answer.trim().toLowerCase() !== "yes") throw new UserFacingError("Not confirmed. Nothing changed.");
    // Never overwrite a revocation or enable delivery to a different target while the prompt is open.
    if (!isDeepStrictEqual(store.loadStored(), before) || store.loadSession() !== session) {
      throw new UserFacingError("Settings or login changed during confirmation. Run the command again.");
    }
  }
  store.save(next);
  return next;
}
