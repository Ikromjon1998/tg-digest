/**
 * Everything that talks to Telegram. Read access goes through `readable()`, which enforces the allow list.
 */
import bigInt from "big-integer";
import { Api, Logger, TelegramClient, utils } from "teleproto";
import { StringSession } from "teleproto/sessions";
import {
  BLOCKED_REASON,
  type ChatInfo,
  type ChatKind,
  type FolderInfo,
  MUTED_FOREVER,
  chatLink,
  checkAccess,
  contactCases,
  contentBlocked,
  describeChat,
  accessDependsOnState,
  folderContains,
  foldersOf,
  idsFromRef,
  matchingChats,
  nameKey,
  resolveChat,
} from "./access.js";
import type { Config, ConfigStore } from "./config.js";
import { DEFAULT_FOLDER, consentOutdated, hasConsent } from "./config.js";
import { NAME_NOTE, type SimpleMsg, displayName, isChannelAutoForward, normalizeMessage } from "./format.js";
import { VERSION } from "./version.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** Problems the user has to fix (not logged in, chat not allowed, …). Shown to Claude as-is. */
export class UserFacingError extends Error {}

/**
 * Telegram as a whole can't be asked right now: it can't be reached, asks to wait, answers too slowly, or ended the
 * login. That is the same whichever chat was asked for, which counts where an error must not tell that a chat exists.
 */
export class TelegramUnavailable extends UserFacingError {}

// Use the same response for missing, ambiguous and hidden chats. Even listing candidates can reveal the directory.
export const PRIVATE_CHAT = "No unique readable chat found. Use an exact name or id from list_chats.";

/** How the user runs the CLI on this computer, e.g. `node "/path/to/tg-digest.js" login`. */
export function cliCommand(args: string): string {
  if (process.env.TG_DIGEST_CLI) return `${process.env.TG_DIGEST_CLI} ${args}`;
  const script = process.argv[1];
  const viaNpx = script && /[\\/]_npx[\\/]/.test(script);
  if (script && !viaNpx && /tg-digest(\.c?js)?$/.test(script)) return `node "${script}" ${args}`;
  return `npx -y tg-digest ${args}`;
}

export const loginCommand = () => cliCommand("login");

export function createTelegramClient(session: string, apiId: number, apiHash: string): TelegramClient {
  const logger = new Logger();
  logger.setLevel("none" as Parameters<Logger["setLevel"]>[0]);
  return new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 5,
    baseLogger: logger,
    // Short waits are slept through; longer ones come back as "slow down", so tools stop and report instead of hanging.
    floodSleepThreshold: 10,
    catchUp: false,
    // Shown in Telegram → Settings → Devices, so you can recognise (and end) this login.
    deviceModel: "tg-digest (Claude)",
    appVersion: VERSION,
    systemVersion: `${process.platform}`,
  });
}

export type ClientFactory = (session: string, apiId: number, apiHash: string) => TelegramClient;

/** A chat that wasn't readable any more when its messages were about to go out: nothing from it is returned. */
export const withdrawnMessage = (chat: ChatInfo) =>
  `You may not read "${chat.title}" right now: the allow list or folders changed, or the chat was muted, archived, renamed or left, so nothing from it is shown. ${NAME_NOTE}`;

export function friendlyError(err: unknown): string {
  const e = err as Any;
  const raw = String(e?.errorMessage ?? e?.message ?? err);
  if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|AUTH_KEY_DUPLICATED/.test(raw)) {
    return `Your Telegram login for tg-digest is no longer valid (it was ended in Telegram → Devices, or expired). Log in again in a terminal: ${loginCommand()}`;
  }
  if (e?.className === "FloodWaitError" || /FLOOD_WAIT|FLOOD_PREMIUM_WAIT/.test(raw)) {
    const s = e?.seconds ? ` for ${e.seconds} seconds` : "";
    return `Telegram asked tg-digest to slow down${s}. Try again later.`;
  }
  if (/CHANNEL_PRIVATE|CHAT_FORBIDDEN|CHANNEL_INVALID|PEER_ID_INVALID/.test(raw)) {
    return "You no longer have access to this chat in Telegram (left, removed or private).";
  }
  return raw;
}

/** Telegram rate limit, as raised by teleproto or as already turned into a user-facing message. */
export const isFlood = (err: unknown) =>
  /FLOOD_WAIT|FLOOD_PREMIUM_WAIT|FloodWait|asked tg-digest to slow down/.test(
    String((err as Any)?.className ?? "") + String((err as Any)?.errorMessage ?? "") + String((err as Any)?.message ?? err),
  );

/** The seconds Telegram asked to wait, when that is at most a minute: such a wait is waited out once. */
function shortWait(err: unknown): number | undefined {
  const seconds = Number(String(err instanceof Error ? err.message : err).match(/slow down for (\d+) seconds/)?.[1]);
  return isFlood(err) && seconds && seconds <= 60 ? seconds : undefined;
}

const isAuthError = (err: unknown) =>
  /AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED|AUTH_KEY_DUPLICATED/.test(
    String((err as Any)?.errorMessage ?? (err as Any)?.message ?? err),
  );

function usernamesOf(entity: Any): string[] {
  const out = new Set<string>();
  if (typeof entity?.username === "string" && entity.username) out.add(entity.username.toLowerCase());
  if (Array.isArray(entity?.usernames)) {
    for (const u of entity.usernames) if (u?.username && u.active !== false) out.add(String(u.username).toLowerCase());
  }
  return [...out];
}

/** The id Telegram's apps use for a chat, from the chat itself as Telegram sends it along with a result. */
function entityId(entity: Any): string | undefined {
  if (entity?.id === undefined || entity?.id === null) return undefined;
  switch (entity.className) {
    case "User":
      return String(entity.id);
    case "Chat":
    case "ChatForbidden":
      return `-${entity.id}`;
    case "Channel":
    case "ChannelForbidden":
      return `-100${entity.id}`;
    default:
      return undefined;
  }
}

/** Builds a ChatInfo from a teleproto Dialog (or a plain object shaped like one, in tests). */
export function chatInfoFromDialog(d: Any, selfId: string | undefined, nowSec = Math.floor(Date.now() / 1000)): ChatInfo | undefined {
  const e = d?.entity;
  if (!e || d.id === undefined || d.id === null) return undefined;
  const id = String(d.id);
  let kind: ChatKind;
  switch (e.className) {
    case "User":
      kind = e.self || id === selfId ? "self" : e.bot ? "bot" : "user";
      break;
    case "Chat":
    case "ChatForbidden":
      kind = "group";
      break;
    case "Channel":
    case "ChannelForbidden":
      kind = e.megagroup || e.gigagroup ? "supergroup" : "channel";
      break;
    default:
      return undefined;
  }
  const muteUntil = Number(d.dialog?.notifySettings?.muteUntil ?? 0);
  return {
    id,
    title: kind === "self" ? "Saved Messages" : d.title || d.name || displayName(e) || id,
    usernames: usernamesOf(e),
    kind,
    isContact: Boolean(e.contact),
    archived: Boolean(d.archived ?? d.folderId === 1),
    muted: muteUntil > nowSec,
    mutedUntil: muteUntil > nowSec ? muteUntil : undefined,
    pinned: Boolean(d.pinned),
    forum: Boolean(e.forum),
    unreadCount: Number(d.unreadCount ?? d.dialog?.unreadCount ?? 0),
    unreadMentions: Number(d.unreadMentionsCount ?? d.dialog?.unreadMentionsCount ?? 0),
    unreadMark: Boolean(d.dialog?.unreadMark),
    readInboxMaxId: Number(d.dialog?.readInboxMaxId ?? 0),
    lastMessageDate: typeof d.date === "number" ? d.date : d.message?.date,
    role: kind === "group" || kind === "supergroup" || kind === "channel" ? (e.creator ? "creator" : e.adminRights ? "admin" : "member") : undefined,
    flags: ["scam", "fake", "verified", "restricted"].filter((f) => Boolean(e[f])),
    members: typeof e.participantsCount === "number" ? e.participantsCount : undefined,
  };
}

