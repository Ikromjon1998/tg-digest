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
import { languageName, languageReadings } from "./language.js";
import { changePermissions, deliveryTarget, permissionsView, terminalText } from "./permissions.js";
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
  status                   Who is logged in and which chats your AI assistant may read
  language <code>|auto     The language your assistant is asked to write in: a code such as ru, en or pt-BR,
                           or the language's name. auto (the default) is the language you write to it

Choose what your assistant may read (confirm expanded access in an interactive terminal)
  permissions [text]       See each chat's visibility and why. Filter by title, @username or signed id
  privacy on|off           Hide chats the assistant can't read, including names and unread counts (off by default)
  chats [text]             List chats with ids; add --unread or --readable to filter
  folders                  List your Telegram folders
  allow <chat>...          Allow chats: id, @username, t.me link or exact name (channel posts
                           and bot chats are never read)
  allow --folder <name>... Allow chats and groups in these Telegram folders (default: "${DEFAULT_FOLDER}")
  disallow <chat>...       Remove chats (or --folder <name>...) from the allow list
  allow-all on|off         Allow all chats except channels and bots (off by default)
  write-tools on|off       Tools that change Telegram: mark read, archive, mute, folders, leave chats
                           (off by default)
  config                   Show the settings file and allow list

Send digests to Telegram (off by default)
  delivery on|off          Let your AI assistant send digests, only to the chat you choose here
  deliver-to me|<chat>     Choose the chat and enable delivery. me = your Saved Messages (the default)

  serve                    Run the MCP server on stdio (your AI app starts this itself)
  help | version

Settings and login are stored in ${store.dir}`;
}

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve, reject) => {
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
    const closed = () => reject(new UserFacingError("Input closed before confirmation."));
    rl.once("close", closed);
    rl.question(question, (answer) => {
      rl.off("close", closed);
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

const terminal = { interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY), ask };

function requireTty(what: string): void {
  if (!terminal.interactive) {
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
    console.log("Withdrawn. tg-digest stops sharing with your AI assistant immediately.");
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
      console.log(terminalText(`Already logged in as ${me.firstName ?? ""} ${me.lastName ?? ""}`.trim() + (me.username ? ` (@${me.username})` : "") + "."));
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
      password: (hint) => ask(`Two-step verification password${hint ? ` (hint: ${terminalText(hint)})` : ""}: `, true),
      emailAddress: () => ask("Telegram asks for a login email address: "),
      emailVerification: (opts) => ask(`Code sent to ${terminalText(opts.emailPattern ?? "your email")}: `),
      onError: async (err) => {
        errors++;
        console.error(`  ${terminalText(friendlyError(err))}`);
        return errors >= 5;
      },
    });
    const session = client.session.save();
    if (typeof session !== "string" || !session) throw new UserFacingError("Login did not complete.");
    store.saveSession(session);
    const me = await client.getMe();
    console.log(`\nLogged in as ${terminalText([me.firstName, me.lastName].filter(Boolean).join(" "))}${me.username ? ` (@${terminalText(me.username)})` : ""}.`);
    console.log(`Saved in ${store.sessionPath} (only your user can read it).`);
    console.log(`In Telegram this login appears under Settings → Devices as "tg-digest (Claude)"; ending it there logs tg-digest out.

Next, choose what your AI assistant may read. Either:
  • in Telegram, create a folder named "${terminalText(cfg.allow.folders[0] ?? DEFAULT_FOLDER)}" and add the chats and groups you want summarized, or
  • run ${cliCommand('allow "Chat name"')} (see ${cliCommand("chats")} for names and ids).
