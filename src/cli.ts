import { createInterface } from "node:readline";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  BLOCKED_REASON,
  type ChatInfo,
  allowEntryMatches,
  chatMatchesRef,
  checkAccess,
  contentBlocked,
  describeChat,
  foldersOf,
  idsFromRef,
  nameKey,
  resolveChat,
  usernameFromRef,
} from "./access.js";
import { CONSENT_VERSION, type Config, ConfigStore, DEFAULT_FOLDER, consentOutdated, consentText, hasConsent } from "./config.js";
import { checkDeliveryChat } from "./deliver.js";
import {
  CONNECT_TIMEOUT_MS,
  TelegramService,
  UNREACHABLE,
  UserFacingError,
  cliCommand,
  createTelegramClient,
  friendlyError,
  withTimeout,
} from "./telegram.js";
import { createMcpServer } from "./tools.js";
import { VERSION } from "./version.js";

const store = new ConfigStore();

function help(): string {
  return `tg-digest ${VERSION}: an unofficial Telegram client for Claude and other AI apps that
support MCP. It uses the Telegram API with your own api_id and runs only on this computer.

Usage: ${cliCommand("<command>")}

Setup
  login [--force]          Log in to Telegram (api_id/api_hash from https://my.telegram.org, phone, code);
                           --force logs in again even if a login exists
  consent [--revoke]       Read and accept (or withdraw) the notice about sharing data with your AI assistant
  logout                   End this login in Telegram and delete the saved session
  status                   Who is logged in and which chats Claude may read

Choose what Claude may read (names and unread counts are always visible, message text is not)
  chats [text]             List chats with ids; add --unread or --readable to filter
  folders                  List your Telegram folders
  allow <chat>...          Allow chats: id, @username, t.me link or exact name (channel posts
                           and bot chats are never read)
  allow --folder <name>... Allow every chat in these Telegram folders (default: "${DEFAULT_FOLDER}")
  disallow <chat>...       Remove chats (or --folder <name>...) from the allow list
  allow-all on|off         Allow every chat and group (off by default)
  write-tools on|off       Tools that change Telegram: mark read, archive, mute, folders (off by default)
  config                   Show the settings file and allow list

Send digests to Telegram (off by default)
  delivery on|off          Let Claude send digests, only to the chat you choose here
  deliver-to me|<chat>     Choose that chat: me = your Saved Messages (the default)

  serve                    Run the MCP server on stdio (Claude starts this itself)
  help | version

Settings and login are stored in ${store.dir}`;
}

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      let promptShown = false;
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
        if (!promptShown) {
          process.stdout.write(s);
          promptShown = true;
        }
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

function requireTty(what: string): void {
  if (!process.stdin.isTTY) {
    throw new UserFacingError(`${what} needs an interactive terminal. Open a terminal and run: ${cliCommand(what)}`);
  }
}

/** Shows the data notice and records the owner's agreement. Returns false if they don't agree. */
async function askConsent(): Promise<boolean> {
  console.log(`${consentText()}\n`);
  const answer = (await ask('Type "yes" to agree: ')).toLowerCase();
  if (answer !== "yes" && answer !== "y") return false;
  store.update((c) => {
    c.consent = { version: CONSENT_VERSION, accepted_at: new Date().toISOString() };
  });
  console.log("Thanks, your agreement is saved.\n");
  return true;
}

async function consent(args: string[]): Promise<void> {
  if (args.includes("--revoke")) {
    store.update((c) => {
      c.consent = undefined;
    });
    console.log("Withdrawn. tg-digest now shares nothing with your AI assistant. Restart Claude or reconnect tg-digest (/mcp) to apply.");
    console.log(`To also end the Telegram login, run: ${cliCommand("logout")}`);
    return;
  }
  requireTty("consent");
  const cfg = store.loadStored();
  if (hasConsent(cfg)) console.log(`(You agreed on ${cfg.consent!.accepted_at.slice(0, 10)}. Here is the notice again.)\n`);
  else if (consentOutdated(cfg)) {
    console.log(`(You agreed to an earlier version on ${cfg.consent!.accepted_at.slice(0, 10)}. The notice has changed since then.)\n`);
  }
  if (!(await askConsent())) console.log("Not agreed. tg-digest won't share anything with your AI assistant.");
}