/** Builds a FolderInfo from a DialogFilter / DialogFilterChatlist. Returns undefined for the "All chats" entry. */
export function folderInfoFromFilter(f: Any, peerIdOf: (p: Any) => string | undefined): FolderInfo | undefined {
  if (!f || (f.className !== "DialogFilter" && f.className !== "DialogFilterChatlist")) return undefined;
  const ids = (list: Any) => new Set((Array.isArray(list) ? list : []).map(peerIdOf).filter((x): x is string => Boolean(x)));
  const include = ids([...(f.pinnedPeers ?? []), ...(f.includePeers ?? [])]);
  const title = typeof f.title === "string" ? f.title : String(f.title?.text ?? `Folder ${f.id}`);
  return {
    id: Number(f.id),
    title,
    shared: f.className === "DialogFilterChatlist",
    includeIds: include,
    excludeIds: ids(f.excludePeers),
    contacts: Boolean(f.contacts),
    nonContacts: Boolean(f.nonContacts),
    groups: Boolean(f.groups),
    broadcasts: Boolean(f.broadcasts),
    bots: Boolean(f.bots),
    excludeMuted: Boolean(f.excludeMuted),
    excludeArchived: Boolean(f.excludeArchived),
  };
}

interface ChatRef {
  input: Api.TypeInputPeer;
  entity: Any;
}

export interface HistoryOptions {
  since?: number;
  until?: number;
  unreadOnly?: boolean;
  limit: number;
  includeService?: boolean;
}

export interface HistoryResult {
  msgs: SimpleMsg[];
  /** More messages exist beyond `limit`. */
  more: boolean;
  topicTitles?: Map<number, string>;
}

export interface ReviewInfo {
  about?: string;
  members?: number;
  /** How many messages the user wrote in this chat, and when the last one was. Groups only. */
  myMessages?: number;
  myLastMessage?: number;
  /** Newest messages, oldest first. Only for readable chats. */
  samples?: SimpleMsg[];
  /** Samples were asked for but the chat isn't readable. */
  samplesHidden?: boolean;
  /** Samples were asked for, but it is a channel or bot chat, which tg-digest never reads. */
  samplesBlocked?: boolean;
  errors: string[];
}

/**
 * The chat list is a directory of names, ids and kinds; loading it for a big account takes a dozen requests, and
 * loading it again soon after makes Telegram ask to wait. It is never what decides whether a chat may be read: that
 * uses the folders and the chat's own state as they are at that moment (folders(true), currentStates()). A chat
 * that isn't found in the cached list triggers a fresh load.
 */
const CACHE_MS = 5 * 60_000;
/** Lists shown to the assistant (unread, search candidates, a new review) use a chat list at most this old. */
export const FRESH_MS = 30_000;
/**
 * A decision to share messages, or to change a chat, rests on the chats' states and on the folders asked for right
 * after them. Both have to come within this long: longer means Telegram asked to wait or a request hung, and the
 * states may be old by the time the folders are known.
 */
export const SETTLE_MS = 5_000;
/**
 * How old a chat's own state may be for an answer to still name or count the chat by it (decidedNow()). A list of
 * names waits out one delay Telegram asks for, which is up to a minute, and the rest of the answer is fetched after
 * that look. A state older than this says too little about the chat as it is now.
 */
export const NAMED_MS = 2 * 60_000;
export const TOO_SLOW = "Telegram answered too slowly to be sure which chats are readable right now. Nothing was shared. Try again in a minute.";
/** How many chats one request for their states covers. */
const STATES_PER_REQUEST = 50;
/** At most this many allowed chats are searched in one call, newest activity first. */
const SEARCH_MAX_CHATS = 40;
/** How many times a private selection matches its references again after a look at the chats they matched. */
const SELECTION_ROUNDS = 6;
/** How many times a search of many chats gives the places of chats that turned out hidden to the next ones, or looks further for those. */
const SEARCH_REFILL_ROUNDS = 4;
const FULL_INFO_CACHE_MS = 30 * 60_000;
/** Connecting includes the key exchange and the first request; Telegram normally answers in a few seconds. */
export const CONNECT_TIMEOUT_MS = Number(process.env.TG_DIGEST_CONNECT_TIMEOUT_MS ?? 30_000);
/** Safety net for one request (flood waits up to 10 s are slept through, longer ones are reported). */
const CALL_TIMEOUT_MS = Number(process.env.TG_DIGEST_CALL_TIMEOUT_MS ?? 150_000);

export class TimeoutError extends Error {}

export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const UNREACHABLE =
  "Couldn't reach Telegram. Check the internet connection, VPN or firewall (Telegram may be blocked on this network), then try again.";

export class TelegramService {
  private client?: TelegramClient;
  private connecting?: Promise<TelegramClient>;
  private selfId?: string;
  private chatsCache?: { at: number; chats: ChatInfo[] };
  private foldersCache?: { at: number; folders: FolderInfo[]; raw: Any[] };
  private refs = new Map<string, ChatRef>();
  private names = new Map<string, string>();
  private fullInfo = new Map<string, { at: number; about?: string; members?: number }>();

  private readonly connectTimeoutMs: number;
  private readonly callTimeoutMs: number;
  private readonly requireConsent: boolean;

  constructor(
    private readonly store: ConfigStore,
    private readonly makeClient: ClientFactory = createTelegramClient,
    opts: { connectTimeoutMs?: number; callTimeoutMs?: number; requireConsent?: boolean } = {},
  ) {
    this.connectTimeoutMs = opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
    this.callTimeoutMs = opts.callTimeoutMs ?? CALL_TIMEOUT_MS;
    // The MCP server shares data with an AI assistant, so it needs consent; the local CLI does not.
    this.requireConsent = opts.requireConsent ?? true;
  }

  config(): Config {
    return this.store.load();
  }

  /** See ConfigStore.privacyChanges: for a call to know that privacy was switched while it ran, even there and back. */
  privacyChanges(): number {
    return this.store.privacyChanges;
  }

  async getClient(): Promise<TelegramClient> {
    // Checked on every call, not only when connecting, so `consent --revoke` stops a running server at once.
    this.assertReady();
    if (this.client) return this.client;
    if (!this.connecting) {
      this.connecting = this.connect().finally(() => {
        this.connecting = undefined;
      });
    }
    return this.connecting;
  }

  /** Logged in and, for the MCP server, the owner's consent recorded. Checked before every call and cache read. */
  assertReady(): void {
    const cfg = this.store.load();
    if (!cfg.api_id || !cfg.api_hash || !this.store.loadSession()) {
      throw new UserFacingError(
        `tg-digest is not logged in to Telegram yet. Log in once in a terminal (it asks for the api_id and api_hash from https://my.telegram.org, then your phone number and a login code): ${loginCommand()}`,
      );
    }
    if (!this.requireConsent || hasConsent(cfg)) return;
    throw new UserFacingError(
      consentOutdated(cfg)
        ? `tg-digest's notice changed since the account owner accepted it, so it shares nothing until they read and accept the new version once in a terminal: ${cliCommand("consent")}`
        : `tg-digest shares nothing with the AI assistant until the account owner agrees to it. They have to read and accept the data notice once in a terminal: ${cliCommand("consent")}`,
    );
  }

  private async connect(): Promise<TelegramClient> {
    const cfg = this.store.load();
    const session = this.store.loadSession();
    if (!cfg.api_id || !cfg.api_hash || !session) {
      throw new UserFacingError(
        `tg-digest is not logged in to Telegram yet. Log in once in a terminal (it asks for the api_id and api_hash from https://my.telegram.org, then your phone number and a login code): ${loginCommand()}`,
      );
    }
    let client: TelegramClient;
    try {
      client = this.makeClient(session, cfg.api_id, cfg.api_hash);
    } catch {
      throw new UserFacingError(`The saved Telegram login (${this.store.sessionPath}) can't be read. Log in again: ${loginCommand()}`);
    }
    try {
      const me = await withTimeout(
        (async () => {
          await client.connect();
          if (!(await client.checkAuthorization())) throw new Error("AUTH_KEY_UNREGISTERED");
          return client.getMe();
        })(),
        this.connectTimeoutMs,
        UNREACHABLE,
      );
      this.selfId = String(me.id);
    } catch (err) {
      void client.destroy().catch(() => undefined);
      throw new TelegramUnavailable(err instanceof TimeoutError ? err.message : friendlyError(err));
    }
    this.client = client;
    return client;
  }

  /**
   * The chat and folder lists are needed by almost every tool, so one wait of up to a minute that Telegram asks for
   * while loading them is waited out once, instead of failing the tool. Longer waits are reported.
   */
  private async waitOutOnce<T>(load: () => Promise<T>): Promise<T> {
    try {
      return await load();
    } catch (err) {
      const seconds = shortWait(err);
      if (!seconds) throw err;
      await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
      return load();
    }
  }

