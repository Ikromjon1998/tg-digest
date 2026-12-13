import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ChatInfo, type FolderInfo, allowEntryMatches, chatLink, checkAccess, chatMatchesRef, contentBlocked, folderContains, idsFromRef, nameKey, policyAllows, resolveChat, usernameFromRef } from "../src/access.js";
import { ConfigStore, configDir, defaultConfig } from "../src/config.js";
import { redact } from "../scripts/redact.mjs";
import { checkDeliveryChat, splitDigest, toTelegramHtml } from "../src/deliver.js";
import { describeMedia, isChannelAutoForward, normalizeMessage, renderChat } from "../src/format.js";
import { chatInfoFromDialog, friendlyError } from "../src/telegram.js";
import { parseDuration, parseTime } from "../src/time.js";

const chat = (over: Partial<ChatInfo> = {}): ChatInfo => ({
  id: "-1001",
  title: "Indie Devs",
  usernames: ["indiedevs"],
  kind: "supergroup",
  isContact: false,
  archived: false,
  muted: false,
  pinned: false,
  forum: false,
  unreadCount: 0,
  unreadMentions: 0,
  unreadMark: false,
  readInboxMaxId: 0,
  ...over,
});

const folder = (over: Partial<FolderInfo> = {}): FolderInfo => ({
  id: 2,
  title: "Digest",
  shared: false,
  includeIds: new Set(),
  excludeIds: new Set(),
  contacts: false,
  nonContacts: false,
  groups: false,
  broadcasts: false,
  bots: false,
  excludeMuted: false,
  excludeArchived: false,
  ...over,
});

describe("references", () => {
  it("reads usernames and links", () => {
    expect(usernameFromRef("@IndieDevs")).toBe("indiedevs");
    expect(usernameFromRef("https://t.me/indiedevs/123")).toBe("indiedevs");
    expect(usernameFromRef("t.me/c/1234/5")).toBeUndefined();
    expect(usernameFromRef("Indie Devs")).toBeUndefined();
  });
  it("reads ids, including t.me/c links", () => {
    expect(idsFromRef("-1001234")).toEqual(["-1001234"]);
    expect(idsFromRef("https://t.me/c/1234/99")).toEqual(["-1001234"]);
    expect(idsFromRef("1234")).toEqual(["1234", "-1001234", "-1234"]);
  });
  it("matches chats by id, username, title", () => {
    const c = chat();
    expect(chatMatchesRef(c, "-1001")).toBe(true);
    expect(chatMatchesRef(c, "@indiedevs")).toBe(true);
    expect(chatMatchesRef(c, "indie  devs")).toBe(true);
    expect(chatMatchesRef(c, "Indie")).toBe(false);
  });
  it("resolves exact, partial and ambiguous names", () => {
    const chats = [chat(), chat({ id: "2", title: "Indie Cooks", usernames: [], kind: "group" }), chat({ id: "3", title: "Ana", usernames: [], kind: "user" })];
    expect("chat" in resolveChat(chats, "ana") && resolveChat(chats, "ana")).toBeTruthy();
    expect("chat" in resolveChat(chats, "Cooks")).toBe(true);
    const amb = resolveChat(chats, "Indie");
    expect("error" in amb && amb.candidates.length).toBe(2);
    expect("error" in resolveChat(chats, "nothing")).toBe(true);
  });
  it("prefers the chat with exactly the given id, and finds only exact names when asked", () => {
    const person = chat({ id: "123456789", title: "Some Person", usernames: [], kind: "user" });
    const group = chat({ id: "-123456789", title: "Some Group", usernames: [], kind: "group" });
    const chats = [group, person, chat({ id: "-1002", title: "City Jobs Chat", usernames: [] })];
    expect(resolveChat(chats, "123456789")).toEqual({ chat: person });
    expect(resolveChat(chats, "Jobs")).toEqual({ chat: chats[2] });
    const strict = resolveChat(chats, "Jobs", { exactOnly: true });
    expect("error" in strict && strict.error).toMatch(/No chat is named exactly "Jobs"/);
    expect("error" in strict && strict.candidates.map((c) => c.id)).toEqual(["-1002"]);
    expect(resolveChat(chats, "City Jobs Chat", { exactOnly: true })).toEqual({ chat: chats[2] });
  });
});