async function login(force: boolean): Promise<void> {
  requireTty("login");
  if (!hasConsent(store.loadStored())) {
    if (!(await askConsent())) {
      throw new UserFacingError("Not logged in: tg-digest only works with your agreement to share the data described above with your AI assistant.");
    }
  }
  const stored = store.loadStored();
  let cfg = store.load();
  if (store.loadSession() && !force) {
    const svc = new TelegramService(store, undefined, { requireConsent: false });
    try {
      const me = await svc.me();
      console.log(`Already logged in as ${me.firstName ?? ""} ${me.lastName ?? ""}`.trim() + (me.username ? ` (@${me.username})` : "") + ".");
      console.log(`To switch accounts run: ${cliCommand("logout")}, then log in again.`);
      return;
    } catch {
      console.log("The saved login no longer works; starting a new one.");
    } finally {
      await svc.close();
    }
  }

  if (!cfg.api_id || !cfg.api_hash) {
    console.log(`tg-digest talks to Telegram with your own API key (an api_id and api_hash).
Get them once at https://my.telegram.org → "API development tools" → create an app
(any name, e.g. "tg-digest personal"; platform "Desktop"). They stay on this computer.
`);
    const idText = await ask("api_id: ");
    const apiId = Number.parseInt(idText, 10);
    if (!Number.isFinite(apiId) || apiId <= 0) throw new UserFacingError("api_id must be a number.");
    const apiHash = await ask("api_hash: ");
    if (!/^[0-9a-f]{32}$/i.test(apiHash)) throw new UserFacingError("api_hash should be 32 characters (0-9, a-f).");
    stored.api_id = apiId;
    stored.api_hash = apiHash;
    store.save(stored);
    cfg = store.load();
  }

  const client = createTelegramClient("", cfg.api_id!, cfg.api_hash!);
  let errors = 0;
  try {
    console.log("Connecting to Telegram…");
    await withTimeout(client.connect(), CONNECT_TIMEOUT_MS, UNREACHABLE).catch((err: Error) => {
      throw new UserFacingError(err.message === UNREACHABLE ? UNREACHABLE : friendlyError(err));
    });
    await client.start({
      phoneNumber: () => ask("Phone number, international format (e.g. +49 151 23456789): "),
      phoneCode: (viaApp) => ask(viaApp ? "Login code (sent to your Telegram app): " : "Login code (sent by SMS): "),
      password: (hint) => ask(`Two-step verification password${hint ? ` (hint: ${hint})` : ""}: `, true),
      emailAddress: () => ask("Telegram asks for a login email address: "),
      emailVerification: (opts) => ask(`Code sent to ${opts.emailPattern ?? "your email"}: `),
      onError: async (err) => {
        errors++;
        console.error(`  ${friendlyError(err)}`);
        return errors >= 5;
      },
    });
    const session = client.session.save();
    if (typeof session !== "string" || !session) throw new UserFacingError("Login did not complete.");
    store.saveSession(session);
    const me = await client.getMe();
    console.log(`\nLogged in as ${[me.firstName, me.lastName].filter(Boolean).join(" ")}${me.username ? ` (@${me.username})` : ""}.`);
    console.log(`Saved in ${store.sessionPath} (only your user can read it).`);
    console.log(`In Telegram this login appears under Settings → Devices as "tg-digest (Claude)"; ending it there logs tg-digest out.

Next, choose what Claude may read. Either:
  • in Telegram, create a folder named "${cfg.allow.folders[0] ?? DEFAULT_FOLDER}" and add the chats, groups and channels you want summarized, or
  • run ${cliCommand('allow "Chat name"')}  (see ${cliCommand("chats")} for names and ids), or
  • just ask Claude to allow a chat.`);
  } finally {
    await withTimeout(client.destroy(), 5_000, "close").catch(() => undefined);
  }
}

async function logout(): Promise<void> {
  if (!store.loadSession()) {
    console.log("Not logged in.");
    return;
  }
  const cfg = store.load();
  let endedInTelegram = false;
  if (cfg.api_id && cfg.api_hash) {
    const client = createTelegramClient(store.loadSession(), cfg.api_id, cfg.api_hash);
    try {
      await withTimeout(
        (async () => {
          await client.connect();
          await client.logOut();
        })(),
        CONNECT_TIMEOUT_MS,
        UNREACHABLE,
      );
      endedInTelegram = true;
    } catch {
      // Reported below.
    } finally {
      await withTimeout(client.destroy(), 5_000, "close").catch(() => undefined);
    }
  }
  store.deleteSession();
  console.log(
    endedInTelegram
      ? "Logged out. The login is ended in Telegram and the session file is deleted."
      : 'The session file is deleted, but tg-digest couldn\'t reach Telegram to end the login there. Remove "tg-digest (Claude)" under Telegram → Settings → Devices.',
  );
}

