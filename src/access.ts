/**
 * Pure logic for chats, folders and the allowlist. No Telegram calls here, so it is easy to test.
 */

export type ChatKind = "self" | "user" | "bot" | "group" | "supergroup" | "channel";

export interface ChatInfo {
  /** Marked id as Telegram clients use it: users positive, basic groups negative, channels/supergroups -100… */
  id: string;
  title: string;
  /** Lower-case, without @. */
  usernames: string[];
  kind: ChatKind;
  isContact: boolean;
  archived: boolean;
  muted: boolean;
  pinned: boolean;
  forum: boolean;
  unreadCount: number;
  unreadMentions: number;
  /** Chat manually marked as unread. */
  unreadMark: boolean;
  readInboxMaxId: number;
  lastMessageDate?: number;
  /** Groups and channels: the user's role. */
  role?: "creator" | "admin" | "member";
  /** Telegram's own labels: scam, fake, verified, restricted. */
  flags?: string[];
  /** Member count when Telegram sends it with the chat list. */
  members?: number;
}

export interface FolderInfo {
  id: number;
  title: string;
  /** Shared folder ("chat list") joined through an invite link. */
  shared: boolean;
  includeIds: Set<string>;
  excludeIds: Set<string>;
  contacts: boolean;
  nonContacts: boolean;
  groups: boolean;
  broadcasts: boolean;
  bots: boolean;
  excludeMuted: boolean;
  excludeArchived: boolean;
}

export interface AllowPolicy {
  allow: { folders: string[]; chats: string[] };
  allow_all: boolean;
}

const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/** How chat and folder names are compared everywhere: Unicode-normalized, spaces collapsed, case ignored. */
export const nameKey = norm;

/**
 * Whether a chat belongs to a folder. Follows Telegram's rules, except that the
 * "exclude read chats" option is ignored: access should not flip every time you read a chat.
 */
export function folderContains(folder: FolderInfo, chat: ChatInfo): boolean {
  if (folder.excludeIds.has(chat.id)) return false;
  if (folder.includeIds.has(chat.id)) return true;
  if (folder.shared) return false;
  const byType =
    (folder.contacts && chat.kind === "user" && chat.isContact) ||
    (folder.nonContacts && chat.kind === "user" && !chat.isContact) ||
    (folder.groups && (chat.kind === "group" || chat.kind === "supergroup")) ||
    (folder.broadcasts && chat.kind === "channel") ||
    (folder.bots && chat.kind === "bot");
  if (!byType) return false;
  if (folder.excludeArchived && chat.archived) return false;
  if (folder.excludeMuted && chat.muted) return false;
  // Telegram's "exclude read chats" option is ignored on purpose: access shouldn't change every time the user reads
  // a chat (or asks mark_read to). Muting and archiving are deliberate choices about a chat, so they count.
  return true;
}

export function foldersOf(chat: ChatInfo, folders: FolderInfo[]): string[] {
  return folders.filter((f) => folderContains(f, chat)).map((f) => f.title);
}