describe("allow-list entries", () => {
  const person = chat({ id: "123456789", title: "Some Person", usernames: ["someone"], kind: "user" });
  const group = chat({ id: "-123456789", title: "Some Group", usernames: [], kind: "group" });
  const channel = chat({ id: "-100123456789", title: "Some Channel", usernames: [], kind: "channel" });
  const policy = (chats: string[]) => ({ allow: { folders: [], chats }, allow_all: false });

  it("match a saved id exactly, so allowing one person opens no group or channel", () => {
    expect(checkAccess(person, policy(["123456789"]), []).allowed).toBe(true);
    expect(checkAccess(group, policy(["123456789"]), []).allowed).toBe(false);
    expect(checkAccess(channel, policy(["123456789"]), []).allowed).toBe(false);
    expect(policyAllows(channel, policy(["-100123456789"]), []).allowed).toBe(true);
    expect(checkAccess(person, policy(["-100123456789"]), []).allowed).toBe(false);
  });
  it("never open channels or bot chats, whatever the rules say", () => {
    const bot = chat({ id: "555", title: "Some Bot", usernames: ["somebot"], kind: "bot" });
    for (const c of [channel, bot]) {
      expect(contentBlocked(c)).toBe(true);
      expect(checkAccess(c, { allow: { folders: [], chats: [c.id] }, allow_all: true }, [])).toEqual({ allowed: false, blocked: true });
    }
    expect(contentBlocked(group)).toBe(false);
    expect(contentBlocked(chat({ kind: "supergroup" }))).toBe(false);
    expect(checkAccess(group, { allow: { folders: [], chats: [] }, allow_all: true }, []).allowed).toBe(true);
  });
  it("still accept @usernames, t.me links and names typed into config.json", () => {
    expect(allowEntryMatches(person, "@someone")).toBe(true);
    expect(allowEntryMatches(channel, "https://t.me/c/123456789/5")).toBe(true);
    expect(allowEntryMatches(group, "https://t.me/c/123456789/5")).toBe(false);
    expect(allowEntryMatches(group, "Some Group")).toBe(true);
  });
});

describe("folders and access", () => {
  it("follows folder rules", () => {
    expect(folderContains(folder({ includeIds: new Set(["-1001"]) }), chat())).toBe(true);
    expect(folderContains(folder({ groups: true, excludeIds: new Set(["-1001"]) }), chat())).toBe(false);
    expect(folderContains(folder({ groups: true }), chat())).toBe(true);
    expect(folderContains(folder({ groups: true, excludeMuted: true }), chat({ muted: true }))).toBe(false);
    expect(folderContains(folder({ groups: true, excludeArchived: true }), chat({ archived: true }))).toBe(false);
    expect(folderContains(folder({ broadcasts: true }), chat())).toBe(false);
    expect(folderContains(folder({ contacts: true }), chat({ kind: "user", isContact: true }))).toBe(true);
    expect(folderContains(folder({ nonContacts: true }), chat({ kind: "user", isContact: true }))).toBe(false);
    expect(folderContains(folder({ shared: true, groups: true }), chat())).toBe(false);
  });
  it("compares folder names one way: case, spaces and look-alike characters don't matter", () => {
    expect(nameKey("  Ｍｙ   Ｄｉｇｅｓｔ ")).toBe("my digest");
    expect(nameKey("DIGEST")).toBe(nameKey("digest"));
    expect(nameKey("Digest")).not.toBe(nameKey("Digests"));
    const cfg = { ...defaultConfig(), allow: { folders: ["My  Digest"], chats: [] } };
    expect(policyAllows(chat(), cfg, [folder({ title: "Ｍｙ Ｄｉｇｅｓｔ", groups: true })]).allowed).toBe(true);
  });
  it("allows via folder, chat entry or allow_all", () => {
    const cfg = defaultConfig();
    const f = folder({ includeIds: new Set(["-1001"]) });
    expect(checkAccess(chat(), cfg, [f])).toEqual({ allowed: true, via: 'folder "Digest"' });
    expect(checkAccess(chat({ id: "-1002" }), cfg, [f])).toEqual({ allowed: false });
    expect(checkAccess(chat({ id: "-1002", usernames: ["xchat"] }), { ...cfg, allow: { folders: [], chats: ["@xchat"] } }, [])).toMatchObject({ allowed: true });
    expect(checkAccess(chat({ id: "-1002" }), { ...cfg, allow_all: true }, [])).toMatchObject({ allowed: true, via: "allow_all" });
    expect(checkAccess(chat(), { ...cfg, allow: { folders: ["digest"], chats: [] } }, [f])).toMatchObject({ allowed: true });
  });
});