async function status(svc: TelegramService): Promise<void> {
  const cfg = store.load();
  console.log(`tg-digest ${VERSION}`);
  console.log(`Settings: ${store.configPath}`);
  console.log(`API key:  ${cfg.api_id && cfg.api_hash ? `api_id ${cfg.api_id}` : "not set (run login)"}`);
  if (!store.loadSession()) {
    console.log(`Login:    not logged in. Run: ${cliCommand("login")}`);
    return;
  }
  const me = await svc.me();
  console.log(`Login:    ${[me.firstName, me.lastName].filter(Boolean).join(" ")}${me.username ? ` (@${me.username})` : ""}`);
  const chats = await svc.chats(true);
  const folders = await svc.folders(true);
  const readable = chats.filter((c) => checkAccess(c, cfg, folders).allowed);
  console.log(`Chats:    ${chats.length} total, ${readable.length} readable by Claude`);
  console.log(`Allowed:  ${cfg.allow_all ? "ALL chats (allow_all is on)" : describeAllowList(cfg.allow)}`);
  const missing = cfg.allow.folders.filter((f) => !folders.some((x) => nameKey(x.title) === nameKey(f)));
  if (missing.length) {
    console.log(`          Folder${missing.length > 1 ? "s" : ""} not found in Telegram: ${missing.map((m) => `"${m}"`).join(", ")}`);
  }
  // Names are compared ignoring case, spacing and look-alike characters, so say when that matches several folders.
  const doubled = cfg.allow.folders.filter((f) => folders.filter((x) => nameKey(x.title) === nameKey(f)).length > 1);
  if (doubled.length) {
    console.log(`          More than one Telegram folder matches ${doubled.map((m) => `"${m}"`).join(", ")}; Claude may read the chats in each of them.`);
  }
  console.log(`Writes:   ${cfg.write_tools ? "on (mark read, archive, mute, folders, leave chats)" : "off"}`);
  console.log(`Delivery: ${cfg.delivery.enabled ? `on, digests go to ${deliveryTarget(cfg)}` : "off"}`);
  const consentState = hasConsent(cfg)
    ? `given on ${cfg.consent!.accepted_at.slice(0, 10)}`
    : consentOutdated(cfg)
      ? `the notice changed since you agreed, so Claude can't read anything until you accept it again. Run: ${cliCommand("consent")}`
      : `not given, so Claude can't read anything yet. Run: ${cliCommand("consent")}`;
  console.log(`Consent:  ${consentState}`);
}

function describeAllowList(allow: { folders: string[]; chats: string[] }): string {
  const parts = [];
  if (allow.folders.length) parts.push(`folders ${allow.folders.map((f) => `"${f}"`).join(", ")}`);
  if (allow.chats.length) parts.push(`${allow.chats.length} chat${allow.chats.length === 1 ? "" : "s"}`);
  return parts.join(" + ") || "nothing yet";
}

async function listChats(svc: TelegramService, args: string[]): Promise<void> {
  const unreadOnly = args.includes("--unread");
  const readableOnly = args.includes("--readable");
  const query = args.filter((a) => !a.startsWith("--")).join(" ").toLowerCase();
  const cfg = store.load();
  const chats = await svc.chats(true);
  const folders = await svc.folders(true);
  let shown = 0;
  for (const c of chats) {
    if (unreadOnly && !c.unreadCount) continue;
    if (query && !c.title.toLowerCase().includes(query) && !c.usernames.some((u) => u.includes(query))) continue;
    const access = checkAccess(c, cfg, folders);
    if (readableOnly && !access.allowed) continue;
    const inFolders = foldersOf(c, folders);
    console.log(
      `${access.allowed ? "✓" : " "} ${c.id.padEnd(15)} ${c.kind.padEnd(10)} ${String(c.unreadCount || "").padStart(5)}  ${c.title}${
        c.usernames[0] ? ` @${c.usernames[0]}` : ""
      }${inFolders.length ? `  [${inFolders.join(", ")}]` : ""}`,
    );
    shown++;
  }
  console.log(`\n${shown} chat${shown === 1 ? "" : "s"}. ✓ = Claude may read messages. Columns: id, type, unread, name [folders].`);
}

