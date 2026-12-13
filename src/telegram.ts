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
  chatLink,
  checkAccess,
  contentBlocked,
  describeChat,
  accessDependsOnState,
  folderContains,
  foldersOf,
  nameKey,
  resolveChat,
} from "./access.js";
import type { Config, ConfigStore } from "./config.js";
import { DEFAULT_FOLDER, consentOutdated, hasConsent } from "./config.js";
import { type SimpleMsg, displayName, isChannelAutoForward, normalizeMessage } from "./format.js";
import { VERSION } from "./version.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

/** Problems the user has to fix (not logged in, chat not allowed, …). Shown to Claude as-is. */
export class UserFacingError extends Error {}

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
  `Claude may not read "${chat.title}" right now: the allow list or folders changed, or the chat was muted, archived or left, so nothing from it is shown.`;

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
/** At most this many allowed chats are searched in one call, newest activity first. */
const SEARCH_MAX_CHATS = 40;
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
      throw new UserFacingError(err instanceof TimeoutError ? err.message : friendlyError(err));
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
      const seconds = Number(String(err instanceof Error ? err.message : err).match(/slow down for (\d+) seconds/)?.[1]);
      if (!isFlood(err) || !seconds || seconds > 60) throw err;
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
      if (err instanceof UserFacingError || err instanceof TimeoutError) throw new UserFacingError((err as Error).message);
      throw new UserFacingError(friendlyError(err));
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
    this.assertReady(); // also when the answer comes from the cache
    if (!force && this.foldersCache && Date.now() - this.foldersCache.at < maxAgeMs) return this.foldersCache.folders;
    const res: Any = await this.waitOutOnce(() => this.call((c) => c.getDialogFilters()));
    const raw: Any[] = Array.isArray(res) ? res : (res?.filters ?? []);
    const folders = raw.map((f) => folderInfoFromFilter(f, this.peerIdOf)).filter((f): f is FolderInfo => Boolean(f));
    this.foldersCache = { at: Date.now(), folders, raw };
    return folders;
  }

  private async rawFilters(): Promise<Any[]> {
    await this.folders(true);
    return this.foldersCache?.raw ?? [];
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

  /** Any chat, for organizing tools (no message content is read). exactOnly: no partial name matches. */
  async resolveAny(ref: string, opts: { exactOnly?: boolean } = {}): Promise<ChatInfo> {
    let res = resolveChat(await this.chats(), ref, opts);
    if ("error" in res && res.candidates.length === 0) res = resolveChat(await this.chats(true), ref, opts);
    if ("error" in res) {
      const list = res.candidates.map((c) => `  - ${describeChat(c)}`).join("\n");
      throw new UserFacingError(list ? `${res.error}\n${list}` : res.error);
    }
    return res.chat;
  }

  /** A chat whose messages Claude may read; explains how to allow it otherwise. */
  async readable(ref: string): Promise<{ chat: ChatInfo; via: string }> {
    const listed = await this.resolveAny(ref);
    if (contentBlocked(listed)) {
      const link = chatLink(listed);
      throw new UserFacingError(`"${listed.title}" is a ${listed.kind === "bot" ? "bot chat" : "channel"}. ${BLOCKED_REASON}${link ? ` The user can open it in Telegram: ${link}` : ""}`);
    }
    const chat = listed;
    const decision = await this.access(chat);
    if (!decision.allowed) {
      const cfg = this.config();
      const folders = cfg.allow.folders.length ? cfg.allow.folders.map((f) => `"${f}"`).join(", ") : `"${DEFAULT_FOLDER}"`;
      throw new UserFacingError(
        `Claude isn't allowed to read "${chat.title}" (id ${chat.id}). Reading is limited to the chats the user allowed. ` +
          `The user can add it to their Telegram folder ${folders}, or ask you to allow it (allow_chats tool), or run: ${cliCommand(`allow ${chat.id}`)}`,
      );
    }
    return { chat, via: decision.via };
  }

  private inputOf(chat: ChatInfo): Api.TypeInputPeer | string {
    return this.refs.get(chat.id)?.input ?? chat.id;
  }

  /**
   * The chats' own state (muted, archived, unread, contact) as Telegram has it right now. Folders can leave out
   * muted or archived chats, and the user may have changed that in the app since the chat list was loaded, so every
   * decision to read a chat's messages uses this. One small request per 50 chats. A chat missing from the result is
   * no longer in the user's chat list.
   */
  async currentStates(chats: ChatInfo[]): Promise<Map<string, ChatInfo>> {
    const out = new Map<string, ChatInfo>();
    for (let i = 0; i < chats.length; i += 50) {
      const batch = chats.slice(i, i + 50);
      // teleproto wraps each peer into an InputDialogPeer itself.
      const res: Any = await this.call((c) => c.invoke(new Api.messages.GetPeerDialogs({ peers: batch.map((chat) => this.inputOf(chat)) })));
      const now = Math.floor(Date.now() / 1000);
      const byId = new Map<string, Any>();
      for (const d of Array.isArray(res?.dialogs) ? res.dialogs : []) {
        if (d?.peer) byId.set(String(utils.getPeerId(d.peer)), d);
      }
      // Folders can include contacts or non-contacts, so the contact flag counts too.
      const contacts = new Map<string, boolean>();
      for (const u of Array.isArray(res?.users) ? res.users : []) if (u?.id !== undefined) contacts.set(String(u.id), Boolean(u.contact));
      for (const chat of batch) {
        const d = byId.get(chat.id);
        if (!d) continue;
        out.set(chat.id, {
          ...chat,
          archived: Number(d.folderId ?? 0) === 1,
          muted: Number(d.notifySettings?.muteUntil ?? 0) > now,
          unreadCount: Number(d.unreadCount ?? 0),
          unreadMentions: Number(d.unreadMentionsCount ?? 0),
          unreadMark: Boolean(d.unreadMark),
          readInboxMaxId: Number(d.readInboxMaxId ?? chat.readInboxMaxId),
          isContact: chat.kind === "user" ? (contacts.get(chat.id) ?? chat.isContact) : chat.isContact,
        });
      }
    }
    return out;
  }

  /**
   * The chats that may still be read right now, each with its freshest known state. Called after everything for the
   * answer was fetched, with no request after it, so a chat that stopped being readable isn't shared: the user
   * stopped allowing it, took it out of a folder, or, where a folder picks it by type, left it, removed the contact,
   * or muted or archived it while the folder leaves those out.
   *
   * Requests come first: the folders as they are now, and the current state of the chats a folder picks by type, 50
   * per request (Telegram answers only a few of these in a short time; one short wait is waited out). The local allow
   * list is read after them, so a disallow made during the requests counts.
   */
  async stillAllowed(chats: ChatInfo[]): Promise<Map<string, ChatInfo>> {
    const out = new Map<string, ChatInfo>();
    const candidates = chats.filter((c) => !contentBlocked(c));
    if (!candidates.length) return out;
    if (this.config().allow_all) {
      // Read and decided at once, with no request in between.
      for (const c of candidates) out.set(c.id, c);
      return out;
    }
    const folders = await this.folders(true);
    const byType = candidates.filter((c) => accessDependsOnState(c, this.config(), folders));
    const current = byType.length ? await this.waitOutOnce(() => this.currentStates(byType)) : new Map<string, ChatInfo>();
    const policy = this.config(); // after the last request
    for (const c of candidates) {
      const fresh = current.get(c.id);
      // Left, or it depends on its state only now (the allow list changed meanwhile) and wasn't looked up.
      if (!fresh && accessDependsOnState(c, policy, folders)) continue;
      const state = fresh ?? c;
      if (checkAccess(state, policy, folders).allowed) out.set(c.id, state);
    }
    return out;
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
    const msgs = raw.map((m) => normalizeMessage(m, { chat, nameOf: this.nameOf }));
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
   */
  async search(
    query: string,
    opts: { chat?: ChatInfo; since?: number; until?: number; limit: number; maxChats?: number },
  ): Promise<{
    results: Map<string, { chat: ChatInfo; msgs: SimpleMsg[]; topicTitles?: Map<number, string> }>;
    more: boolean;
    searched: number;
    allowedChats: number;
    notSearched: ChatInfo[];
    failed: Array<{ chat: ChatInfo; error: string }>;
    /** Chats with matches that Claude may no longer read when the search ends; their matches are left out. */
    withdrawn: number;
    stopped?: string;
  }> {
    let targets: ChatInfo[];
    let allowedChats: number;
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
      targets = allowed.slice(0, opts.maxChats ?? SEARCH_MAX_CHATS);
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
    await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));

    // Keep the newest matches across all chats.
    const all = found.flatMap((f) => f.raw.map((m) => ({ chat: f.chat, m })));
    all.sort((a, b) => b.m.date - a.m.date || b.m.id - a.m.id);
    const kept = all.slice(0, opts.limit);
    const more = found.some((f) => f.more) || all.length > kept.length;
    const results = new Map<string, { chat: ChatInfo; msgs: SimpleMsg[]; topicTitles?: Map<number, string> }>();
    for (const { chat, m } of kept) {
      const entry = results.get(chat.id) ?? { chat, msgs: [] };
      entry.msgs.push(normalizeMessage(m, { chat, nameOf: this.nameOf }));
      results.set(chat.id, entry);
    }
    for (const entry of results.values()) {
      entry.msgs.sort((a, b) => a.date - b.date);
      if (entry.chat.forum) entry.topicTitles = await this.topicTitles(entry.chat, entry.msgs);
    }
    // The last step, after every request: drop matches from chats that Claude may no longer read.
    const still = await this.stillAllowed([...results.values()].map((e) => e.chat));
    let withdrawn = 0;
    for (const id of [...results.keys()]) {
      if (!still.has(id)) {
        results.delete(id);
        withdrawn++;
      }
    }
    if (opts.chat && withdrawn) throw new UserFacingError(withdrawnMessage(opts.chat));
    const failedAt = new Set(failed.map((f) => f.index));
    const notSearched = stopped ? targets.filter((_, i) => !done.has(i) && !failedAt.has(i)) : [];
    return {
      results,
      more,
      searched: done.size,
      allowedChats,
      notSearched,
      failed: failed.map(({ chat, error }) => ({ chat, error })),
      withdrawn,
      stopped,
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
        throw new UserFacingError(
          `The delivery chat "${target.title}" (id ${target.id}) is no longer in the user's chat list. They can choose a chat again in a terminal: ${cliCommand("deliver-to <chat>")}`,
        );
      }
      peer = this.inputOf(chat);
      title = `"${chat.title}"`;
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

  async markRead(chat: ChatInfo): Promise<void> {
    const input = this.inputOf(chat);
    // Without a message id this reads the whole history (max_id 0).
    await this.call((c) => c.markAsRead(input));
    // teleproto's clearMentions without a message only clears mentions, so it is a separate call.
    if (chat.unreadMentions > 0) await this.call((c) => c.markAsRead(input, undefined, { clearMentions: true }));
    this.invalidate();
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
    const muteUntil = seconds === 0 ? 0 : seconds === Number.POSITIVE_INFINITY ? 2147483647 : Math.floor(Date.now() / 1000 + seconds);
    await this.call((c) => c.updateNotifySettings(this.inputOf(chat), { muteUntil }));
    this.invalidate();
  }

  /** Adds chats to a folder (creating it if needed) or removes them. Returns the folder's title. */
  async editFolder(title: string, chats: ChatInfo[], mode: "add" | "remove", create = true): Promise<{ title: string; created: boolean }> {
    const raw = await this.rawFilters();
    // Compared exactly like allow-list folder names, so a look-alike name ("Ｄｉｇｅｓｔ", "My  Digest") finds the
    // existing folder instead of creating a second one that the allow list would also match.
    const wanted = nameKey(title);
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
      // added to the exclude list, so it really leaves the folder.
      const info = (await this.folders()).find((f) => f.id === Number(existing.id));
      const byRule = info ? { ...info, includeIds: new Set<string>(), excludeIds: new Set<string>() } : undefined;
      const stillMatched = byRule ? chats.filter((c) => folderContains(byRule, c)) : [];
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