Check the result with ${cliCommand("permissions")}.`);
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
  console.log(terminalText(`Login:    ${[me.firstName, me.lastName].filter(Boolean).join(" ")}${me.username ? ` (@${me.username})` : ""}`));
  const chats = await svc.chats(true);
  const folders = await svc.folders(true);
  const readable = chats.filter((c) => checkAccess(c, cfg, folders).allowed);
  console.log(`Chats:    ${chats.length} total, ${hasConsent(cfg) ? readable.length : 0} readable by the assistant`);
  console.log(`Privacy:  ${cfg.hide_unreadable ? "on (hide unreadable chats)" : "off (show metadata for unreadable chats)"}`);
  console.log(`Allowed:  ${cfg.allow_all ? "all except channels and bots" : terminalText(describeAllowList(cfg.allow))}`);
  const missing = cfg.allow.folders.filter((f) => !folders.some((x) => nameKey(x.title) === nameKey(f)));
  if (missing.length) {
    console.log(`          Folder${missing.length > 1 ? "s" : ""} not found in Telegram: ${missing.map((m) => `"${terminalText(m)}"`).join(", ")}`);
  }
  // Names are compared ignoring case, spacing and look-alike characters, so say when that matches several folders.
  const doubled = cfg.allow.folders.filter((f) => folders.filter((x) => nameKey(x.title) === nameKey(f)).length > 1);
  if (doubled.length) {
    console.log(`          More than one Telegram folder matches ${doubled.map((m) => `"${terminalText(m)}"`).join(", ")}. The rule covers all of them.`);
  }
  console.log(`Writes:   ${cfg.write_tools ? "on (mark read, archive, mute, folders, leave chats)" : "off"}`);
  console.log(`Delivery: ${cfg.delivery.enabled ? `on, digests go to ${deliveryTarget(cfg)}` : "off"}`);
  console.log(`Language: ${cfg.language ? `${languageName(cfg.language)} (${cfg.language})` : "auto (the language you write to your assistant)"}`);
  const consentState = hasConsent(cfg)
    ? `given on ${cfg.consent!.accepted_at.slice(0, 10)}`
    : consentOutdated(cfg)
      ? `the notice changed since you agreed, so your AI assistant can't read anything until you accept it again. Run: ${cliCommand("consent")}`
      : `not given, so your AI assistant can't read anything yet. Run: ${cliCommand("consent")}`;
  console.log(`Consent:  ${terminalText(consentState)}`);
  console.log(`See the rules for each chat with: ${cliCommand("permissions")}`);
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
      terminalText(`${access.allowed ? "✓" : " "} ${c.id.padEnd(15)} ${c.kind.padEnd(10)} ${String(c.unreadCount || "").padStart(5)}  ${c.title}${
        c.usernames[0] ? ` @${c.usernames[0]}` : ""
      }${inFolders.length ? `  [${inFolders.join(", ")}]` : ""}`),
    );
    shown++;
  }
  console.log(`\n${shown} chat${shown === 1 ? "" : "s"}. ✓ = reading permitted by the rules, subject to consent. Columns: id, type, unread, name [folders].`);
}

async function listFolders(svc: TelegramService): Promise<void> {
  const cfg = store.load();
  const folders = await svc.folders(true);
  const chats = await svc.chats(true);
  if (!folders.length) console.log("You have no chat folders in Telegram.");
  for (const f of folders) {
    const n = chats.filter((c) => foldersOf(c, [f]).length).length;
    const allowed = cfg.allow.folders.some((x) => nameKey(x) === nameKey(f.title));
    console.log(`${allowed ? "✓" : " "} ${terminalText(f.title)}  (${n} chat${n === 1 ? "" : "s"}${f.shared ? ", shared" : ""})`);
  }
  console.log(`\n✓ = on the allow list. Allow a folder with: ${cliCommand('allow --folder "Name"')}`);
}