  /** Runs a Telegram call; on a dead login, drops the client so the next call reports it clearly. */
  private async call<T>(fn: (client: TelegramClient) => Promise<T>): Promise<T> {
    const client = await this.getClient();
    try {
      return await withTimeout(fn(client), this.callTimeoutMs, `Telegram didn't answer in time. ${UNREACHABLE}`);
    } catch (err) {
      if (isAuthError(err) || err instanceof TimeoutError) {
        this.client = undefined;
        void client.destroy().catch(() => undefined);
      }
      if (err instanceof UserFacingError) throw err;
      // No answer, a wait Telegram asks for, or a login that ended: none of them is about the chat that was asked for.
      if (err instanceof TimeoutError) throw new TelegramUnavailable(err.message);
      throw isAuthError(err) || isFlood(err) ? new TelegramUnavailable(friendlyError(err)) : new UserFacingError(friendlyError(err));
    }
  }

  async me(): Promise<Api.User> {
    return this.call((c) => c.getMe());
  }

  async close(): Promise<void> {
    const c = this.client;
    this.client = undefined;
    if (c) await withTimeout(c.destroy(), 5_000, "close").catch(() => undefined);
  }

  invalidate(): void {
    this.chatsCache = undefined;
    this.foldersCache = undefined;
  }

  private peerIdOf = (p: Any): string | undefined => {
    if (!p) return undefined;
    if (p.className === "InputPeerSelf" || p.className === "PeerSelf") return this.selfId;
    try {
      return utils.getPeerId(p);
    } catch {
      return undefined;
    }
  };

  /** Name for an id, Peer or bigint, from the chats loaded so far. */
  nameOf = (peerOrId: Any): string | undefined => {
    if (peerOrId === undefined || peerOrId === null) return undefined;
    let id: string | undefined;
    if (typeof peerOrId === "object" && peerOrId.className) id = this.peerIdOf(peerOrId);
    else id = String(peerOrId);
    return id ? this.names.get(id) : undefined;
  };

  async chats(force = false, maxAgeMs = CACHE_MS): Promise<ChatInfo[]> {
    this.assertReady(); // also when the answer comes from the cache
    if (!force && this.chatsCache && Date.now() - this.chatsCache.at < maxAgeMs) return this.chatsCache.chats;
    const dialogs = await this.waitOutOnce(() => this.call((c) => c.getDialogs({ ignoreMigrated: true })));
    const chats: ChatInfo[] = [];
    for (const d of dialogs) {
      const info = chatInfoFromDialog(d, this.selfId);
      if (!info) continue;
      chats.push(info);
      this.refs.set(info.id, { input: d.inputEntity, entity: d.entity });
      this.names.set(info.id, info.title);
    }
    this.chatsCache = { at: Date.now(), chats };
    return chats;
  }

  async folders(force = false, maxAgeMs = CACHE_MS): Promise<FolderInfo[]> {
    return (await this.loadFolders(force, maxAgeMs)).folders;
  }

  /** The folders with Telegram's own records of them (`raw`), which a change to a folder is built from. */
  private async loadFolders(force = false, maxAgeMs = CACHE_MS): Promise<{ folders: FolderInfo[]; raw: Any[] }> {
    this.assertReady(); // also when the answer comes from the cache
    if (!force && this.foldersCache && Date.now() - this.foldersCache.at < maxAgeMs) return this.foldersCache;
    const res: Any = await this.waitOutOnce(() => this.call((c) => c.getDialogFilters()));
    const raw: Any[] = Array.isArray(res) ? res : (res?.filters ?? []);
    const folders = raw.map((f) => folderInfoFromFilter(f, this.peerIdOf)).filter((f): f is FolderInfo => Boolean(f));
    this.foldersCache = { at: Date.now(), folders, raw };
    return this.foldersCache;
  }

  /**
   * The decision to start reading a chat, on folders at most FRESH_MS old. What counts is stillAllowed() right before
   * the messages go out, which uses the folders as they are in Telegram at that moment.
   */
  async access(chat: ChatInfo) {
    return checkAccess(chat, this.config(), await this.folders(false, FRESH_MS));
  }

  async folderNames(chat: ChatInfo): Promise<string[]> {
    return foldersOf(chat, await this.folders());
  }

  /** MCP directory only. Keep the unfiltered cache private so the owner can still inspect it and choose a delivery chat. */
  async directory() {
    const chats = await this.chats(false, FRESH_MS);
    const folders = await this.folders(true);
    const cfg = this.config();
    if (!cfg.hide_unreadable) return { chats, folders, policy: cfg };
    const candidates = chats.filter((chat) => checkAccess(chat, cfg, folders).allowed);
    // Names and counts only, for however many chats there are: one wait Telegram asks for is accepted as it is.
    const checked = await this.checkCurrentStates(candidates, folders, { tolerant: true });
    const policy = this.config();
    const allowed = new Set(policy.allow.folders.map(nameKey));
    return { chats: [...checked.visible.values()], folders: checked.folders.filter((f) => allowed.has(nameKey(f.title))), policy };
  }

  /** Resolve a whole selection without looking up folder membership separately for each chat. */
  async resolveMany(refs: string[], opts: { exactOnly?: boolean } = {}): Promise<ChatInfo[]> {
    if (this.requireConsent && this.config().hide_unreadable) {
      return (await this.privateSelection(refs, opts, true)).map((chat) => {
        if (!chat) throw new UserFacingError(PRIVATE_CHAT);
        return chat;
      });
    }
    const resolved = [];
    for (const ref of refs) resolved.push(await this.lookupChat(ref, opts));
    return resolved;
  }

  /**
   * Like resolveMany, but a reference that finds no chat doesn't stop the others: each one gets its chat or the
   * reason. For leaving chats, where the ones that were found are still left. One lookup for the whole selection.
   */
  async resolveEach(refs: string[], opts: { exactOnly?: boolean } = {}): Promise<Array<{ chat: ChatInfo } | { error: string }>> {
    if (this.requireConsent && this.config().hide_unreadable) {
      return (await this.privateSelection(refs, opts, false)).map((chat) => (chat ? { chat } : { error: PRIVATE_CHAT }));
    }
    const out: Array<{ chat: ChatInfo } | { error: string }> = [];
    for (const ref of refs) {
      try {
        out.push({ chat: await this.lookupChat(ref, opts) });
      } catch (err) {
        out.push({ error: err instanceof Error ? err.message : String(err) });
      }
    }
    return out;
  }