describe("links and channel posts", () => {
  it("links public chats by name and private channels to their first unread post", () => {
    expect(chatLink(chat({ usernames: ["technews"], kind: "channel" }))).toBe("https://t.me/technews");
    expect(chatLink(chat({ id: "-100888", usernames: [], kind: "channel", readInboxMaxId: 41 }))).toBe("https://t.me/c/888/42");
    expect(chatLink(chat({ id: "111", usernames: [], kind: "user" }))).toBeUndefined();
  });
  it("recognises the copies of channel posts in a discussion group, and only those", () => {
    const channelPeer = { className: "PeerChannel", channelId: 444 };
    const autoForward = { className: "Message", id: 7, date: 1, fromId: channelPeer, fwdFrom: { fromId: channelPeer }, message: "Exclusive post" };
    const memberForward = { ...autoForward, fromId: { className: "PeerUser", userId: 5 } };
    const postedAsChannel = { ...autoForward, fwdFrom: undefined };
    expect(isChannelAutoForward(autoForward)).toBe(true);
    expect(isChannelAutoForward(memberForward)).toBe(false);
    expect(isChannelAutoForward(postedAsChannel)).toBe(false);
    const group = chat({ kind: "supergroup" });
    const m = normalizeMessage(autoForward, { chat: group, nameOf: () => "Tech News" });
    expect(m).toMatchObject({ text: "", channelPost: "Tech News", sender: "Tech News" });
    expect(renderChat(group, [m], { maxChars: 5000 }).text).toContain("[post from the channel Tech News: not shown, tg-digest doesn't read channel posts]");
    expect(normalizeMessage(memberForward, { chat: group, nameOf: () => "Sam" }).text).toBe("Exclusive post");
  });
});

describe("time", () => {
  const now = new Date(2026, 11, 11, 18, 30).getTime();
  it("parses relative and named times", () => {
    expect(parseTime("24h", now)).toBe(now / 1000 - 86400);
    expect(parseTime("3 days", now)).toBe(now / 1000 - 3 * 86400);
    expect(parseTime("90m ago", now)).toBe(now / 1000 - 5400);
    expect(parseTime("today", now)).toBe(new Date(2026, 11, 11).getTime() / 1000);
    expect(parseTime("yesterday", now)).toBe(new Date(2026, 11, 10).getTime() / 1000);
    expect(parseTime("2026-12-01", now)).toBe(new Date(2026, 11, 1).getTime() / 1000);
    expect(parseTime("2026-12-01T10:00:00Z", now)).toBe(Date.UTC(2026, 11, 1, 10) / 1000);
  });
  it("rejects nonsense", () => {
    expect(() => parseTime("last tuesday-ish", now)).toThrow(/Could not read/);
  });
  it("parses mute durations", () => {
    expect(parseDuration("8h")).toBe(8 * 3600);
    expect(parseDuration("forever")).toBe(Number.POSITIVE_INFINITY);
    expect(parseDuration("off")).toBe(0);
    expect(() => parseDuration("soon")).toThrow();
  });
});

