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
  /** When the mute ends, in Unix seconds, while the chat is muted. MUTED_FOREVER for a mute without an end. */
  mutedUntil?: number;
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
  /**
   * A lookup of the chat's current state came without the chat itself, so who it is can't be confirmed: the title
   * here may be old, the usernames are left out, and whether a person is a contact isn't known. Such a chat is found
   * by its id only, no allow-list entry with a name counts for it, and no folder takes it as a contact or as a
   * non-contact alone.
   */
  identityUnconfirmed?: boolean;
  /** When Telegram was asked for this chat's own state, in ms. Not set on a chat that comes from the chat list. */
  stateAt?: number;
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
 *
 * `ifUnknown`: what to take a person for when Telegram didn't say whether they are a contact (contactCases()).
 */
export function folderContains(folder: FolderInfo, chat: ChatInfo, ifUnknown?: boolean): boolean {
  if (folder.excludeIds.has(chat.id)) return false;
  if (folder.includeIds.has(chat.id)) return true;
  if (folder.shared) return false;
  // Whether a person is a contact is known only when Telegram sent the person along. Without that, a folder takes
  // them when it takes people either way, and by neither rule alone, unless the caller asks about one case.
  const person = chat.kind === "user";
  const contact = !person ? undefined : chat.identityUnconfirmed ? ifUnknown : chat.isContact;
  const byType =
    (folder.contacts && folder.nonContacts && person) ||
    (folder.contacts && contact === true) ||
    (folder.nonContacts && contact === false) ||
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

/** What Telegram's apps save as the end of a mute that has none. */
export const MUTED_FOREVER = 2147483647;

/**
 * Whether the chat stays muted until someone unmutes it. A mute that ends by itself doesn't count, and neither does
 * one whose end isn't known: a folder that leaves out muted chats takes such a chat back without anyone asking.
 */
export function mutedForGood(chat: ChatInfo): boolean {
  return chat.muted && chat.mutedUntil !== undefined && chat.mutedUntil >= MUTED_FOREVER;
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

/** Exact match on id, username or title. A chat whose name couldn't be confirmed is matched by its id only. */
export function chatMatchesRef(chat: ChatInfo, ref: string): boolean {
  const ids = idsFromRef(ref);
  if (ids.length) return ids.includes(chat.id);
  if (chat.identityUnconfirmed) return false;
  const username = usernameFromRef(ref);
  if (username) return chat.usernames.includes(username);
  const plain = norm(ref);
  if (!plain) return false;
  return norm(chat.title) === plain || chat.usernames.includes(plain);
}

/**
 * Whether an allow-list entry names this chat by its id: a saved id, or a t.me/c link. An id never changes. A name
 * or @username typed into config.json means whoever holds it now, which Telegram has to confirm.
 */
export function allowEntryIsId(chat: ChatInfo, entry: string): boolean {
  const e = entry.trim();
  if (/^-?\d+$/.test(e)) return chat.id === e;
  return idsFromRef(e).includes(chat.id);
}

/**
 * Whether an allow-list entry means this chat. Entries are saved ids, so a number matches only the chat with
 * exactly that id: allowing the person 123 must not also open the group -123 or the channel -100123.
 * @usernames, t.me links and names typed into config.json match as in chatMatchesRef, on the name and usernames the
 * chat has here: a decision to share messages needs them as Telegram has them now (accessDependsOnState).
 */
export function allowEntryMatches(chat: ChatInfo, entry: string): boolean {
  if (allowEntryIsId(chat, entry)) return true;
  // A number is an id and nothing else. A name counts only while it is known to be the chat's own.
  if (/^-?\d+$/.test(entry.trim()) || chat.identityUnconfirmed) return false;
  return chatMatchesRef(chat, entry);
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

/** `ifUnknown`: one case of contactCases(), for a decision that has to hold whichever is true. A read never passes it. */
export function checkAccess(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[], ifUnknown?: boolean): AccessDecision {
  if (contentBlocked(chat)) return { allowed: false, blocked: true };
  return policyAllows(chat, policy, folders, ifUnknown);
}

/** The allow rules alone, without the channel and bot block: used to list allowed channels by name. */
export function policyAllows(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[], ifUnknown?: boolean): AccessDecision {
  if (policy.allow_all) return { allowed: true, via: "allow_all" };
  for (const ref of policy.allow.chats) {
    if (allowEntryMatches(chat, ref)) return { allowed: true, via: `chat "${ref}"` };
  }
  for (const name of policy.allow.folders) {
    const wanted = norm(name);
    for (const folder of folders) {
      if (norm(folder.title) === wanted && folderContains(folder, chat, ifUnknown)) return { allowed: true, via: `folder "${folder.title}"` };
    }
  }
  return { allowed: false };
}

/**
 * What a person may be when Telegram didn't send their record with their state: a contact, or not one. A decision
 * that must not turn out too lenient goes through both: whether a change would open a chat for reading, whether a
 * folder's rules still take a chat that was removed from it. For every other chat there is one case, with nothing
 * to assume.
 */
export function contactCases(chat: ChatInfo): Array<boolean | undefined> {
  return chat.kind === "user" && chat.identityUnconfirmed ? [true, false] : [undefined];
}

/**
 * Whether the chat's own state can decide access: no allow-list entry has its id and no allowed folder lists it, so
 * it can be allowed only by what it is right now. Either an allowed folder picks it by type (groups, contacts,
 * non-contacts): then leaving it, removing a contact, muting or archiving can take it out of the folder. Or an entry
 * has its name or @username: then a rename, or the username moving to another chat, ends that. A read needs such a
 * chat's state as Telegram has it now. Chats allowed by id, listed by an allowed folder, or allowed with allow_all
 * don't depend on it.
 */
export function accessDependsOnState(chat: ChatInfo, policy: AllowPolicy, folders: FolderInfo[]): boolean {
  if (policy.allow_all) return false;
  if (policy.allow.chats.some((ref) => allowEntryIsId(chat, ref))) return false;
  const allowed = new Set(policy.allow.folders.map(norm));
  return !folders.some((f) => allowed.has(norm(f.title)) && !f.excludeIds.has(chat.id) && f.includeIds.has(chat.id));
}

export type Resolution = { chat: ChatInfo } | { error: string; candidates: ChatInfo[] };

/** A part of the title or of a username. Not for a chat whose name couldn't be confirmed. */
const partlyMatches = (chat: ChatInfo, needle: string) =>
  !chat.identityUnconfirmed && (norm(chat.title).includes(needle) || chat.usernames.some((u) => u.includes(needle)));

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
  const partial = chats.filter((c) => partlyMatches(c, needle));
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

/**
 * Every chat resolveChat() weighs for a reference, at the step where it decides: the chat with exactly this id, else
 * the exact matches, else the partial ones (none with exactOnly). For looking those chats up before one is picked.
 */
export function matchingChats(chats: ChatInfo[], ref: string, opts: { exactOnly?: boolean } = {}): ChatInfo[] {
  const r = ref.trim();
  if (!r) return [];
  const byId = chats.filter((c) => c.id === r);
  if (byId.length === 1) return byId;
  const exact = chats.filter((c) => chatMatchesRef(c, r));
  if (exact.length || opts.exactOnly) return exact;
  const needle = norm(r.replace(/^@/, ""));
  return chats.filter((c) => partlyMatches(c, needle));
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