  /**
   * With privacy on: the readable chat each reference means as it is right now, or undefined. `all`: every reference
   * has to find a chat, and one that matches nothing ends the lookup before the others' states are asked for.
   *
   * A reference is matched against the chats it can mean: the ones that were readable a moment ago (a chat list at
   * most FRESH_MS old), each as Telegram has it once it was asked about, without the ones such a look found
   * unreadable. The chats a reference matches there are asked about, and then every reference is matched again: a
   * chat that was muted or renamed since doesn't make a name ambiguous, an old name finds nothing, and when the chat
   * a name used to mean is gone, the name can mean the one other chat it fits. A chat matched by its name or
   * @username is asked about even when its access doesn't depend on its state, so the name is the one it has now,
   * however many references there are. A name that fits more chats than one request asks about is ambiguous
   * whatever Telegram says about them.
   *
   * When a reference still finds nothing, the chat list is loaded again, once, unless this call loaded it itself: a
   * chat renamed a moment ago is in the cached list under its old name.
   */
  private async privateSelection(refs: string[], opts: { exactOnly?: boolean }, all: boolean): Promise<Array<ChatInfo | undefined>> {
    const cached = this.chatsCache;
    let listed = await this.chats(false, FRESH_MS);
    /** Whether loading the chat list again can show anything new. */
    let reloadable = this.chatsCache === cached;
    let folders = await this.folders(true);
    /** Asked about and readable: the chat as that look found it. */
    const found = new Map<string, ChatInfo>();
    /** Asked about and not readable. */
    const hidden = new Set<string>();
    /** Asked about whether or not its access depends on its state, because a name matched it. */
    const named = new Set<string>();
    const byId = refs.map((ref) => idsFromRef(ref).length > 0);
    let picked: Array<ChatInfo | undefined> = refs.map(() => undefined);
    for (let round = 0; round < SELECTION_ROUNDS; round++) {
      const policy = this.config();
      const pool = listed.flatMap((c) => {
        if (hidden.has(c.id)) return [];
        const now = found.get(c.id);
        return now ? [now] : checkAccess(c, policy, folders).allowed ? [c] : [];
      });
      const ask = new Map<string, ChatInfo>();
      const forced = new Set<string>();
      const tooMany = new Set<number>();
      let nothing = false;
      for (const [i, ref] of refs.entries()) {
        const matches = matchingChats(pool, ref, opts);
        if (!matches.length) nothing = true;
        if (!byId[i] && matches.length > STATES_PER_REQUEST) {
          tooMany.add(i);
          continue;
        }
        for (const c of matches) {
          if (byId[i] ? found.has(c.id) : named.has(c.id)) continue;
          ask.set(c.id, c);
          if (!byId[i]) forced.add(c.id);
        }
      }
      if (all && tooMany.size) throw new UserFacingError(PRIVATE_CHAT);
      // One reference finds nothing where all of them have to: the others aren't asked about.
      const stuck = all && nothing;
      if (ask.size && !stuck) {
        const checked = await this.checkCurrentStates([...ask.values()], folders, { every: forced });
        folders = checked.folders;
        for (const c of ask.values()) {
          const now = checked.visible.get(c.id);
          if (now) found.set(c.id, now);
          else {
            found.delete(c.id);
            hidden.add(c.id);
          }
          if (forced.has(c.id)) named.add(c.id);
        }
        continue; // matched again: what the look found can change which chat a reference means
      }
      // Nothing is left to ask about: every chat a reference matches was looked at.
      picked = refs.map((ref, i) => {
        if (stuck || tooMany.has(i)) return undefined;
        const result = resolveChat(pool, ref, opts);
        if ("error" in result || (/^-?\d+$/.test(ref.trim()) && result.chat.id !== ref.trim())) return undefined;
        return result.chat;
      });
      if (!reloadable || refs.every((_, i) => picked[i] || tooMany.has(i))) break;
      reloadable = false;
      picked = refs.map(() => undefined);
      listed = await this.chats(true);
      folders = await this.folders(true);
    }
    // The owner's settings once more, after the last request: a chat they stopped allowing while another one was
    // asked about isn't picked.
    const policy = this.config();
    return picked.map((chat) => {
      const ok = chat !== undefined && this.allowedBy(chat, policy, folders);
      if (!ok && all) throw new UserFacingError(PRIVATE_CHAT);
      return ok ? chat : undefined;
    });
  }

  /** Any chat, for organizing tools (no message content is read). exactOnly: no partial name matches. */
  async resolveAny(ref: string, opts: { exactOnly?: boolean } = {}): Promise<ChatInfo> {
    return (await this.resolveMany([ref], opts))[0]!;
  }

  private async lookupChat(ref: string, opts: { exactOnly?: boolean }): Promise<ChatInfo> {
    let res = resolveChat(await this.chats(), ref, opts);
    if ("error" in res && res.candidates.length === 0) res = resolveChat(await this.chats(true), ref, opts);
    if ("error" in res) {
      const list = res.candidates.map((c) => `  - ${describeChat(c)}`).join("\n");
      // An assistant gets the reminder before the names; the owner's own terminal (deliver-to) doesn't need it.
      const note = this.requireConsent ? `${NAME_NOTE}\n` : "";
      throw new UserFacingError(list ? `${res.error}\n${note}${list}` : res.error);
    }
    return res.chat;
  }

  /** A chat whose messages Claude may read; explains how to allow it otherwise. */
  async readable(ref: string): Promise<{ chat: ChatInfo; via: string }> {
    const listed = await this.resolveAny(ref);
    if (contentBlocked(listed)) {
      const link = chatLink(listed);
      throw new UserFacingError(`"${listed.title}" is a ${listed.kind === "bot" ? "bot chat" : "channel"}. ${BLOCKED_REASON} ${NAME_NOTE}${link ? ` The user can open it in Telegram: ${link}` : ""}`);
    }
    const chat = listed;
    const decision = await this.access(chat);
    if (!decision.allowed) {
      const cfg = this.config();
      if (cfg.hide_unreadable) throw new UserFacingError(PRIVATE_CHAT);
      const folders = cfg.allow.folders.length ? cfg.allow.folders.map((f) => `"${f}"`).join(", ") : `"${DEFAULT_FOLDER}"`;
      throw new UserFacingError(
        `You aren't allowed to read "${chat.title}" (id ${chat.id}). ${NAME_NOTE} Reading is limited to the chats the user allowed. ` +
          `The user can add it to their Telegram folder ${folders}, or ask you to allow it (allow_chats tool), or run: ${cliCommand(`allow ${chat.id}`)}`,
      );
    }
    return { chat, via: decision.via };
  }

  private inputOf(chat: ChatInfo): Api.TypeInputPeer | string {
    return this.refs.get(chat.id)?.input ?? chat.id;
  }

  /**
   * The chats' own state (muted, archived, unread, contact, name and usernames) as Telegram has it right now. Folders
   * can leave out muted or archived chats, and an allow-list entry can name a chat by its name or @username: the user
   * or the chat's owner may have changed any of that since the chat list was loaded, so every decision to read a
   * chat's messages uses this. One small request per 50 chats. A chat missing from the result is no longer in the
   * user's chat list.
   */
  async currentStates(chats: ChatInfo[]): Promise<Map<string, ChatInfo>> {
    return (await this.readStates(chats, false)).states;
  }

  /**
   * Telegram answers only a few of these requests in a short time. One wait of up to a minute is waited out, for the
   * request that was refused and not for the ones answered before it. `again`: those are sent once more after the
   * wait, so no state in the result is older than the wait. `oldestAt`: when the oldest state in the result came.
   */
  private async readStates(chats: ChatInfo[], again: boolean): Promise<{ states: Map<string, ChatInfo>; oldestAt: number }> {
    const out = new Map<string, ChatInfo>();
    const batches: ChatInfo[][] = [];
    for (let i = 0; i < chats.length; i += STATES_PER_REQUEST) batches.push(chats.slice(i, i + STATES_PER_REQUEST));
    const read = async (batch: ChatInfo[]) => {
      // teleproto wraps each peer into an InputDialogPeer itself.
      const res: Any = await this.call((c) => c.invoke(new Api.messages.GetPeerDialogs({ peers: batch.map((chat) => this.inputOf(chat)) })));
      const at = Date.now();
      const now = Math.floor(at / 1000);
      const byId = new Map<string, Any>();
      for (const d of Array.isArray(res?.dialogs) ? res.dialogs : []) {
        if (d?.peer) byId.set(String(utils.getPeerId(d.peer)), d);
      }
      // The chats themselves come along: the name and usernames they have now, and whether a person is a contact
      // (folders can include contacts or non-contacts, so that counts too).
      const entities = new Map<string, Any>();
      for (const e of [...(Array.isArray(res?.users) ? res.users : []), ...(Array.isArray(res?.chats) ? res.chats : [])]) {
        const id = entityId(e);
        if (id) entities.set(id, e);
      }
      for (const chat of batch) {
        out.delete(chat.id); // asked again: what the earlier answer said no longer counts
        const d = byId.get(chat.id);
        if (!d) continue;
        const muteUntil = Number(d.notifySettings?.muteUntil ?? 0);
        const entity = entities.get(chat.id);
        // Without the chat itself, or with a shortened copy of it ("min"), who it is can't be confirmed: not its
        // name, not its usernames, and not whether a person is a contact.
        const known = Boolean(entity) && !entity.min;
        out.set(chat.id, {
          ...chat,
          title: known && chat.kind !== "self" ? displayName(entity) || chat.id : chat.title,
          // Usernames that can't be confirmed are left out: one may be another chat's by now, and a link made from
          // it would lead there.
          usernames: known ? usernamesOf(entity) : [],
          identityUnconfirmed: known ? undefined : true,
          stateAt: at,
          archived: Number(d.folderId ?? 0) === 1,
          muted: muteUntil > now,
          mutedUntil: muteUntil > now ? muteUntil : undefined,
          unreadCount: Number(d.unreadCount ?? 0),
          unreadMentions: Number(d.unreadMentionsCount ?? 0),
          unreadMark: Boolean(d.unreadMark),
          readInboxMaxId: Number(d.readInboxMaxId ?? chat.readInboxMaxId),
          // The old value stays where the person didn't come along: identityUnconfirmed says it can't be gone by.
          isContact: chat.kind === "user" && known ? Boolean(entity.contact) : chat.isContact,
        });
      }
      return at;
    };
    let oldestAt = Date.now();
    let waited = false;
    for (const [i, batch] of batches.entries()) {
      try {
        const at = await read(batch);
        if (i === 0) oldestAt = at;
      } catch (err) {
        const seconds = shortWait(err);
        if (waited || !seconds) throw err;
        waited = true;
        await new Promise((resolve) => setTimeout(resolve, (seconds + 1) * 1000));
        const at = await read(batch);
        if (again || i === 0) oldestAt = at;
        if (again) for (const earlier of batches.slice(0, i)) await read(earlier);
      }
    }
    return { states: out, oldestAt };
  }

