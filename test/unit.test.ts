import { describe, expect, it } from "vitest";
import { type ChatInfo, type FolderInfo, checkAccess, chatMatchesRef, folderContains, idsFromRef, resolveChat, usernameFromRef } from "../src/access.js";
import { configDir, defaultConfig } from "../src/config.js";
import { describeMedia, normalizeMessage, renderChat } from "../src/format.js";
import { chatInfoFromDialog, friendlyError } from "../src/telegram.js";
import { parseDuration, parseTime } from "../src/time.js";

const chat = (over: Partial<ChatInfo> = {}): ChatInfo => ({
  id: "-1001",
  title: "Uzbek Devs",
  usernames: ["uzdevs"],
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
    expect(usernameFromRef("@UzDevs")).toBe("uzdevs");
    expect(usernameFromRef("https://t.me/uzdevs/123")).toBe("uzdevs");
    expect(usernameFromRef("t.me/c/1234/5")).toBeUndefined();
    expect(usernameFromRef("Uzbek Devs")).toBeUndefined();
  });
  it("reads ids, including t.me/c links", () => {
    expect(idsFromRef("-1001234")).toEqual(["-1001234"]);
    expect(idsFromRef("https://t.me/c/1234/99")).toEqual(["-1001234"]);
    expect(idsFromRef("1234")).toEqual(["1234", "-1001234", "-1234"]);
  });
  it("matches chats by id, username, title", () => {
    const c = chat();
    expect(chatMatchesRef(c, "-1001")).toBe(true);
    expect(chatMatchesRef(c, "@uzdevs")).toBe(true);
    expect(chatMatchesRef(c, "uzbek  devs")).toBe(true);
    expect(chatMatchesRef(c, "Uzbek")).toBe(false);
  });
  it("resolves exact, partial and ambiguous names", () => {
    const chats = [chat(), chat({ id: "2", title: "Uzbek Cooks", usernames: [], kind: "group" }), chat({ id: "3", title: "Mom", usernames: [], kind: "user" })];
    expect("chat" in resolveChat(chats, "mom") && resolveChat(chats, "mom")).toBeTruthy();
    expect("chat" in resolveChat(chats, "Cooks")).toBe(true);
    const amb = resolveChat(chats, "Uzbek");
    expect("error" in amb && amb.candidates.length).toBe(2);
    expect("error" in resolveChat(chats, "nothing")).toBe(true);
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
    const c = chat({ usernames: ["uzdevs"] });
    const base = new Date(2026, 11, 10, 9, 0).getTime() / 1000;
    const msgs = [
      { id: 1, date: base, sender: "Akmal", out: false, mentioned: false, text: "hi all" },
      { id: 2, date: base + 60, sender: "Akmal", out: false, mentioned: false, text: "", media: "photo", groupedId: "g" },
      { id: 3, date: base + 61, sender: "Akmal", out: false, mentioned: false, text: "meetup pics", media: "photo", groupedId: "g" },
      { id: 4, date: base + 86400, sender: "Me", out: true, mentioned: false, text: "thanks", replyTo: 3 },
      { id: 5, date: base + 86500, sender: "Bekzod", out: false, mentioned: true, text: "@ikrom review?" },
    ];
    const { text } = renderChat(c, msgs, { maxChars: 10_000 });
    expect(text).toContain("## Uzbek Devs (supergroup @uzdevs, id -1001)");
    expect(text).toContain("Message link: https://t.me/uzdevs/<id>");
    expect(text).toContain("— Thu 2026-12-10 —");
    expect(text).toContain("#2–3 09:01 Akmal: [album: 2 items, photo…] meetup pics");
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
