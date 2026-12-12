/**
 * Pure helpers for send_digest: which chats may receive digests, Telegram formatting, and splitting.
 * No Telegram calls here, so they are easy to test.
 */
import type { ChatInfo } from "./access.js";

/** Telegram allows 4096 characters per message; parts stay well below that. */
export const PART_CHARS = 3500;
export const MAX_PARTS = 12;
export const MAX_DIGEST_CHARS = 30_000;

/** Whether a chat may receive digests, and what the user should know before choosing it. */
export function checkDeliveryChat(chat: ChatInfo): { error: string } | { warning?: string } {
  if (chat.kind === "self") return {};
  if (chat.kind === "bot") return { error: "digests can't go to bots, because the bot's owner would receive your messages." };
  if (chat.kind === "channel" && chat.role !== "creator" && chat.role !== "admin") {
    return { error: "you can only post in channels you created or manage." };
  }
  if (chat.kind === "user") {
    return { warning: `"${chat.title}" is another person. They would receive every digest, including what other people wrote in your chats.` };
  }
  if (chat.members !== undefined && chat.members <= 1) return {};
  return { warning: `Everyone who can read "${chat.title}" would see every digest, including names and messages from your other chats.` };
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Bold and inline code on an already escaped line. Code spans are left as they are inside. */
function inline(escaped: string): string {
  return escaped
    .split(/(`[^`\n]+`)/g)
    .map((seg, i) => (i % 2 === 1 ? `<code>${seg.slice(1, -1)}</code>` : seg.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<b>$1</b>")))
    .join("");
}

/**
 * Turns the assistant's Markdown-style digest into Telegram HTML. Keeps **bold**, headings, "- " bullets and
 * `code`; everything else is escaped and sent as plain text. Links become visible text, "label (url)", so a
 * manipulated digest can't hide where a link goes.
 */
export function toTelegramHtml(md: string): string {
  return md
    .split("\n")
    .map((raw) => {
      const line = raw.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) =>
        label.trim() === url ? url : `${label} (${url})`,
      );
      const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      if (heading) return `<b>${escapeHtml((heading[1] ?? "").replace(/\*\*/g, ""))}</b>`;
      return inline(escapeHtml(line.replace(/^(\s*)[-*+]\s+/, "$1• ")));
    })
    .join("\n");
}

/** Splits a digest into parts that each fit in one Telegram message, at line breaks where possible. */
export function splitDigest(md: string, maxChars = PART_CHARS, maxParts = MAX_PARTS): { parts: string[]; dropped: number } {
  const parts: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) parts.push(cur.replace(/\s+$/, ""));
    cur = "";
  };
  for (let line of md.replace(/\r\n?/g, "\n").trim().split("\n")) {
    while (line.length > maxChars) {
      flush();
      let cut = line.lastIndexOf(" ", maxChars);
      if (cut < maxChars / 2) cut = maxChars;
      parts.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    if (cur && cur.length + 1 + line.length > maxChars) flush();
    cur = cur ? `${cur}\n${line}` : line;
  }
  flush();
  return { parts: parts.slice(0, maxParts), dropped: Math.max(0, parts.length - maxParts) };
}