  /**
   * The chats' states and then the folders, for one decision on both. A state lookup is a request, and a wait when
   * Telegram asks for one, so the folders come after it: a chat taken out of a folder meanwhile counts. The folders
   * are a request too, so the states may be old when they arrive: if more than SETTLE_MS passed since the oldest of
   * them, both are asked for again, and when the second round is slow too the call fails. A decision to share
   * messages is not made on a state that old. `tolerant` (a listing of names) takes the first round as it is.
   * `at`: when the oldest of the states came, or when the folders were asked for if no chat was. A look is as old
   * as that, not as the moment its last answer arrived.
   */
  private async settled(chats: ChatInfo[], tolerant = false): Promise<{ current: Map<string, ChatInfo>; folders: FolderInfo[]; raw: Any[]; at: number }> {
    for (let round = 0; ; round++) {
      const { states, oldestAt } = await this.readStates(chats, !tolerant);
      const { folders, raw } = await this.loadFolders(true);
      if (tolerant || !chats.length || Date.now() - oldestAt <= SETTLE_MS) return { current: states, folders, raw, at: oldestAt };
      if (round) throw new TelegramUnavailable(TOO_SLOW);
    }
  }

  /**
   * For a tool's own decision about chats it may change: their states as Telegram has them right now (a chat missing
   * from `states` is no longer in the chat list) and the folders as they are right after, as in settled(). `at`: how
   * old that look is, which is the age of its oldest state.
   */
  async snapshot(chats: ChatInfo[]): Promise<{ states: Map<string, ChatInfo>; folders: FolderInfo[]; at: number }> {
    const { current, folders, at } = await this.settled(chats);
    return { states: current, folders, at };
  }

  /**
   * The chats that may still be read right now, each with its freshest known state. Called after everything for the
   * answer was fetched, with no request after it, so a chat that stopped being readable isn't shared: the user
   * stopped allowing it, took it out of a folder, or, where a folder picks it by type, left it, removed the contact,
   * or muted or archived it while the folder leaves those out.
   *
   * Requests come first: the folders as they are now, and the current state of the chats whose access depends on it
   * (a folder picks them by type, or an allow-list entry has their name), 50 per request. After a state lookup the
   * folders are asked for once more, so a chat taken out of a folder during the lookup isn't shared either, and the
   * two have to come close together (settled()). The local allow list is read after all of them, so a disallow made
   * during the requests counts. `tolerant`: for picking candidates only, when another call of this decides later.
   */
  async stillAllowed(chats: ChatInfo[], tolerant = false): Promise<Map<string, ChatInfo>> {
    const out = new Map<string, ChatInfo>();
    const candidates = chats.filter((c) => !contentBlocked(c));
    if (!candidates.length) return out;
    if (this.config().allow_all) {
      // Read and decided at once, with no request in between.
      for (const c of candidates) out.set(c.id, c);
      return out;
    }
    return (await this.checkCurrentStates(candidates, await this.folders(true), { tolerant })).visible;
  }

  /**
   * The candidates that are readable right now, and the folders that was decided on: `folders`, or newer ones, then
   * with Telegram's own records of them (`raw`). `every`: chats to ask Telegram about whether or not their access
   * depends on their state.
   */
  private async checkCurrentStates(
    candidates: ChatInfo[],
    folders: FolderInfo[],
    opts: { tolerant?: boolean; every?: Set<string> } = {},
  ): Promise<{ visible: Map<string, ChatInfo>; folders: FolderInfo[]; raw?: Any[] }> {
    const visible = new Map<string, ChatInfo>();
    const initial = this.config();
    const asked = candidates.filter((c) => opts.every?.has(c.id) || accessDependsOnState(c, initial, folders));
    let current = new Map<string, ChatInfo>();
    let raw: Any[] | undefined;
    if (asked.length) ({ current, folders, raw } = await this.settled(asked, opts.tolerant));
    const policy = this.config(); // after the last request
    for (const c of candidates) {
      const fresh = current.get(c.id);
      // Left, or it depends on its state only now (the allow list or a folder changed meanwhile) and wasn't looked up.
      if (!fresh && (opts.every?.has(c.id) || accessDependsOnState(c, policy, folders))) continue;
      const state = fresh ?? c;
      if (checkAccess(state, policy, folders).allowed) visible.set(c.id, state);
    }
    return { visible, folders, raw };
  }

  /**
   * Of chats as an earlier look returned them: the ones the owner's settings still allow, decided once more with no
   * request, on the allow list as it is now and on the folders as they were loaded last. For names and counts that
   * were looked up before a later request: the owner can stop allowing a chat while that request is under way, and
   * what was looked up before it would not know. A chat whose access now depends on a state Telegram wasn't asked
   * for is left out. So is one that only a folder could allow when the folders were loaded more than `maxAgeMs` ago:
   * whoever calls this has just asked for them, unless every chat is allowed.
   *
   * And so is a chat whose access depends on a state that is more than `stateWithinMs` old by now: the requests
   * since that look can have taken long (a slow network, a wait Telegram asked for), and the owner may have muted,
   * archived or left the chat meanwhile. `late`: how many chats were left out for that reason alone, so the answer
   * can say that it isn't complete instead of passing for one that is.
   */
  decidedNow(states: Iterable<ChatInfo>, maxAgeMs = SETTLE_MS, stateWithinMs = NAMED_MS): { allowed: Map<string, ChatInfo>; late: number } {
    this.assertReady();
    const allowed = new Map<string, ChatInfo>();
    let late = 0;
    const policy = this.config();
    const cache = this.foldersCache;
    const folders = cache && Date.now() - cache.at <= maxAgeMs ? cache.folders : [];
    for (const c of states) {
      if (this.allowedBy(c, policy, folders, stateWithinMs)) allowed.set(c.id, c);
      else if (this.allowedBy(c, policy, folders)) late++;
    }
    return { allowed, late };
  }

  /** decidedNow() for a caller that has no use for the count. */
  allowedNow(states: Iterable<ChatInfo>, maxAgeMs = SETTLE_MS, stateWithinMs = NAMED_MS): Map<string, ChatInfo> {
    return this.decidedNow(states, maxAgeMs, stateWithinMs).allowed;
  }

  /**
   * The decision alone, with no request. A chat whose access depends on a state Telegram wasn't asked for isn't
   * allowed, nor one whose state is more than `stateWithinMs` old.
   */
  private allowedBy(chat: ChatInfo, policy: Config, folders: FolderInfo[], stateWithinMs = Number.POSITIVE_INFINITY): boolean {
    const known = chat.stateAt !== undefined && Date.now() - chat.stateAt <= stateWithinMs;
    if (!known && accessDependsOnState(chat, policy, folders)) return false;
    return checkAccess(chat, policy, folders).allowed;
  }

  async history(chat: ChatInfo, opts: HistoryOptions): Promise<HistoryResult> {
    if (contentBlocked(chat)) throw new UserFacingError(BLOCKED_REASON);
    if (opts.unreadOnly && chat.unreadCount === 0) return { msgs: [], more: false };
    const input = this.inputOf(chat);
    // Service messages are skipped below, so ask for some headroom; staying under 3000 avoids teleproto's 1s pause per request.
    const params: Record<string, unknown> = {
      limit: opts.includeService ? opts.limit + 1 : Math.min(opts.limit * 2 + 50, 3000),
    };
    if (opts.until !== undefined) params.offsetDate = opts.until;
    if (opts.unreadOnly && chat.readInboxMaxId > 0) params.minId = chat.readInboxMaxId;
    const raw: Any[] = [];
    let more = false;
    await this.call(async (c) => {
      for await (const m of c.iterMessages(input, params) as AsyncIterable<Any>) {
        if (!m || m.className === "MessageEmpty") continue;
        if (opts.since !== undefined && m.date < opts.since) break;
        if (!opts.includeService && m.className === "MessageService") continue;
        if (raw.length >= opts.limit) {
          more = true;
          break;
        }
        raw.push(m);
      }
    });
    raw.reverse();
    const nameOf = this.config().hide_unreadable ? () => undefined : this.nameOf;
    const msgs = raw.map((m) => normalizeMessage(m, { chat, nameOf }));
    const topicTitles = chat.forum ? await this.topicTitles(chat, msgs) : undefined;
    return { msgs, more, topicTitles };
  }

