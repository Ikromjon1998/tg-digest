import bigInt from "big-integer";
import { Api } from "teleproto";
import { describe, expect, it, vi } from "vitest";
import type { Config } from "../src/config.js";
import { NOW, peers } from "./fake-client.js";
import { setup } from "./helper.js";

const privateAccount = (config: Partial<Config> = {}) => setup({ config: { hide_unreadable: true, ...config } });
const accept = () => ({ action: "accept" as const, content: { confirm: true } });

/** A second account with the same readable chats but no other chats or folders. */
async function onlyVisibleChats() {
  const account = await privateAccount();
  account.fake.dialogs = account.fake.dialogs.filter((d) => ["111", "-100333", "-100666"].includes(d.id));
  account.fake.filters = account.fake.filters.filter((f) => f.id !== 3);
  return account;
}

describe("hide_unreadable", () => {
  it("can be turned on and off without restarting, even with the chat list cached", async () => {
    const { call, store } = await setup();
    expect((await call("list_chats")).text).toContain("Family");
    store.update((c) => {
      c.hide_unreadable = true;
    });
    expect((await call("list_chats")).text).not.toContain("Family");
    store.update((c) => {
      c.hide_unreadable = false;
    });
    expect((await call("list_chats")).text).toContain("Family");
  });

  // Compare whole answers, including totals, hidden-chat counts, links, folder names and page boundaries.
  // The text of a readable message may itself mention another chat ("Bank Bot" in the fake account).
  const reads: [string, Record<string, unknown>, string][] = [
    ["list_chats", {}, "Alex"],
    ["list_chats", { limit: 1, type: "groups" }, "Indie Devs Hub"],
    ["list_chats", { offset: 1, limit: 1 }, "Indie Devs Hub"],
    ["list_folders", {}, "Digest"],
    ["review_chats", { limit: 1 }, "Indie Devs Hub"],
    ["review_chats", { offset: 1, limit: 1, samples: 2 }, "City Jobs Forum"],
    ["get_unread", { include_archived: true }, "call me when you can"],
    ["search_messages", { query: "Kotlin" }, "Kotlin PR"],
  ];
  it.each(reads)("%s %j looks the same as an account without the hidden chats", async (name, args, visible) => {
    const full = await privateAccount();
    const clean = await onlyVisibleChats();

    // Neither adding blocked chats to Digest nor adding visible chats to a private folder exposes them.
    full.fake.filters.find((f) => f.id === 2).includePeers.push(peers.news, peers.bank);
    full.fake.dialogs.find((d) => d.id === "555").unreadCount = 721;
    full.fake.filters.find((f) => f.id === 3).includePeers.push(peers.devs);
    const result = await full.call(name, args);
    expect(result.isError).toBe(false);
    expect(result.text).toContain(visible);
    expect(result).toEqual(await clean.call(name, args));
  });

  it("does not reveal a private folder by filtering for it, even with a readable chat inside", async () => {
    const { call, fake } = await privateAccount();
    fake.filters.find((f) => f.id === 3).includePeers.push(peers.devs);
    const byFolder = await call("list_chats", { folder: "Channels" });
    expect(byFolder.text).not.toMatch(/Indie Devs Hub|Tech News|My Project|Crypto Signals VIP/);
  });

  it("shows individually permitted groups but never channels or bots, even with allow_all", async () => {
    const { call, store } = await privateAccount({ allow: { folders: [], chats: ["-222", "-100444", "555"] } });
    const list = await call("list_chats");
    expect(list.text).toContain("Family");
    expect(list.text).not.toMatch(/Alex|Indie Devs Hub|Tech News|Bank Bot/);
    store.update((c) => {
      c.allow_all = true;
    });
    const expanded = await call("list_chats");
    expect(expanded.text).toContain("Alex");
    expect(expanded.text).not.toMatch(/Tech News|Bank Bot|Crypto Signals VIP|My Project/);
  });

  it("resolves partial names against visible chats and only suggests visible candidates", async () => {
    const { call, fake } = await privateAccount();
    fake.dialogs.find((d) => d.id === "-222").title = "Indie Family";
    const unique = await call("get_messages", { chat: "Indie" });
    expect(unique.text).toContain("Kotlin PR");
    const ambiguous = await call("get_messages", { chat: "i" });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).not.toMatch(/Indie Family|-222|Crypto Signals VIP|-100888|matches [34] chats/);
  });

  it("handles hidden references just like missing ones and never fetches their content", async () => {
    const full = await privateAccount();
    const clean = await onlyVisibleChats();
    const history = vi.spyOn(full.fake, "iterMessages");
    const lookups: [string, Record<string, unknown>][] = [
      ["get_messages", { chat: "-222" }],
      ["get_messages", { chat: "@technews" }],
      ["get_messages", { chat: "https://t.me/bankbot" }],
      ["search_messages", { chat: "Fam", query: "Kotlin" }],
      ["review_chats", { chats: ["-100888"] }],
    ];
    for (const [tool, args] of lookups) {
      const result = await full.call(tool, args);
      expect(result.isError).toBe(true);
      expect(result).toEqual(await clean.call(tool, args));
    }
    expect(history).not.toHaveBeenCalled();
    expect(full.fake.calls.some((c) => /GetFull/.test(c.method))).toBe(false);
  });

  it("does not fill in a hidden channel name on a discussion group's placeholder", async () => {
    const { call, fake } = await privateAccount();
    const channel = new Api.PeerChannel({ channelId: bigInt(444) });
    fake.messages["-100333"]!.push({
      className: "Message",
      id: 120,
      date: NOW - 1800,
      peerId: new Api.PeerChannel({ channelId: bigInt(333) }),
      fromId: channel,
      fwdFrom: { className: "MessageFwdHeader", fromId: channel, date: NOW - 1900 },
      message: "Channel exclusive",
    });
    const result = await call("get_messages", { chat: "-100333" });
    expect(result.text).toContain("Kotlin PR");
    expect(result.text).not.toMatch(/Tech News|technews|-100444|Channel exclusive/);
  });

  it("directs allow requests to the terminal without identifying hidden chats or folders, even with elicitation", async () => {
    const { call, prompts, store } = await setup({ config: { hide_unreadable: true }, elicit: accept });
    const before = store.load().allow;
    for (const args of [{ chats: ["Fam"] }, { folders: ["channels"] }]) {
      const result = await call("allow_chats", args);
      expect(result.text).toMatch(/terminal|tg-digest allow/i);
      expect(result.text).not.toMatch(/Family|-222|Tech News|Crypto Signals VIP/);
    }
    expect(prompts).toEqual([]);
    expect(store.load().allow).toEqual(before);
  });

  it("can narrow access without revealing which hidden references were in the policy", async () => {
    const { call, store } = await privateAccount({ allow: { folders: ["Digest"], chats: ["-222", "-100444"] } });
    const receipt = await call("disallow_chats", { chats: ["Family", "-100444"], folders: ["Digest"] });
    expect(receipt.isError).toBe(false);
    expect(receipt.text).not.toMatch(/Family|-222|Tech News|-100444|Digest/);
    expect(store.load().allow).toEqual({ folders: [], chats: [] });
    expect((await call("list_chats")).text).not.toMatch(/Family|Indie Devs Hub|Alex/);
  });

  it("keeps organizing tools registered but refuses to act on a hidden chat", async () => {
    const { call, client, fake, prompts } = await setup({ config: { hide_unreadable: true, write_tools: true }, elicit: accept });
    const tools = ["mark_read", "archive_chats", "mute_chats", "add_to_folder", "remove_from_folder", "leave_chats"];
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining([...tools, "allow_chats", "disallow_chats"]));
    for (const tool of tools) {
      const result = await call(tool, { chats: ["-222"], ...(tool.endsWith("_folder") ? { folder: "Digest" } : {}) });
      expect(result.text).not.toContain("Family");
    }
    expect(prompts).toEqual([]);
    expect(fake.calls.filter((c) => /markAsRead|EditPeerFolders|updateNotifySettings|updateDialogFilter|LeaveChannel|DeleteChatUser/.test(c.method))).toEqual([]);
    expect((await call("mark_read", { chats: ["Alex"] })).isError).toBe(false);
    expect(fake.calls.find((c) => c.method === "markAsRead")?.args.chat).toBe("111");
  });

  it("does not use a visible chat to edit an unlisted folder", async () => {
    const { call, fake } = await privateAccount({ write_tools: true });
    for (const tool of ["add_to_folder", "remove_from_folder"]) {
      await call(tool, { chats: ["Alex"], folder: "Channels" });
    }
    expect(fake.calls.some((c) => c.method === "updateDialogFilter")).toBe(false);
  });

  it("sends to the owner's destination without disclosing it in the receipt or a later lookup error", async () => {
    const { call, fake, store } = await privateAccount({ delivery: { enabled: true, chat: { id: "-222", title: "Family" } } });
    const sent = await call("send_digest", { text: "Today's digest" });
    expect(sent.isError).toBe(false);
    expect(fake.sent.map((s) => s.chat)).toEqual(["-222"]);
    expect(sent.text).not.toMatch(/Family|-222/);
    store.update((c) => {
      c.delivery.chat = { id: "-999", title: "Old destination" };
    });
    const gone = await call("send_digest", { text: "Another digest" });
    expect(gone.isError).toBe(true);
    expect(gone.text).not.toMatch(/Old destination|-999/);
    expect(fake.sent).toHaveLength(1);
  });
});