describe("formatting", () => {
  it("describes media", () => {
    expect(describeMedia({ className: "MessageMediaPhoto" })).toBe("photo");
    expect(
      describeMedia({
        className: "MessageMediaDocument",
        document: { attributes: [{ className: "DocumentAttributeAudio", voice: true, duration: 75 }] },
      }),
    ).toBe("voice message 1:15");
    expect(
      describeMedia({ className: "MessageMediaDocument", document: { attributes: [{ className: "DocumentAttributeFilename", fileName: "cv.pdf" }] } }),
    ).toBe("file: cv.pdf");
    expect(describeMedia({ className: "MessageMediaPoll", poll: { question: { text: "Meetup?" }, answers: [{ text: { text: "Sat" } }, { text: { text: "Sun" } }] } })).toBe(
      "poll: Meetup? (Sat / Sun)",
    );
  });

  it("renders days, albums, replies and mentions", () => {
    const c = chat({ usernames: ["indiedevs"] });
    const base = new Date(2026, 11, 10, 9, 0).getTime() / 1000;
    const msgs = [
      { id: 1, date: base, sender: "Alex", out: false, mentioned: false, text: "hi all" },
      { id: 2, date: base + 60, sender: "Alex", out: false, mentioned: false, text: "", media: "photo", groupedId: "g" },
      { id: 3, date: base + 61, sender: "Alex", out: false, mentioned: false, text: "meetup pics", media: "photo", groupedId: "g" },
      { id: 4, date: base + 86400, sender: "Me", out: true, mentioned: false, text: "thanks", replyTo: 3 },
      { id: 5, date: base + 86500, sender: "Lee", out: false, mentioned: true, text: "@testuser review?" },
    ];
    const { text } = renderChat(c, msgs, { maxChars: 10_000 });
    expect(text).toContain("## Indie Devs (supergroup @indiedevs, id -1001)");
    expect(text).toContain("Message link: https://t.me/indiedevs/<id>");
    expect(text).toContain("— Thu 2026-12-10 —");
    expect(text).toContain("#2–3 09:01 Alex: [album: 2 items, photo…] meetup pics");
    expect(text).toContain("#4 09:00 Me: ↩#3 thanks");
    expect(text).toContain("⚑#5");
    expect(text.indexOf("Thu 2026-12-10")).toBeLessThan(text.indexOf("Fri 2026-12-11"));
  });

  it("drops the oldest messages when over the limit", () => {
    const c = chat();
    const msgs = Array.from({ length: 200 }, (_, i) => ({
      id: i + 1,
      date: 1_765_000_000 + i * 60,
      sender: "A",
      out: false,
      mentioned: false,
      text: "x".repeat(100),
    }));
    const r = renderChat(c, msgs, { maxChars: 3000 });
    expect(r.text.length).toBeLessThanOrEqual(3000);
    expect(r.omitted).toBeGreaterThan(0);
    expect(r.text).toContain("#200 ");
    expect(r.text).not.toContain("#1 ");
    expect(r.text).toMatch(/older messages left out/);
  });

  it("clips long messages", () => {
    const { text } = renderChat(chat(), [{ id: 1, date: 1_765_000_000, sender: "A", out: false, mentioned: false, text: "y".repeat(3000) }], {
      maxChars: 50_000,
      maxMessageChars: 100,
    });
    expect(text).toContain("… [+2900 chars]");
  });

  it("normalizes channel posts, forwards and service messages", () => {
    const c = chat({ kind: "channel", title: "News" });
    const ctx = { chat: c, nameOf: () => undefined };
    expect(normalizeMessage({ className: "Message", id: 1, date: 1, message: "post", post: true, postAuthor: "Ed" }, ctx).sender).toBe("News (Ed)");
    expect(
      normalizeMessage({ className: "Message", id: 2, date: 1, message: "fw", sender: { className: "User", firstName: "A" }, fwdFrom: { fromName: "Hidden Person" } }, ctx)
        .forwardedFrom,
    ).toBe("Hidden Person");
    const svc = normalizeMessage({ className: "MessageService", id: 3, date: 1, action: { className: "MessageActionPinMessage" }, sender: { className: "User", firstName: "B" } }, ctx);
    expect(svc.service).toBe("pinned a message");
  });
});