  private async topicTitles(chat: ChatInfo, msgs: SimpleMsg[]): Promise<Map<number, string>> {
    const titles = new Map<number, string>([[1, "General"]]);
    const ids = [...new Set(msgs.map((m) => m.topicId).filter((t): t is number => t !== undefined && t !== 1))];
    if (!ids.length) return titles;
    try {
      const res: Any = await this.call((c) => c.getForumTopicsByID(this.inputOf(chat), ids));
      for (const t of res?.topics ?? []) if (t?.title) titles.set(Number(t.id), String(t.title));
    } catch {
      /* titles are a nicety */
    }
    return titles;
  }

  /**
   * Searches the chats Claude may read, one chat per request (messages.search), so nothing from other chats is
   * fetched. Global search is not used: it returns matches from the whole account, and teleproto's iterMessages
   * drops its chat-type filters. Channels and bot chats are never searched. With many allowed chats only the most
   * recently active ones are searched, and at Telegram's first "slow down" the search stops and says what is left.
   *
   * The chat list the search starts from can be half a minute old, and a chat muted or archived since may have left
   * the folder that made it readable. The check after the search finds that out, and asks in the same request about
   * the next chats in line. A place that a hidden chat took goes to the next chat that is readable right now, which
   * is then searched too, and whether any readable chat was left out is said about chats that were asked about.
   */
  async search(
    query: string,
    opts: { chat?: ChatInfo; since?: number; until?: number; limit: number; maxChats?: number },
  ): Promise<{
    results: Map<string, { chat: ChatInfo; msgs: SimpleMsg[]; topicTitles?: Map<number, string> }>;
    more: boolean;
    searched: number;
    allowedChats: number;
    limitedToRecent: boolean;
    notSearched: ChatInfo[];
    failed: Array<{ chat: ChatInfo; error: string }>;
    /** Chats with matches that Claude may no longer read when the search ends; their matches are left out. */
    withdrawn: number;
    stopped?: string;
    /** A search of one chat: that chat as it is now, when it may still be read. */
    chat?: ChatInfo;
  }> {
    let targets: ChatInfo[];
    let allowedChats: number;
    /** Chats beyond the ones searched that were readable when the chat list was loaded, newest activity first. */
    let spare: ChatInfo[] = [];
    if (opts.chat) {
      targets = [opts.chat];
      allowedChats = 1;
    } else {
      const policy = this.config();
      const folders = await this.folders(false, FRESH_MS);
      const allowed = (await this.chats(false, FRESH_MS))
        .filter((c) => checkAccess(c, policy, folders).allowed)
        .sort((a, b) => (b.lastMessageDate ?? 0) - (a.lastMessageDate ?? 0));
      allowedChats = allowed.length;
      const max = opts.maxChats ?? SEARCH_MAX_CHATS;
      targets = allowed.slice(0, max);
      spare = allowed.slice(max);
    }
    for (const chat of targets) if (contentBlocked(chat)) throw new UserFacingError(BLOCKED_REASON);

    const found: Array<{ chat: ChatInfo; raw: Any[]; more: boolean }> = [];
    const done = new Set<number>();
    const failed: Array<{ chat: ChatInfo; error: string; index: number }> = [];
    let stopped: string | undefined;
    let next = 0;
    const worker = async () => {
      while (next < targets.length && !stopped) {
        const i = next++;
        const chat = targets[i]!;
        const raw: Any[] = [];
        let more = false;
        try {
          await this.call(async (c) => {
            const params: Record<string, unknown> = { search: query, limit: opts.limit + 1 };
            if (opts.until !== undefined) params.offsetDate = opts.until;
            for await (const m of c.iterMessages(this.inputOf(chat), params) as AsyncIterable<Any>) {
              if (!m || m.className === "MessageEmpty" || m.className === "MessageService") continue;
              if (opts.since !== undefined && m.date < opts.since) break;
              // Copies of channel posts in a discussion group are channel content, which isn't read.
              if (isChannelAutoForward(m)) continue;
              if (raw.length >= opts.limit) {
                more = true;
                break;
              }
              raw.push(m);
            }
          });
          done.add(i);
          if (raw.length) found.push({ chat, raw, more });
        } catch (err) {
          if (isFlood(err)) {
            stopped ??= (err instanceof Error ? err.message : String(err)).replace(/ Try again later\.$/, "");
          } else if (opts.chat) {
            throw err;
          } else {
            // One chat that can't be searched (left, private…) doesn't stop the others, but it is reported.
            failed.push({ chat, error: (err instanceof Error ? err.message : String(err)).split("\n")[0]!, index: i });
          }
        }
      }
    };
    /** Searches the targets not searched yet, then fetches what else the answer needs from the chats with matches. */
    const matched: Array<{ chat: ChatInfo; msgs: SimpleMsg[]; more: boolean; topicTitles?: Map<number, string> }> = [];
    const searchRest = async () => {
      const from = found.length;
      await Promise.all(Array.from({ length: Math.min(3, targets.length - next) }, worker));
      // Topic titles are requests too, so they come before the final check: for every forum chat with matches, since
      // which matches are kept is only known after it.
      const nameOf = this.config().hide_unreadable ? () => undefined : this.nameOf;
      for (const f of found.slice(from)) {
        const msgs = f.raw.map((m) => normalizeMessage(m, { chat: f.chat, nameOf }));
        matched.push({ chat: f.chat, msgs, more: f.more, topicTitles: f.chat.forum ? await this.topicTitles(f.chat, msgs) : undefined });
      }
    };
    await searchRest();
    // The last step, after every request: matches from chats that Claude may no longer read are dropped.
    // Error reports, rate-limit notices and even a single-chat "no matches" answer can also name a chat.
    // All the searched chats are checked, not only the ones with matches: one request covers them, and a chat that
    // stopped being readable (muted or archived a moment ago, say) has taken the place of one that is.
    const privateMode = this.config().hide_unreadable;
    /** How many chats are searched when all of them are readable. */
    const places = targets.length;
    /** The spare chats before this one were given a place, or found hidden. */
    let pos = 0;
    /** Spare chats found hidden: they don't count as chats Claude may read. */
    let dropped = 0;
    // The same check asks about the next chats in line, as many as fit the request the searched ones go into.
    const ahead = Math.max(1, (STATES_PER_REQUEST - (places % STATES_PER_REQUEST)) % STATES_PER_REQUEST);
    let still: Map<string, ChatInfo>;
    for (let round = 0; ; round++) {
      const next = spare.slice(pos, pos + ahead);
      still = await this.stillAllowed([...targets, ...next]);
      const now = still;
      let free = places - targets.filter((c) => now.has(c.id)).length;
      // After a few rounds no more places are filled and no more chats are looked at: the check above is the last one.
      const more = round < SEARCH_REFILL_ROUNDS && !stopped;
      const taken: ChatInfo[] = [];
      let walked = 0;
      for (const c of next) {
        const state = now.get(c.id);
        // A readable chat with no place to take: it is left out, and the answer says that some are.
        if (state && (free <= 0 || !more)) break;
        walked++;
        if (!state) {
          dropped++;
          continue;
        }
        taken.push(state);
        free--;
      }
      pos += walked;
      if (taken.length) {
        // Those chats are searched too, and the check is made again, after these requests.
        targets = [...targets, ...taken];
        await searchRest();
        continue;
      }
      // Every chat that was asked about beyond the searched ones is hidden: the ones after them are asked about,
      // to fill a free place or to know whether any readable chat is left out.
      if (more && next.length > 0 && walked === next.length && pos < spare.length) continue;
      break;
    }
    /** Readable chats exist, or may exist, beyond the ones searched. */
    const beyond = pos < spare.length;
    // A search of one chat that may no longer be read says nothing about it, matches or none: "no messages found"
    // is an answer about its messages too.
    if (opts.chat && !still.has(opts.chat.id)) throw new UserFacingError(privateMode ? PRIVATE_CHAT : withdrawnMessage(opts.chat));
    // Each chat as that check found it: a name or link in the answer is the one the chat has now.
    const readable = matched.flatMap((f) => {
      const chat = still.get(f.chat.id);
      return chat ? [{ ...f, chat }] : [];
    });
    const withdrawn = matched.length - readable.length;

    // Keep the newest matches across the chats that are still readable. A chat that isn't takes no place among
    // them, and whether more matches exist is said about the readable chats only.
    const all = readable.flatMap((f) => f.msgs.map((m) => ({ f, m })));
    all.sort((a, b) => b.m.date - a.m.date || b.m.id - a.m.id);
    const kept = all.slice(0, opts.limit);
    const more = readable.some((f) => f.more) || all.length > kept.length;
    const results = new Map<string, { chat: ChatInfo; msgs: SimpleMsg[]; topicTitles?: Map<number, string> }>();
    for (const { f, m } of kept) {
      const entry = results.get(f.chat.id) ?? { chat: f.chat, msgs: [], topicTitles: f.topicTitles };
      entry.msgs.push(m);
      results.set(f.chat.id, entry);
    }
    for (const entry of results.values()) entry.msgs.sort((a, b) => a.date - b.date);
    const failedAt = new Set(failed.map((f) => f.index));
    const visible = (chat: ChatInfo) => !privateMode || still.has(chat.id);
    const asNow = (chat: ChatInfo) => still.get(chat.id) ?? chat;
    const notSearched = stopped ? targets.filter((chat, i) => visible(chat) && !done.has(i) && !failedAt.has(i)).map(asNow) : [];
    // With privacy on, a chat that isn't readable any more counts neither as searched nor as one Claude may read,
    // and how many chats there are beyond the searched ones isn't said.
    return {
      results,
      more,
      searched: privateMode ? targets.filter((c, i) => done.has(i) && visible(c)).length : done.size,
      allowedChats: privateMode ? targets.filter((c) => still.has(c.id)).length : allowedChats - dropped,
      limitedToRecent: privateMode && beyond,
      notSearched,
      failed: failed.filter(({ chat }) => visible(chat)).map(({ chat, error }) => ({ chat: asNow(chat), error })),
      withdrawn: privateMode ? 0 : withdrawn,
      stopped,
      chat: opts.chat && still.get(opts.chat.id),
    };
  }