describe("privacy changes before an MCP answer", () => {
  it("does not expose a cached group after it falls out of a folder selected by type", async () => {
    const { call, fake } = await privateAccount();
    const folder = fake.filters.find((f) => f.id === 2);
    folder.groups = true;
    folder.excludeArchived = true;
    expect((await call("list_chats")).text).toContain("Family");
    fake.dialogs.find((d) => d.id === "-222").archived = true;
    for (const tool of ["list_chats", "list_folders", "review_chats"]) {
      const { text } = await call(tool);
      expect(text).toContain("Indie Devs Hub");
      expect(text).not.toMatch(/Family|-222/);
    }
  });

  it("hides the name in an error when the chat leaves Digest during a read", async () => {
    const { call, fake } = await privateAccount();
    const iter = fake.iterMessages.bind(fake);
    const read = vi.spyOn(fake, "iterMessages").mockImplementationOnce((...args) => {
      fake.filters.find((f) => f.id === 2).includePeers = [peers.alex, peers.forum];
      return iter(...args);
    });
    const result = await call("get_messages", { chat: "Indie" });
    expect(read).toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(result.text).not.toMatch(/Indie Devs Hub|indiedevs_hub|-100333|Kotlin PR/);
  });

  it("hides names and descriptions when a folder is disallowed during a review without message samples", async () => {
    const { call, fake, store } = await privateAccount();
    const getMessages = fake.getMessages.bind(fake);
    const read = vi.spyOn(fake, "getMessages").mockImplementationOnce(async (...args) => {
      store.update((c) => {
        c.allow.folders = [];
      });
      return getMessages(...args);
    });
    const review = await call("review_chats", { chats: ["-100333"] });
    expect(read).toHaveBeenCalled();
    expect(review.text).not.toMatch(/Indie Devs Hub|indiedevs_hub|-100333|Independent developers|1,200 members/);
  });

  it("does not count a chat removed from Digest while reviewing an earlier page", async () => {
    const { call, fake } = await privateAccount();
    const getMessages = fake.getMessages.bind(fake);
    const read = vi.spyOn(fake, "getMessages").mockImplementationOnce(async (...args) => {
      // The first page (Indie Devs Hub) stays readable, the second (City Jobs Forum) disappears.
      fake.filters.find((f) => f.id === 2).includePeers = [peers.alex, peers.devs];
      return getMessages(...args);
    });
    const review = await call("review_chats", { limit: 1 });
    expect(read).toHaveBeenCalled();
    expect(review.text).not.toMatch(/2 groups|Next page|City Jobs Forum|-100666/);
  });

  it("does not list a chat removed from Digest between two pages of the chat list", async () => {
    const { call, fake } = await privateAccount();
    const first = await call("list_chats", { limit: 1 });
    expect(first.text).toMatch(/^3 chats match \(of 3 total\); 3 of them readable\. This page: 1–1\. Next page: offset 1\. /);
    expect(first.text).toContain("Alex");
    // The order of the pages is remembered, but a page lists only what is visible when it is asked for.
    fake.filters.find((f) => f.id === 2).includePeers = [peers.alex, peers.forum];
    const second = await call("list_chats", { limit: 1, offset: 1 });
    expect(second.text).toMatch(/^2 chats match \(of 2 total\); 2 of them readable\. This page: 2–2\. That was the last page\. /);
    expect(second.text).toContain("City Jobs Forum");
    expect(second.text).not.toMatch(/Indie Devs Hub|indiedevs_hub|-100333/);
  });

  it("hides a revoked folder even if the reviewed chat stays readable by ID", async () => {
    const { call, fake, store } = await privateAccount({ allow: { folders: ["Digest"], chats: ["-100333"] } });
    const getMessages = fake.getMessages.bind(fake);
    const read = vi.spyOn(fake, "getMessages").mockImplementationOnce(async (...args) => {
      store.update((c) => {
        c.allow.folders = [];
      });
      return getMessages(...args);
    });
    const review = await call("review_chats", { chats: ["-100333"] });
    expect(read).toHaveBeenCalled();
    expect(review.text).not.toContain("Digest");
    expect((await call("list_chats")).text).toContain("Indie Devs Hub");
  });

  it("keeps failed and unselected chats out of the unread report after access is revoked", async () => {
    const { call, fake, store } = await privateAccount();
    const read = vi.spyOn(fake, "iterMessages").mockImplementationOnce(() => {
      store.update((c) => {
        c.allow.folders = [];
      });
      throw new Error("Could not load messages");
    });
    const unread = await call("get_unread", { max_chats: 1 });
    expect(read).toHaveBeenCalled();
    expect(unread.text).not.toMatch(/Indie Devs Hub|-100333|Alex|id 111|Also unread|[12] readable chats?/);
  });

  it("does not identify a withdrawn chat in a search with no matches", async () => {
    const { call, fake } = await privateAccount();
    const iter = fake.iterMessages.bind(fake);
    const read = vi.spyOn(fake, "iterMessages").mockImplementationOnce((...args) => {
      fake.filters = fake.filters.filter((f) => f.id !== 2);
      return iter(...args);
    });
    const result = await call("search_messages", { query: "no hits", chat: "Indie" });
    expect(read).toHaveBeenCalled();
    expect(result.text).not.toMatch(/Indie Devs Hub|indiedevs_hub|-100333/);
  });

  it("does not count a chat withdrawn while search loads topic titles", async () => {
    const { call, fake } = await privateAccount();
    const getTopics = fake.getForumTopicsByID.bind(fake);
    const topics = vi.spyOn(fake, "getForumTopicsByID").mockImplementationOnce(async (...args) => {
      fake.filters.find((f) => f.id === 2).includePeers = [peers.alex, peers.devs];
      return getTopics(...args);
    });
    const result = await call("search_messages", { query: "Kotlin" });
    expect(topics).toHaveBeenCalled();
    expect(result.text).toContain("Kotlin PR");
    expect(result.text).not.toMatch(/City Jobs Forum|-100666|Senior Kotlin|3 chats|matches from 1 chat/);
  });

  it("reports a partial search when more than 40 chats are readable", async () => {
    const { call, fake } = await privateAccount({ allow_all: true });
    const group = fake.dialogs.find((d) => d.id === "-222");
    // Four readable chats in the fixture, plus 37 more.
    for (let i = 0; i < 37; i++) {
      const id = bigInt(5000 + i);
      fake.dialogs.push({
        ...group,
        id: `-${id}`,
        title: `Study group ${i}`,
        entity: { className: "Chat", id, title: `Study group ${i}` },
        inputEntity: new Api.InputPeerChat({ chatId: id }),
      });
    }
    const reads = vi.spyOn(fake, "iterMessages");
    const result = await call("search_messages", { query: "no hits" });
    expect(reads).toHaveBeenCalledTimes(40);
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/most recent|incomplete|partial|limited|40 of (the )?41/i);
    expect(result.text).not.toMatch(/40 of (the )?40\b/);
  });

  it("withholds metadata collected before privacy was enabled during a request", async () => {
    const { call, fake, store } = await setup();
    const invoke = fake.invoke.bind(fake);
    const details = vi.spyOn(fake, "invoke").mockImplementationOnce(async (request) => {
      const response = await invoke(request);
      store.update((c) => {
        c.hide_unreadable = true;
      });
      return response;
    });
    const review = await call("review_chats", { chats: ["-222"] });
    expect(details).toHaveBeenCalled();
    expect(review.text).not.toMatch(/Family|-222|5 unread|4 members/);
  });

  it("withholds a named error if privacy was enabled during the call", async () => {
    const { call, fake, store } = await setup();
    vi.spyOn(fake, "getDialogs").mockImplementationOnce(async () => {
      store.update((c) => {
        c.hide_unreadable = true;
      });
      throw new Error("Cannot load Family (id -222)");
    });
    const list = await call("list_chats");
    expect(list.isError).toBe(true);
    expect(list.text).not.toMatch(/Family|-222/);
  });
});
