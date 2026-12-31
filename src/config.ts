import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { languageTag } from "./language.js";

/**
 * The settings, as one object. On disk they are in two files: config.json, and settings.json for the ones that
 * versions before 0.8.0 don't know (LATER). Everything except the API credentials is safe to edit by hand.
 */
export interface Config {
  /** From https://my.telegram.org → API development tools. */
  api_id?: number;
  api_hash?: string;
  /** Which chats the assistant may read. */
  allow: {
    /** Telegram chat folders (by name). Every chat in these folders is readable. */
    folders: string[];
    /** Individual chats: numeric id, @username, t.me link, or exact title. */
    chats: string[];
  };
  /** Let Claude read every chat. Off by default. */
  allow_all: boolean;
  /** Limit the MCP directory, reviews and organizing tools to readable chats. */
  hide_unreadable: boolean;
  /** Register the tools that change things (mark read, archive, mute, folders). Off by default. */
  write_tools: boolean;
  /** Upper bound for the text one tool call returns. */
  max_output_chars: number;
  /**
   * The language the assistant is asked to write in, as a code such as "ru" or "pt-BR". Chosen in the terminal.
   * Absent: the assistant writes in the language the user writes in.
   */
  language?: string;
  /**
   * Sending digests to Telegram (the send_digest tool). Off by default. The chat is chosen here, in the
   * terminal, and never by the AI.
   */
  delivery: {
    enabled: boolean;
    /** Marked id and title of the delivery chat. Absent means the user's own Saved Messages. */
    chat?: { id: string; title: string };
  };
  /**
   * The account owner's agreement that Telegram data may be sent to the AI assistant tg-digest is used with.
   * Recorded by `login` or `consent`; without it the MCP server shares nothing.
   */
  consent?: { version: number; accepted_at: string };
}

/**
 * Bump when the disclosure changes materially, so everyone is asked again.
 * 2: adds the "as is" terms, the user's responsibilities and a link to DISCLAIMER.md.
 * 3: says plainly that Telegram's AI terms may cover what tg-digest does, and what Telegram can do about it;
 *    channel posts and bot chats are never read.
 */
export const CONSENT_VERSION = 3;

export const DISCLAIMER_URL = "https://github.com/Ikromjon1998/tg-digest/blob/main/DISCLAIMER.md";

export function hasConsent(cfg: Config): boolean {
  return Boolean(cfg.consent && cfg.consent.version >= CONSENT_VERSION);
}

/** The owner agreed once, but to an older version of the notice. */
export function consentOutdated(cfg: Config): boolean {
  return Boolean(cfg.consent) && !hasConsent(cfg);
}

export function consentText(): string {
  return `tg-digest connects your Telegram account to the AI assistant you use it with
(Claude by Anthropic, or another app that supports MCP).

What is shared. When you ask the assistant about Telegram, tg-digest sends it:
  • the names, types and unread counts of your chats,
  • the text of messages in the chats you allowed, including what other people wrote,
  • chat descriptions and member counts when you review chats.
Channel posts and bot chats are never read, even if you allow them.
The assistant's provider processes this under its own terms and privacy policy
(for Claude: https://www.anthropic.com/legal/privacy). tg-digest has no server of its
own: it sends nothing anywhere else and stores nothing except your settings and
login on this computer.

Telegram's terms and AI. Section 1.5 of Telegram's API terms and its Content
Licensing terms prohibit using Telegram data for AI, including deploying AI
models, not only training them. Read literally, that can cover what tg-digest
does: it gives your messages to an AI model. Telegram has not said whether it
does. If Telegram treats it as a breach, it can notify the account responsible
for the app and cut off its API access after 10 days, and it bans accounts that
misuse the API. A local model keeps your messages on this computer, but the
terms read the same.

Your responsibility. tg-digest is free, unofficial software, provided "as is",
without warranty (MIT License). You use it at your own risk and are responsible for:
  • deciding whether to accept the risk above, and following Telegram's terms.
    Turn off training on your chats in your AI app: Claude: "Help Improve
    Claude"; ChatGPT and Codex: "Improve the model for everyone"; Gemini CLI:
    /privacy. Local models need nothing.
  • other people's messages: use tg-digest for your own reading. For work chats or
    anything beyond personal use, data-protection law (GDPR) may apply to you.
  • the actions you approve, such as leaving chats.
Details: ${DISCLAIMER_URL}

You can withdraw this at any time with: tg-digest consent --revoke`;
}