async function allow(svc: TelegramService, args: string[], add: boolean): Promise<void> {
  const folderMode = args[0] === "--folder";
  const refs = (folderMode ? args.slice(1) : args).map((a) => a.trim()).filter(Boolean);
  if (!refs.length) throw new UserFacingError(`Name at least one ${folderMode ? "folder" : "chat"}.`);
  if (folderMode) {
    await changePermissions(store, terminal, (c) => {
      for (const name of refs) {
        const has = c.allow.folders.some((x) => nameKey(x) === nameKey(name));
        if (add && !has) c.allow.folders.push(name);
        if (!add) c.allow.folders = c.allow.folders.filter((x) => nameKey(x) !== nameKey(name));
      }
    });
    console.log(`${add ? "Allowed" : "Removed"} folder${refs.length > 1 ? "s" : ""}: ${refs.map((r) => `"${terminalText(r)}"`).join(", ")}`);
    return;
  }
  let chats: ChatInfo[] = [];
  try {
    chats = await svc.chats(true);
  } catch (err) {
    if (add && !refs.every((r) => idsFromRef(r).length || usernameFromRef(r))) throw err;
    console.log(add ? "(The chat list is unavailable. Check these ids or usernames carefully.)" : "(The chat list is unavailable. Removing exact matches.)");
  }
  if (add) {
    const entries = new Map<string, string>();
    for (const ref of refs) {
      if (!chats.length) {
        entries.set(ref, ref);
        continue;
      }
      const res = resolveChat(chats, ref);
      if ("error" in res) {
        const list = res.candidates.map((c) => `  - ${terminalText(describeChat(c))}`).join("\n");
        throw new UserFacingError(list ? `${terminalText(res.error)}\n${list}` : terminalText(res.error));
      }
      if (contentBlocked(res.chat)) {
        console.log(`Skipped ${terminalText(describeChat(res.chat))}: ${BLOCKED_REASON}`);
        continue;
      }
      entries.set(res.chat.id, describeChat(res.chat));
    }
    await changePermissions(store, terminal, (c) => {
      for (const entry of entries.keys()) if (!c.allow.chats.includes(entry)) c.allow.chats.push(entry);
    }, { chatLabels: entries });
    for (const label of entries.values()) console.log(`Allowed: ${terminalText(label)}`);
    return;
  }
  store.update((c) => {
    for (const ref of refs) {
      const target = chats.find((ch) => ch.id === ref) ?? chats.find((ch) => chatMatchesRef(ch, ref));
      const before = c.allow.chats.length;
      c.allow.chats = c.allow.chats.filter(
        (entry) => nameKey(entry) !== nameKey(ref) && !(target && allowEntryMatches(target, entry)),
      );
      console.log(terminalText(before === c.allow.chats.length ? `Not on the list: ${ref}` : `Removed: ${target ? describeChat(target) : ref}`));
    }
  });
}

async function toggle(key: "allow_all" | "write_tools" | "hide_unreadable", value: string | undefined): Promise<void> {
  if (value !== "on" && value !== "off") throw new UserFacingError(`Use "on" or "off".`);
  await changePermissions(store, terminal, (c) => {
    c[key] = value === "on";
  });
  const label = { allow_all: "Reading all chats except channels and bots", write_tools: "Tools that change Telegram", hide_unreadable: "Hide unreadable chats" };
  console.log(`${label[key]}: ${value}.`);
  if (key === "write_tools" && value === "on") console.log(RESTART);
  // An app that runs an older tg-digest reads the same settings and has never heard of this one.
  if (key === "hide_unreadable" && value === "on") {
    console.log("This works in apps that run tg-digest 0.8.0 or later. An app that still runs an older version shows chat names as before: update tg-digest in every app you use it with.");
  }
}

const RESTART = "Restart your AI app (or reconnect the tg-digest MCP server) for this to take effect.";

async function delivery(value: string | undefined): Promise<void> {
  if (value !== "on" && value !== "off") throw new UserFacingError(`Use "on" or "off".`);
  const cfg = await changePermissions(store, terminal, (c) => {
    c.delivery.enabled = value === "on";
  });
  console.log(
    value === "on"
      ? `Sending digests: on. Your AI assistant can send digests only to ${deliveryTarget(cfg)}. Choose another chat with: ${cliCommand("deliver-to <chat>")}`
      : "Sending digests: off.",
  );
  if (cfg.delivery.enabled) console.log(RESTART);
}