async function listFolders(svc: TelegramService): Promise<void> {
  const cfg = store.load();
  const folders = await svc.folders(true);
  const chats = await svc.chats(true);
  if (!folders.length) console.log("You have no chat folders in Telegram.");
  for (const f of folders) {
    const n = chats.filter((c) => foldersOf(c, [f]).length).length;
    const allowed = cfg.allow.folders.some((x) => nameKey(x) === nameKey(f.title));
    console.log(`${allowed ? "✓" : " "} ${f.title}  (${n} chat${n === 1 ? "" : "s"}${f.shared ? ", shared" : ""})`);
  }
  console.log(`\n✓ = on the allow list. Allow a folder with: ${cliCommand('allow --folder "Name"')}`);
}

async function allow(svc: TelegramService, args: string[], add: boolean): Promise<void> {
  const folderMode = args[0] === "--folder";
  const refs = (folderMode ? args.slice(1) : args).map((a) => a.trim()).filter(Boolean);
  if (!refs.length) throw new UserFacingError(`Name at least one ${folderMode ? "folder" : "chat"}.`);
  if (folderMode) {
    store.update((c) => {
      for (const name of refs) {
        const has = c.allow.folders.some((x) => nameKey(x) === nameKey(name));
        if (add && !has) c.allow.folders.push(name);
        if (!add) c.allow.folders = c.allow.folders.filter((x) => nameKey(x) !== nameKey(name));
      }
    });
    console.log(`${add ? "Allowed" : "Removed"} folder${refs.length > 1 ? "s" : ""}: ${refs.map((r) => `"${r}"`).join(", ")}`);
    return;
  }
  let chats: ChatInfo[] = [];
  try {
    chats = await svc.chats(true);
  } catch (err) {
    if (add && !refs.every((r) => idsFromRef(r).length || usernameFromRef(r))) throw err;
    console.log(add ? "(Not logged in, so names can't be checked; saving the ids/usernames as given.)" : "(Not logged in; removing entries that match exactly.)");
  }
  if (add) {
    const entries: Array<{ entry: string; label: string }> = [];
    for (const ref of refs) {
      if (!chats.length) {
        entries.push({ entry: ref, label: ref });
        continue;
      }
      const res = resolveChat(chats, ref);
      if ("error" in res) {
        const list = res.candidates.map((c) => `  - ${describeChat(c)}`).join("\n");
        throw new UserFacingError(list ? `${res.error}\n${list}` : res.error);
      }
      if (contentBlocked(res.chat)) {
        console.log(`Skipped ${describeChat(res.chat)}: ${BLOCKED_REASON}`);
        continue;
      }
      entries.push({ entry: res.chat.id, label: describeChat(res.chat) });
    }
    store.update((c) => {
      for (const { entry } of entries) if (!c.allow.chats.includes(entry)) c.allow.chats.push(entry);
    });
    for (const { label } of entries) console.log(`Allowed: ${label}`);
    return;
  }
  store.update((c) => {
    for (const ref of refs) {
      const target = chats.find((ch) => ch.id === ref) ?? chats.find((ch) => chatMatchesRef(ch, ref));
      const before = c.allow.chats.length;
      c.allow.chats = c.allow.chats.filter(
        (entry) => nameKey(entry) !== nameKey(ref) && !(target && allowEntryMatches(target, entry)),
      );
      console.log(before === c.allow.chats.length ? `Not on the list: ${ref}` : `Removed: ${target ? describeChat(target) : ref}`);
    }
  });
}

function toggle(key: "allow_all" | "write_tools", value: string | undefined): void {
  if (value !== "on" && value !== "off") throw new UserFacingError(`Use "on" or "off".`);
  store.update((c) => {
    c[key] = value === "on";
  });
  const label = key === "allow_all" ? "Reading every chat" : "Tools that change Telegram";
  console.log(`${label}: ${value}. Restart Claude (or reconnect the tg-digest MCP server) for this to take effect.`);
}

const RESTART = "Restart Claude (or reconnect the tg-digest MCP server) for this to take effect.";