  // ---- Reviewing chats for a cleanup ----

  /** Description and member count (cached), the user's own activity, and optionally recent messages. */
  async reviewInfo(chat: ChatInfo, opts: { samples: number; myActivity: boolean; readable: boolean }): Promise<ReviewInfo> {
    const info: ReviewInfo = { errors: [] };
    const ref = this.refs.get(chat.id);
    const input = this.inputOf(chat);

    const cached = this.fullInfo.get(chat.id);
    if (cached && Date.now() - cached.at < FULL_INFO_CACHE_MS) {
      info.about = cached.about;
      info.members = cached.members;
    } else if (chat.kind === "channel" || chat.kind === "supergroup" || chat.kind === "group") {
      try {
        const res: Any =
          chat.kind === "group"
            ? await this.call((c) => c.invoke(new Api.messages.GetFullChat({ chatId: ref?.entity?.id ?? bigInt(chat.id.replace(/^-/, "")) })))
            : await this.call((c) => c.invoke(new Api.channels.GetFullChannel({ channel: input })));
        const full = res?.fullChat;
        info.about = typeof full?.about === "string" && full.about.trim() ? full.about.trim() : undefined;
        info.members =
          typeof full?.participantsCount === "number"
            ? full.participantsCount
            : Array.isArray(full?.participants?.participants)
              ? full.participants.participants.length
              : chat.members;
        this.fullInfo.set(chat.id, { at: Date.now(), about: info.about, members: info.members });
      } catch (err) {
        if (isFlood(err)) throw err;
        info.errors.push(`details: ${err instanceof Error ? err.message : String(err)}`);
        info.members = chat.members;
      }
    }

    // Groups only: in a channel this would fetch the channel's own posts, and channel posts aren't read.
    if (opts.myActivity && (chat.kind === "group" || chat.kind === "supergroup")) {
      try {
        const mine: Any = await this.call((c) => c.getMessages(input, { fromUser: "me", limit: 1 }));
        info.myMessages = typeof mine?.total === "number" ? mine.total : Array.isArray(mine) ? mine.length : undefined;
        info.myLastMessage = mine?.[0]?.date;
      } catch (err) {
        if (isFlood(err)) throw err;
        info.errors.push(`your activity: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (opts.samples > 0) {
      if (contentBlocked(chat)) info.samplesBlocked = true;
      else if (!opts.readable) info.samplesHidden = true;
      else {
        try {
          const res = await this.history(chat, { limit: opts.samples });
          info.samples = res.msgs;
        } catch (err) {
          if (isFlood(err)) throw err;
          info.errors.push(`messages: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    return info;
  }

  /**
   * Leaves a group or channel. Refuses chats the user created (Telegram doesn't let a creator simply leave,
   * and it would orphan the chat) and personal chats.
   */
  async leave(chat: ChatInfo): Promise<void> {
    if (chat.role === "creator") throw new UserFacingError("you created it (delete or transfer it in Telegram instead)");
    const ref = this.refs.get(chat.id);
    if (!ref) throw new UserFacingError("not in the chat list any more");
    if (chat.kind === "channel" || chat.kind === "supergroup") {
      await this.call((c) => c.invoke(new Api.channels.LeaveChannel({ channel: ref.input })));
    } else if (chat.kind === "group") {
      await this.call((c) => c.invoke(new Api.messages.DeleteChatUser({ chatId: ref.entity.id, userId: new Api.InputUserSelf() })));
    } else {
      throw new UserFacingError("only groups and channels can be left this way");
    }
    this.fullInfo.delete(chat.id);
    this.invalidate();
  }

  // ---- Delivery (send_digest, only registered when delivery is on) ----

  /**
   * Sends already formatted parts (Telegram HTML) to the delivery chat: the user's Saved Messages when
   * `target` is undefined, otherwise the chat with that id. Link previews are off.
   */
  async deliver(target: { id: string; title: string } | undefined, htmlParts: string[]): Promise<{ title: string; sent: number; stopped?: string }> {
    let peer: Api.TypeInputPeer | string = "me";
    let title = "your Saved Messages";
    if (target) {
      const find = (list: ChatInfo[]) => list.find((c) => c.id === target.id);
      const chat = find(await this.chats()) ?? find(await this.chats(true));
      if (!chat) {
        const label = this.config().hide_unreadable ? "" : ` "${target.title}" (id ${target.id})`;
        throw new UserFacingError(
          `The delivery chat${label} is no longer in the user's chat list.${label ? ` ${NAME_NOTE}` : ""} They can choose a chat again in a terminal: ${cliCommand("deliver-to <chat>")}`,
        );
      }
      peer = this.inputOf(chat);
      title = this.config().hide_unreadable ? "the configured delivery chat" : `"${chat.title}"`;
    }
    let sent = 0;
    for (const message of htmlParts) {
      // Right before every part, the first included: the owner can turn sending off, choose another chat or
      // withdraw consent while the chat is looked up or a long digest goes out.
      const now = this.config();
      if (!now.delivery.enabled) return { title, sent, stopped: "sending was turned off" };
      if ((now.delivery.chat?.id ?? "me") !== (target?.id ?? "me")) return { title, sent, stopped: "the delivery chat was changed" };
      try {
        this.assertReady();
      } catch (err) {
        return { title, sent, stopped: err instanceof Error ? err.message : String(err) };
      }
      await this.call((c) => c.sendMessage(peer, { message, parseMode: "html", linkPreview: false }));
      sent++;
    }
    return { title, sent };
  }

  // ---- Organizing (only registered when write_tools is on) ----

  /**
   * `still`: asked between the two requests this can take, so the second isn't sent for a chat that may no longer be
   * changed. It may ask Telegram: the first request can have taken long.
   */
  async markRead(chat: ChatInfo, still: () => boolean | Promise<boolean> = () => true): Promise<void> {
    const input = this.inputOf(chat);
    // Without a message id this reads the whole history (max_id 0).
    await this.call((c) => c.markAsRead(input));
    this.invalidate();
    // teleproto's clearMentions without a message only clears mentions, so it is a separate call.
    if (chat.unreadMentions > 0 && (await still())) await this.call((c) => c.markAsRead(input, undefined, { clearMentions: true }));
  }

  async setArchived(chats: ChatInfo[], archived: boolean): Promise<void> {
    const folderPeers = chats.map(
      (chat) => new Api.InputFolderPeer({ peer: this.refs.get(chat.id)!.input, folderId: archived ? 1 : 0 }),
    );
    await this.call((c) => c.invoke(new Api.folders.EditPeerFolders({ folderPeers })));
    this.invalidate();
  }

  /** seconds: 0 unmutes, Infinity mutes forever. */
  async setMuted(chat: ChatInfo, seconds: number): Promise<void> {
    const muteUntil = seconds === 0 ? 0 : seconds === Number.POSITIVE_INFINITY ? MUTED_FOREVER : Math.floor(Date.now() / 1000 + seconds);
    await this.call((c) => c.updateNotifySettings(this.inputOf(chat), { muteUntil }));
    this.invalidate();
  }

  /**
   * Adds chats to a folder (creating it if needed) or removes them. Returns the folder's title.
   *
   * `confirmed`, for an assistant's request to add: the chats the owner agreed may become readable. The allow list is
   * read after the last request before the change. If the folder is on it then, and would open a chat that is neither
   * readable already nor among the confirmed ones, nothing is added: the owner changed the allow list during the call.
   * "Readable already" is decided on the chats as Telegram has them at that moment, not as the caller found them: a
   * person can take minutes to answer the question about another chat, and one muted or archived meanwhile may have
   * left the folder that made it readable. So the other chats' states are asked for here, right before the folders.
   *
   * With privacy on, a folder is changed only for chats that are readable right then, whether added or removed, and
   * that is decided as for a read: on the allow list as it is after the last request, and for a chat whose access
   * then depends on its own state, on that state as Telegram has it now. One that wasn't asked about isn't changed.
   *
   * `before`: the calling tool's own last check (consent, privacy, whether organizing is still on). It runs after
   * the last lookup here and right before the change, and stops the change by throwing.
   */
  async editFolder(
    title: string,
    chats: ChatInfo[],
    mode: "add" | "remove",
    create = true,
    confirmed?: Set<string>,
    before?: () => void,
  ): Promise<{ title: string; created: boolean }> {
    // Compared exactly like allow-list folder names, so a look-alike name ("Ｄｉｇｅｓｔ", "My  Digest") finds the
    // existing folder instead of creating a second one that the allow list would also match.
    const wanted = nameKey(title);
    const opens = (policy: Config) => !policy.allow_all && policy.allow.folders.some((f) => nameKey(f) === wanted);
    const changed = () => new UserFacingError(`Access changed during this call, so nothing was ${mode === "add" ? "added" : "removed"}. Try again with the current permissions.`);
    const start = this.config();
    const editable = (policy: Config) => policy.allow.folders.some((f) => nameKey(f) === wanted);
    if (start.hide_unreadable && !editable(start)) throw new UserFacingError("Privacy is on. Only folders on the allow list can be edited.");
    let loaded: FolderInfo[];
    let raw: Any[];
    let cfg: Config;
    /** The chats as this call's own look at Telegram found them, where it asked about them. */
    let seen: Map<string, ChatInfo> | undefined;
    if (start.hide_unreadable) {
      // The folders, then the chats whose access depends on their state, then the folders once more (settled()).
      const first = await this.loadFolders(true);
      const checked = await this.checkCurrentStates(chats, first.folders);
      seen = checked.visible;
      loaded = checked.folders;
      raw = checked.raw ?? first.raw;
      cfg = this.config(); // after the last request before the change
      before?.();
      if (!cfg.hide_unreadable) throw changed();
      if (!editable(cfg)) throw new UserFacingError("Privacy is on. Only folders on the allow list can be edited.");
      // Tools change readable chats only: one that stopped being readable during the call is not touched. That look
      // read the allow list after its last request, and left out a chat whose state it would have needed by then.
      if (!chats.every((c) => checked.visible.has(c.id))) throw changed();
    } else {
      // The chats nobody was asked about have to be readable without this change.
      const unasked = mode === "add" && confirmed ? chats.filter((c) => !contentBlocked(c) && !confirmed.has(c.id)) : [];
      const looked = unasked.length && opens(start) ? await this.settled(unasked) : undefined;
      seen = looked?.current;
      // The folders as they are right now, and Telegram's records of the same ones: the change is built from those.
      ({ folders: loaded, raw } = looked ?? (await this.loadFolders(true)));
      cfg = this.config(); // after the last request before the change
      before?.();
      if (cfg.hide_unreadable) throw changed();
      if (unasked.length && opens(cfg)) {
        // Not asked about (the folder came onto the allow list during the call), gone, or not readable as it is now.
        const readable = (c: ChatInfo) => {
          const now = looked?.current.get(c.id);
          return now !== undefined && checkAccess(now, cfg, loaded).allowed;
        };
        if (!unasked.every(readable)) throw changed();
      }
    }
    const existing = raw.find((f) => {
      const t = typeof f?.title === "string" ? f.title : f?.title?.text;
      return f?.className === "DialogFilter" && nameKey(String(t ?? "")) === wanted;
    });
    if (raw.some((f) => f?.className === "DialogFilterChatlist" && nameKey(String(f?.title?.text ?? "")) === wanted)) {
      throw new UserFacingError(`"${title}" is a shared folder (joined via an invite link). Shared folders can't be edited here.`);
    }
    const inputs = chats.map((c) => this.refs.get(c.id)!.input);
    const idsToChange = new Set(chats.map((c) => c.id));
    if (!existing) {
      if (mode === "remove") throw new UserFacingError(`There is no folder named "${title}".`);
      if (!create) throw new UserFacingError(`There is no folder named "${title}". Pass create: true to make it.`);
      const used = new Set(raw.map((f) => Number(f?.id)).filter((n) => Number.isFinite(n)));
      let id = 2;
      while (used.has(id)) id++;
      const filter = new Api.DialogFilter({
        id,
        title: new Api.TextWithEntities({ text: title.trim(), entities: [] }),
        pinnedPeers: [],
        includePeers: inputs,
        excludePeers: [],
      });
      await this.call((c) => c.updateDialogFilter(id, filter));
      this.invalidate();
      return { title: title.trim(), created: true };
    }
    const keep = (list: Any[]) => (list ?? []).filter((p) => !idsToChange.has(this.peerIdOf(p) ?? ""));
    let includePeers: Any[];
    let pinnedPeers: Any[];
    let excludePeers: Any[];
    if (mode === "add") {
      // Adding takes the chats off the exclude list.
      includePeers = [...keep(existing.includePeers), ...inputs];
      pinnedPeers = existing.pinnedPeers ?? [];
      excludePeers = keep(existing.excludePeers);
    } else {
      // Removing never touches an existing exclusion: dropping it would put a chat back into a folder that includes
      // chats by type ("all groups") and could make it readable. A chat that the folder's type rules still match is
      // added to the exclude list, so it really leaves the folder. That goes by the chat as this call found it, not
      // as the caller had it. A person Telegram sent no record of may be a contact or not: they are excluded when the
      // rules would take them in either case, or they would stay in the folder while the answer says they left it.
      const info = loaded.find((f) => f.id === Number(existing.id));
      const byRule = info ? { ...info, includeIds: new Set<string>(), excludeIds: new Set<string>() } : undefined;
      const stillMatched = byRule
        ? chats.filter((c) => {
            const now = seen?.get(c.id) ?? c;
            return contactCases(now).some((as) => folderContains(byRule, now, as));
          })
        : [];
      includePeers = keep(existing.includePeers);
      pinnedPeers = keep(existing.pinnedPeers);
      const excluded = new Set((existing.excludePeers ?? []).map((p: Any) => this.peerIdOf(p)));
      excludePeers = [...(existing.excludePeers ?? []), ...stillMatched.filter((c) => !excluded.has(c.id)).map((c) => this.refs.get(c.id)!.input)];
    }
    const filter = new Api.DialogFilter({
      contacts: existing.contacts,
      nonContacts: existing.nonContacts,
      groups: existing.groups,
      broadcasts: existing.broadcasts,
      bots: existing.bots,
      excludeMuted: existing.excludeMuted,
      excludeRead: existing.excludeRead,
      excludeArchived: existing.excludeArchived,
      titleNoanimate: existing.titleNoanimate,
      id: existing.id,
      title: existing.title,
      emoticon: existing.emoticon,
      color: existing.color,
      pinnedPeers,
      includePeers,
      excludePeers,
    });
    await this.call((c) => c.updateDialogFilter(existing.id, filter));
    this.invalidate();
    const t = typeof existing.title === "string" ? existing.title : existing.title?.text;
    return { title: String(t ?? title), created: false };
  }
}