async function deliverTo(svc: TelegramService, args: string[]): Promise<void> {
  const ref = args.join(" ").trim();
  if (!ref) throw new UserFacingError(`Name a chat (id, @username, t.me link or name), or "me" for your Saved Messages.`);
  let target: Config["delivery"]["chat"];
  let deliveryWarning: string | undefined;
  if (!/^(me|self|saved( messages)?)$/i.test(ref)) {
    const chat = await svc.resolveAny(ref).catch((err) => {
      throw new UserFacingError(terminalText(friendlyError(err)));
    });
    const check = checkDeliveryChat(chat);
    if ("error" in check) throw new UserFacingError(`Digests can't go to "${terminalText(chat.title)}": ${check.error}`);
    deliveryWarning = check.warning;
    if (chat.kind !== "self") target = { id: chat.id, title: chat.title };
  }
  const cfg = await changePermissions(store, terminal, (c) => {
    c.delivery = target ? { enabled: true, chat: target } : { enabled: true };
  }, { deliveryWarning });
  console.log(`Digests go to ${deliveryTarget(cfg)}. Sending digests: on.`);
  console.log(RESTART);
}

/** Shows or sets the language the assistant is asked to write in. Only a code is saved, never what was typed. */
function language(args: string[]): void {
  const typed = args.join(" ").trim();
  const auto = typed.toLowerCase() === "auto";
  const found = typed && !auto ? languageReadings(typed) : [];
  // A word that is the code of one language and the name of another: the person chooses, by code.
  if (found.length > 1) {
    throw new UserFacingError(
      `"${terminalText(typed)}" can mean ${found.map((c) => `${languageName(c)} (${c})`).join(" or ")}. Nothing was changed. ` +
        `Choose one by its code: ${found.map((c) => cliCommand(`language ${c}`)).join(" or ")}`,
    );
  }
  const code = found[0];
  if (typed && !auto && !code) {
    throw new UserFacingError(
      `"${terminalText(typed)}" isn't a language tg-digest knows. Use a code such as ru, en, de, uz or pt-BR, or the language's name in English or in the language itself. ` +
        `For the language you write in, use: ${cliCommand("language auto")}`,
    );
  }
  if (typed) {
    store.update((c) => {
      if (code) c.language = code;
      else delete c.language;
    });
  }
  const saved = typed ? code : store.loadStored().language;
  console.log(
    saved
      ? `Language: ${languageName(saved)} (${saved}). Your assistant is asked to write to you in ${languageName(saved)}, whatever language you write in, starting with its next request. Back to the default: ${cliCommand("language auto")}`
      : `Language: auto. Your assistant writes in the language you write to it. To choose one: ${cliCommand("language <code>")}, with a code such as ru, en, de, uz or pt-BR.`,
  );
}

function showConfig(): void {
  const stored = store.loadStored();
  const safe = { ...stored, api_hash: stored.api_hash ? `${stored.api_hash.slice(0, 4)}…` : undefined };
  // Two files hold the settings, shown here as one list: see ConfigStore.
  console.log(
    `Settings file: ${store.configPath}\n               ${store.settingsPath} (privacy mode and the language)\nLogin file:    ${store.sessionPath}${store.loadSession() ? "" : " (none)"}\n`,
  );
  // Saved names (the delivery chat, folders) come from Telegram. Escaped line by line, so the layout stays.
  console.log(JSON.stringify(safe, null, 2).split("\n").map(terminalText).join("\n"));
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
      case "permissions": {
        const chats = await svc.chats(true);
        const folders = await svc.folders(true);
        console.log(permissionsView(store.load(), chats, folders, args.join(" ")));
        break;
      }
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
        await toggle("allow_all", args[0]);
        break;
      case "write-tools":
        await toggle("write_tools", args[0]);
        break;
      case "privacy":
        await toggle("hide_unreadable", args[0]);
        break;
      case "delivery":
        await delivery(args[0]);
        break;
      case "deliver-to":
        await deliverTo(svc, args);
        break;
      case "language":
        language(args);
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