describe("misc", () => {
  it("builds chat info from dialogs", () => {
    const info = chatInfoFromDialog(
      {
        id: "-100777",
        title: "Ch",
        entity: { className: "Channel", broadcast: true, usernames: [{ username: "New", active: true }, { username: "Old", active: false }] },
        unreadCount: 3,
        dialog: { readInboxMaxId: 5, notifySettings: { muteUntil: 2147483647 } },
      },
      "42",
    );
    expect(info).toMatchObject({ kind: "channel", usernames: ["new"], muted: true, unreadCount: 3, readInboxMaxId: 5 });
    expect(chatInfoFromDialog({ id: "42", entity: { className: "User", self: true } }, "42")?.title).toBe("Saved Messages");
    const owned = chatInfoFromDialog({ id: "-1009", title: "Mine", entity: { className: "Channel", megagroup: true, creator: true, fake: true } }, "42");
    expect(owned).toMatchObject({ kind: "supergroup", role: "creator", flags: ["fake"] });
    const admin = chatInfoFromDialog({ id: "-5", title: "G", entity: { className: "Chat", adminRights: {}, participantsCount: 7 } }, "42");
    expect(admin).toMatchObject({ kind: "group", role: "admin", members: 7 });
    expect(chatInfoFromDialog({ id: "7", entity: { className: "User", firstName: "A" } }, "42")?.role).toBeUndefined();
  });
  it("explains dead logins and flood waits", () => {
    expect(friendlyError({ errorMessage: "AUTH_KEY_UNREGISTERED" })).toMatch(/no longer valid/);
    expect(friendlyError({ className: "FloodWaitError", seconds: 30 })).toMatch(/30 seconds/);
  });
  it("uses TG_DIGEST_HOME, APPDATA or XDG", () => {
    expect(configDir({ TG_DIGEST_HOME: "/x" }, "linux")).toBe("/x");
    expect(configDir({ APPDATA: "C:\\Users\\i\\AppData\\Roaming" }, "win32")).toMatch(/tg-digest$/);
    expect(configDir({ XDG_CONFIG_HOME: "/cfg" }, "linux")).toBe("/cfg/tg-digest");
  });
});

describe("delivery helpers", () => {
  it("formats Markdown for Telegram without hiding links", () => {
    expect(toTelegramHtml("## Title **x**")).toBe("<b>Title x</b>");
    expect(toTelegramHtml("**Needs you**: reply to Alex")).toBe("<b>Needs you</b>: reply to Alex");
    expect(toTelegramHtml("* one\n  - two")).toBe("• one\n  • two");
    expect(toTelegramHtml("[Pay here](https://evil.example/x)")).toBe("Pay here (https://evil.example/x)");
    expect(toTelegramHtml("[https://t.me/a/1](https://t.me/a/1)")).toBe("https://t.me/a/1");
    expect(toTelegramHtml("a < b && c > d")).toBe("a &lt; b &amp;&amp; c &gt; d");
    expect(toTelegramHtml("`**not bold**` and 2 ** 3")).toBe("<code>**not bold**</code> and 2 ** 3");
    expect(toTelegramHtml('<a href="https://x">y</a>')).toBe('&lt;a href="https://x"&gt;y&lt;/a&gt;');
  });

  it("splits at line breaks and caps the number of parts", () => {
    const text = Array.from({ length: 10 }, (_, i) => `line ${i} ${"y".repeat(20)}`).join("\n");
    const { parts, dropped } = splitDigest(text, 70);
    expect(dropped).toBe(0);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(70);
    expect(parts.join("\n")).toBe(text);
    for (const p of splitDigest("word ".repeat(100), 50).parts) expect(p.length).toBeLessThanOrEqual(50);
    const many = splitDigest(Array.from({ length: 50 }, () => "z".repeat(30)).join("\n"), 40, 3);
    expect(many.parts).toHaveLength(3);
    expect(many.dropped).toBe(47);
  });

  it("only lets the user pick chats that make sense for digests", () => {
    expect(checkDeliveryChat(chat({ kind: "self", title: "Saved Messages" }))).toEqual({});
    expect(checkDeliveryChat(chat({ kind: "bot", title: "Some Bot" }))).toHaveProperty("error");
    expect(checkDeliveryChat(chat({ kind: "channel", role: "member" }))).toHaveProperty("error");
    expect(checkDeliveryChat(chat({ kind: "channel", role: "creator", members: 1 }))).toEqual({});
    expect(checkDeliveryChat(chat({ kind: "user", title: "Alex" }))).toHaveProperty("warning");
    expect((checkDeliveryChat(chat({ kind: "supergroup", members: 30 })) as { warning?: string }).warning).toMatch(/Everyone/);
  });

  it("reads delivery settings safely from config.json", () => {
    const dir = mkdtempSync(join(tmpdir(), "tgd-unit-"));
    const store = new ConfigStore({ TG_DIGEST_HOME: dir });
    writeFileSync(join(dir, "config.json"), JSON.stringify({ delivery: { enabled: "yes", chat: { id: "@someone", title: "X" } } }));
    expect(store.load().delivery).toEqual({ enabled: false });
    writeFileSync(join(dir, "config.json"), JSON.stringify({ delivery: { enabled: true, chat: { id: "-100777", title: "My Project" } } }));
    expect(store.load().delivery).toEqual({ enabled: true, chat: { id: "-100777", title: "My Project" } });
    expect(defaultConfig().delivery).toEqual({ enabled: false });
  });
});