export const DEFAULT_FOLDER = "Digest";

export function defaultConfig(): Config {
  return {
    allow: { folders: [DEFAULT_FOLDER], chats: [] },
    allow_all: false,
    hide_unreadable: false,
    write_tools: false,
    max_output_chars: 50_000,
    delivery: { enabled: false },
  };
}

/**
 * The settings that versions before 0.8.0 don't know. Such a version writes config.json anew from the settings it
 * does know whenever it saves one, so these would be gone from there: privacy would be off without a word as soon as
 * an app that still runs an older tg-digest allowed a chat. They are kept in a file of their own, settings.json,
 * which those versions never touch. A setting added later belongs there too.
 */
const LATER = ["hide_unreadable", "language"] as const;

/** Where config.json, settings.json and session.txt live. */
export function configDir(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  if (env.TG_DIGEST_HOME) return env.TG_DIGEST_HOME;
  if (platform === "win32") return join(env.APPDATA || join(homedir(), "AppData", "Roaming"), "tg-digest");
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "tg-digest");
}

function normalize(raw: unknown): Config {
  const base = defaultConfig();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const allow = (r.allow && typeof r.allow === "object" ? r.allow : {}) as Record<string, unknown>;
  const strings = (v: unknown, fallback: string[]): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : fallback;
  const apiId = typeof r.api_id === "string" ? Number.parseInt(r.api_id, 10) : r.api_id;
  return {
    api_id: typeof apiId === "number" && Number.isFinite(apiId) && apiId > 0 ? apiId : undefined,
    api_hash: typeof r.api_hash === "string" && r.api_hash.trim() ? r.api_hash.trim() : undefined,
    allow: {
      folders: strings(allow.folders, base.allow.folders),
      chats: strings(allow.chats, base.allow.chats),
    },
    allow_all: r.allow_all === true,
    hide_unreadable: r.hide_unreadable === true,
    write_tools: r.write_tools === true,
    max_output_chars:
      typeof r.max_output_chars === "number" && r.max_output_chars >= 2_000 ? Math.floor(r.max_output_chars) : base.max_output_chars,
    language: languageTag(r.language),
    delivery: normalizeDelivery(r.delivery),
    consent: normalizeConsent(r.consent),
  };
}

function normalizeDelivery(v: unknown): Config["delivery"] {
  const d = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const c = (d.chat && typeof d.chat === "object" ? d.chat : {}) as Record<string, unknown>;
  const chat =
    typeof c.id === "string" && /^-?\d+$/.test(c.id.trim())
      ? { id: c.id.trim(), title: typeof c.title === "string" && c.title.trim() ? c.title.trim() : c.id.trim() }
      : undefined;
  return chat ? { enabled: d.enabled === true, chat } : { enabled: d.enabled === true };
}

function normalizeConsent(v: unknown): Config["consent"] {
  if (!v || typeof v !== "object") return undefined;
  const c = v as Record<string, unknown>;
  if (typeof c.version !== "number" || typeof c.accepted_at !== "string") return undefined;
  return { version: c.version, accepted_at: c.accepted_at };
}

/** Reads and writes config.json, settings.json and session.txt, keeping them private to the current user. */
export class ConfigStore {
  readonly dir: string;
  readonly configPath: string;
  /** See LATER. */
  readonly settingsPath: string;
  readonly sessionPath: string;

  /** The privacy switch as the last load() found it, and how many times a load() found it changed. */
  private privacySeen?: boolean;
  private privacyTurns = 0;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {
    this.dir = configDir(env);
    this.configPath = join(this.dir, "config.json");
    this.settingsPath = join(this.dir, "settings.json");
    this.sessionPath = join(this.dir, "session.txt");
  }