/** Pulls a username out of "@name", "name" or a t.me / telegram.me link. */
export function usernameFromRef(ref: string): string | undefined {
  const r = ref.trim();
  const link = r.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/(?!c\/|\+|joinchat\/)([A-Za-z0-9_]{4,32})(?:[/?#].*)?$/i);
  if (link) return link[1]!.toLowerCase();
  const at = r.match(/^@([A-Za-z0-9_]{4,32})$/);
  if (at) return at[1]!.toLowerCase();
  return undefined;
}

/** Turns "-1001234", "1234" (from a t.me/c/1234/… link) or a t.me/c link into the ids it may mean. */
export function idsFromRef(ref: string): string[] {
  const r = ref.trim();
  const cLink = r.match(/^(?:https?:\/\/)?(?:t|telegram)\.me\/c\/(\d+)(?:[/?#].*)?$/i);
  if (cLink) return [`-100${cLink[1]}`];
  if (/^-?\d+$/.test(r)) {
    const ids = [r];
    if (/^\d+$/.test(r)) ids.push(`-100${r}`, `-${r}`);
    return ids;
  }
  return [];
}

/** Exact match on id, username or title. */
export function chatMatchesRef(chat: ChatInfo, ref: string): boolean {
  const ids = idsFromRef(ref);
  if (ids.length) return ids.includes(chat.id);
  const username = usernameFromRef(ref);
  if (username) return chat.usernames.includes(username);
  const plain = norm(ref);
  if (!plain) return false;
  return norm(chat.title) === plain || chat.usernames.includes(plain);
}

/**
 * Whether an allow-list entry means this chat. Entries are saved ids, so a number matches only the chat with
 * exactly that id: allowing the person 123 must not also open the group -123 or the channel -100123.
 * @usernames, t.me links and names typed into config.json match as in chatMatchesRef.
 */
export function allowEntryMatches(chat: ChatInfo, entry: string): boolean {
  const e = entry.trim();
  if (/^-?\d+$/.test(e)) return chat.id === e;
  return chatMatchesRef(chat, e);
}

/**
 * Channel posts and bot chats are never read. Telegram requires apps that open channels (and bot chats) to show
 * its sponsored messages and count their views on screen, which a server feeding an AI assistant can't do.
 * This comes before every allow rule: allow_all, allowed folders and saved entries can't open them.
 */
export function contentBlocked(chat: ChatInfo): boolean {
  return chat.kind === "channel" || chat.kind === "bot";
}

export const BLOCKED_REASON =
  "tg-digest doesn't read channel posts or bot chats: Telegram requires apps that open them to show its sponsored messages, which an AI assistant can't do reliably.";

export type AccessDecision = { allowed: true; via: string } | { allowed: false; blocked?: boolean };

export function checkAccess(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[]): AccessDecision {
  if (contentBlocked(chat)) return { allowed: false, blocked: true };
  return policyAllows(chat, policy, folders);
}

/** The allow rules alone, without the channel and bot block: used to list allowed channels by name. */
export function policyAllows(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[]): AccessDecision {
  if (policy.allow_all) return { allowed: true, via: "allow_all" };
  for (const ref of policy.allow.chats) {
    if (allowEntryMatches(chat, ref)) return { allowed: true, via: `chat "${ref}"` };
  }
  for (const name of policy.allow.folders) {
    const wanted = norm(name);
    for (const folder of folders) {
      if (norm(folder.title) === wanted && folderContains(folder, chat)) return { allowed: true, via: `folder "${folder.title}"` };
    }
  }
  return { allowed: false };
}

/**
 * Whether the chat's own state can decide access: no allow-list entry names it and no allowed folder lists it, so it
 * can be allowed only because an allowed folder picks it by type (groups, contacts, non-contacts). Then leaving it,
 * removing a contact, muting or archiving can take it out of the folder, and a read needs its state as Telegram has
 * it now. Chats allowed by name, listed by an allowed folder, or allowed with allow_all don't depend on it.
 */
export function accessDependsOnState(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[]): boolean {
  if (policy.allow_all) return false;
  if (policy.allow.chats.some((ref) => allowEntryMatches(chat, ref))) return false;
  const allowed = new Set(policy.allow.folders.map(norm));
  return !folders.some((f) => allowed.has(norm(f.title)) && !f.excludeIds.has(chat.id) && f.includeIds.has(chat.id));
}

export type Resolution = { chat: ChatInfo } | { error: string; candidates: ChatInfo[] };

/**
 * Finds the chat the user meant: a chat with exactly this id, then exact id/username/title, then a unique
 * partial title match. With exactOnly (for leaving chats) partial matches are only offered as candidates.
 */
export function resolveChat(chats: ChatInfo[], ref: string, opts: { exactOnly?: boolean } = {}): Resolution {
  const r = ref.trim();
  if (!r) return { error: "No chat given.", candidates: [] };
  const byId = chats.filter((c) => c.id === r);
  if (byId.length === 1) return { chat: byId[0]! };
  const exact = chats.filter((c) => chatMatchesRef(c, r));
  if (exact.length === 1) return { chat: exact[0]! };
  if (exact.length > 1) {
    return { error: `"${r}" matches ${exact.length} chats. Use the id instead.`, candidates: exact.slice(0, 10) };
  }
  const needle = norm(r.replace(/^@/, ""));
  const partial = chats.filter((c) => norm(c.title).includes(needle) || c.usernames.some((u) => u.includes(needle)));
  if (opts.exactOnly) {
    return partial.length
      ? { error: `No chat is named exactly "${r}". Use the id of the chat you mean.`, candidates: partial.slice(0, 10) }
      : { error: `No chat matches "${r}". Use an id from review_chats or list_chats.`, candidates: [] };
  }
  if (partial.length === 1) return { chat: partial[0]! };
  if (partial.length > 1) {
    return { error: `"${r}" matches ${partial.length} chats. Use the exact title or the id.`, candidates: partial.slice(0, 10) };
  }
  return { error: `No chat matches "${r}". Call list_chats to see names and ids.`, candidates: [] };
}

/** A t.me link that opens the chat (public) or its first unread message (private channels and supergroups). */
export function chatLink(chat: ChatInfo): string | undefined {
  if (chat.usernames[0]) return `https://t.me/${chat.usernames[0]}`;
  if ((chat.kind === "channel" || chat.kind === "supergroup") && chat.id.startsWith("-100")) {
    return `https://t.me/c/${chat.id.slice(4)}/${chat.readInboxMaxId + 1}`;
  }
  return undefined;
}

export function describeChat(c: ChatInfo): string {
  const handle = c.usernames[0] ? ` @${c.usernames[0]}` : "";
  return `${c.title}${handle} [${c.kind}, id ${c.id}]`;
}