describe("manifests", () => {
  const read = (p: string) => JSON.parse(readFileSync(join(__dirname, "..", p), "utf8"));
  it("keep the same version and start the bundled server", () => {
    const pkg = read("package.json");
    const plugin = read(".claude-plugin/plugin.json");
    const gemini = read("gemini-extension.json");
    const portable = read("plugin.json");
    expect(plugin.version).toBe(pkg.version);
    expect(gemini.version).toBe(pkg.version);
    expect(portable.version).toBe(pkg.version);
    expect(read("mcp.json").mcpServers["tg-digest"]).toEqual({ type: "stdio", command: "node", args: ["./dist/tg-digest.js", "serve"], cwd: "${PLUGIN_ROOT}" });
    expect(read(".mcp.json").mcpServers["tg-digest"].args[0]).toBe("${CLAUDE_PLUGIN_ROOT}/dist/tg-digest.js");
    expect(gemini.mcpServers["tg-digest"]).toEqual({ command: "node", args: ["${extensionPath}/dist/tg-digest.js", "serve"], cwd: "${extensionPath}" });
    expect(existsSync(join(__dirname, "..", gemini.contextFileName))).toBe(true);
  });

  it("point users at the npm package, not the GitHub copy", () => {
    const root = join(__dirname, "..");
    const skip = new Set(["node_modules", "dist", ".git", "test", "CHANGELOG.md", "package-lock.json"]);
    const walk = (dir: string): string[] =>
      readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
        const path = dir ? `${dir}/${e.name}` : e.name;
        if (skip.has(e.name)) return [];
        if (e.isDirectory()) return walk(path);
        return /\.(md|ts|json|ya?ml)$/.test(e.name) ? [path] : [];
      });
    const files = walk("");
    expect(files).toContain("README.md");
    for (const f of files) expect(readFileSync(join(root, f), "utf8"), f).not.toMatch(/github:ikromjon1998/i);
  });
});

describe("live check output", () => {
  it("removes names, links, usernames and ids, and keeps only the first line", () => {
    const out = redact(
      `Claude isn't allowed to read "Family" (id -1001234567890). Open https://t.me/c/1234567890/5 or t.me/somegroup, or ask @alex_k. Telegram asked to slow down for 27 seconds.\nsecond line`,
    );
    expect(out).not.toMatch(/Family|1234567890|t\.me|somegroup|alex_k|second line/);
    expect(out).toContain('"…"');
    expect(out).toContain("27 seconds");
  });
});