const deliveryTarget = (cfg: Config) => (cfg.delivery.chat ? `"${cfg.delivery.chat.title}"` : "your Saved Messages");

function delivery(value: string | undefined): void {
  if (value !== "on" && value !== "off") throw new UserFacingError(`Use "on" or "off".`);
  const cfg = store.update((c) => {
    c.delivery.enabled = value === "on";
  });
  console.log(
    value === "on"
      ? `Sending digests: on. Claude can send digests only to ${deliveryTarget(cfg)}. Choose another chat with: ${cliCommand("deliver-to <chat>")}`
      : "Sending digests: off.",
  );
  console.log(RESTART);
}

async function deliverTo(svc: TelegramService, args: string[]): Promise<void> {
  const ref = args.join(" ").trim();
  if (!ref) throw new UserFacingError(`Name a chat (id, @username, t.me link or name), or "me" for your Saved Messages.`);
  let target: { id: string; title: string } | undefined;
  if (!/^(me|self|saved( messages)?)$/i.test(ref)) {
    const chat = await svc.resolveAny(ref);
    const check = checkDeliveryChat(chat);
    if ("error" in check) throw new UserFacingError(`Digests can't go to "${chat.title}": ${check.error}`);
    if (check.warning) {
      requireTty(`deliver-to ${ref}`);
      console.log(check.warning);
      const answer = (await ask('Send digests there? Type "yes" to confirm: ')).toLowerCase();
      if (answer !== "yes" && answer !== "y") {
        console.log("Nothing changed.");
        return;
      }
    }
    if (chat.kind !== "self") target = { id: chat.id, title: chat.title };
  }
  const cfg = store.update((c) => {
    c.delivery = target ? { enabled: true, chat: target } : { enabled: true };
  });
  console.log(`Digests go to ${deliveryTarget(cfg)}. Sending digests: on.`);
  console.log(RESTART);
}

function showConfig(): void {
  const stored = store.loadStored();
  const safe = { ...stored, api_hash: stored.api_hash ? `${stored.api_hash.slice(0, 4)}…` : undefined };
  console.log(`Settings file: ${store.configPath}\nLogin file:    ${store.sessionPath}${store.loadSession() ? "" : " (none)"}\n`);
  console.log(JSON.stringify(safe, null, 2));
}

async function serve(): Promise<void> {
  // stdout carries the MCP protocol; anything else printed there would corrupt it.
  const toStderr = (...a: unknown[]) => console.error(...a);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;
  console.warn = toStderr;

  const svc = new TelegramService(store);
  const handle = serveStdio(() => createMcpServer(svc, store), {
    onerror: (err) => console.error(`[tg-digest] ${err.message}`),
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await handle.close().catch(() => undefined);
    await svc.close();
    process.exit(0);
  };
  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...args] = argv;
  if (!cmd) {
    if (process.stdin.isTTY) {
      console.log(help());
      return 0;
    }
    await serve();
    return -1;
  }
  if (cmd === "serve") {
    await serve();
    return -1;
  }
  if (cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(help());
    return 0;
  }
  if (cmd === "version" || cmd === "--version" || cmd === "-v") {
    console.log(VERSION);
    return 0;
  }
  // The CLI shows data only on this computer, so it doesn't need the AI-sharing consent.
  const svc = new TelegramService(store, undefined, { requireConsent: false });
  try {
    switch (cmd) {
      case "login":
        await login(args.includes("--force"));
        break;
      case "logout":
        await logout();
        break;
      case "consent":
        await consent(args);
        break;
      case "status":
        await status(svc);
        break;
      case "chats":
        await listChats(svc, args);
        break;
      case "folders":
        await listFolders(svc);
        break;
      case "allow":
        await allow(svc, args, true);
        break;
      case "disallow":
        await allow(svc, args, false);
        break;
      case "allow-all":
        toggle("allow_all", args[0]);
        break;
      case "write-tools":
        toggle("write_tools", args[0]);
        break;
      case "delivery":
        delivery(args[0]);
        break;
      case "deliver-to":
        await deliverTo(svc, args);
        break;
      case "config":
        showConfig();
        break;
      default:
        console.error(`Unknown command "${cmd}".\n\n${help()}`);
        return 2;
    }
    return 0;
  } catch (err) {
    console.error(err instanceof UserFacingError ? err.message : `Error: ${friendlyError(err)}`);
    return 1;
  } finally {
    await svc.close();
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);