  /** Config with TG_API_ID / TG_API_HASH environment overrides applied. */
  load(): Config {
    const cfg = this.loadStored();
    const envId = this.env.TG_API_ID ? Number.parseInt(this.env.TG_API_ID, 10) : undefined;
    if (envId && Number.isFinite(envId)) cfg.api_id = envId;
    if (this.env.TG_API_HASH) cfg.api_hash = this.env.TG_API_HASH.trim();
    if (this.privacySeen !== undefined && this.privacySeen !== cfg.hide_unreadable) this.privacyTurns++;
    this.privacySeen = cfg.hide_unreadable;
    return cfg;
  }

  /**
   * How many times this process read the privacy switch and found it changed since its read before. A tool call
   * compares this at its start and at its end: the owner can switch privacy off and on again while a call runs,
   * and the call may have read its rules in between. The switch alone looks the same at both ends then.
   */
  get privacyChanges(): number {
    return this.privacyTurns;
  }

  /**
   * Config exactly as stored on disk (no environment overrides), for editing.
   *
   * Both files count. Privacy is on when either says so: a file that can't say it any more (an older version wrote
   * config.json anew) never switches it off, and neither does a line someone added to config.json by hand, where
   * the setting used to be. The language is the one in settings.json, or else the one in config.json. A save moves
   * both to settings.json.
   */
  loadStored(): Config {
    const main = this.parse(this.configPath);
    const cfg = main === undefined ? defaultConfig() : normalize(main);
    const later = this.later();
    if (later.hide_unreadable === true) cfg.hide_unreadable = true;
    cfg.language = languageTag(later.language) ?? cfg.language;
    return cfg;
  }

  /**
   * settings.json first: if the second file is never written (a crash, a full disk), privacy is as it was asked for
   * or still on, never off by accident. What a later version keeps in settings.json stays there.
   */
  save(cfg: Config): void {
    this.ensureDir();
    const main: Record<string, unknown> = { ...cfg };
    const later: Record<string, unknown> = this.later();
    for (const key of LATER) {
      later[key] = cfg[key];
      delete main[key];
    }
    // No second file for someone who uses neither setting.
    if (existsSync(this.settingsPath) || cfg.hide_unreadable || cfg.language) writePrivate(this.settingsPath, JSON.stringify(later, null, 2) + "\n");
    writePrivate(this.configPath, JSON.stringify(main, null, 2) + "\n");
  }

  /** What a file holds, or undefined when there is none. A file that can't be read is an error: it is never taken for an empty one. */
  private parse(path: string): unknown {
    if (!existsSync(path)) return undefined;
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      throw new Error(`Could not read ${path}: ${(err as Error).message}. Fix or delete the file.`);
    }
  }

  /** settings.json as it is, with whatever a later version keeps there. Privacy is in it: a file that isn't a list of settings is an error. */
  private later(): Record<string, unknown> {
    const raw = this.parse(this.settingsPath);
    if (raw === undefined) return {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`Could not read ${this.settingsPath}: it has to hold settings in braces, like config.json. Fix or delete the file.`);
    return { ...(raw as Record<string, unknown>) };
  }

  update(change: (cfg: Config) => void): Config {
    const cfg = this.loadStored();
    change(cfg);
    this.save(cfg);
    return cfg;
  }

  loadSession(): string {
    if (this.env.TG_SESSION) return this.env.TG_SESSION.trim();
    if (!existsSync(this.sessionPath)) return "";
    return readFileSync(this.sessionPath, "utf8").trim();
  }

  saveSession(session: string): void {
    this.ensureDir();
    writePrivate(this.sessionPath, session.trim() + "\n");
  }

  deleteSession(): void {
    rmSync(this.sessionPath, { force: true });
  }

  private ensureDir(): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.dir, 0o700);
    } catch {
      /* not supported on this platform */
    }
  }
}

/** Writes a file readable only by its owner, via a temp file so a crash never leaves half a file. */
function writePrivate(path: string, content: string): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  try {
    chmodSync(tmp, 0o600);
  } catch {
    /* not supported on this platform */
  }
  renameSync(tmp, path);
}
