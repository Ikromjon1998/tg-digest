// Confirmations on the 2026-07-28 protocol, over a real stdio connection to the server on the fake account.
// The in-memory connection of test/helper.ts speaks only the older protocol, where the client says once, at the
// handshake, what it can show. On 2026-07-28 it says so with every request, and only serveStdio() speaks it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { build } from "esbuild";
import { beforeAll, describe, expect, it } from "vitest";

/* eslint-disable @typescript-eslint/no-explicit-any */

const server = join(mkdtempSync(join(tmpdir(), "tgd-fake-server-")), "fake-server.cjs");

beforeAll(async () => {
  await build({ entryPoints: [join(__dirname, "fake-server.ts")], bundle: true, platform: "node", target: "node20", format: "cjs", outfile: server, logLevel: "silent" });
}, 60_000);

type Answer = { action: "accept" | "decline" | "cancel"; content?: { confirm: boolean } };
const yes: Answer = { action: "accept", content: { confirm: true } };

/**
 * The fake account with rules of its own for the Digest folder, and with chats that are muted or archived.
 * `config`: settings of the server other than the organizing tools, which are on in every test here.
 */
type Account = { folder?: Record<string, unknown>; states?: Record<string, { muted?: number | "forever"; archived?: boolean }>; config?: Record<string, unknown> };

/**
 * A client like an assistant's app. `answer`: what the person answers; leave out for an app that can't show a question.
 * `byHand`: the app doesn't answer questions by itself, so a test can send any answer it likes with `send`.
 * `titles`: other names for some chats of the fake account, by id.
 */
async function connect(mode: "legacy" | "auto", answer?: Answer, byHand = false, titles: Record<string, string> = {}, account: Account = {}) {
  const clock = join(mkdtempSync(join(tmpdir(), "tgd-clock-")), "ahead");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [server],
    env: {
      PATH: process.env.PATH ?? "",
      TGD_FAKE_CONFIG: JSON.stringify({ write_tools: true, ...account.config }),
      TGD_FAKE_CLOCK: clock,
      TGD_FAKE_TITLES: JSON.stringify(titles),
      TGD_FAKE_FOLDER: JSON.stringify(account.folder ?? null),
      TGD_FAKE_STATES: JSON.stringify(account.states ?? {}),
    },
    stderr: "pipe",
  });
  const prompts: string[] = [];
  const client = new Client(
    { name: "modern-test", version: "1.0.0" },
    { ...(answer ? { capabilities: { elicitation: { form: {} } } } : {}), versionNegotiation: { mode }, ...(byHand ? { inputRequired: { autoFulfill: false } } : {}) },
  );
  if (answer) {
    client.setRequestHandler("elicitation/create", async (request: any) => {
      prompts.push(request.params.message);
      return answer;
    });
  }
  await client.connect(transport);
  let log = "";
  const report = new Promise<{ calls: string[]; allowed: string[] }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no report from the server: ${log}`)), 10_000);
    transport.stderr?.on("data", (chunk) => {
      log += String(chunk);
      const line = log.split("\n").find((l) => l.startsWith("REPORT "));
      if (!line) return;
      clearTimeout(timer);
      resolve(JSON.parse(line.slice("REPORT ".length)));
    });
  });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r: any = await client.callTool({ name, arguments: args });
    return (r.content as any[]).map((c) => c.text).join("\n");
  };
  /**
   * One call as it goes over the wire, with the answers and the ticket the app chooses to send along. Returns the
   * tool's answer as text, or the question the server wants answered first.
   */
  const send = async (name: string, args: Record<string, unknown>, answers?: Record<string, Answer>, ticket?: string) => {
    const r: any = await client.callTool({ name, arguments: args, ...(answers ? { inputResponses: answers } : {}), ...(ticket === undefined ? {} : { requestState: ticket }) } as any, {
      allowInputRequired: true,
    });
    if (r.resultType !== "input_required") return { text: (r.content as any[]).map((c) => c.text).join("\n") };
    const [key, request] = Object.entries(r.inputRequests as Record<string, any>)[0]!;
    return { question: { key, message: request.params.message as string, ticket: r.requestState as string } };
  };
  /** Moves the server's clock forward. */
  const later = (minutes: number) => writeFileSync(clock, String(minutes * 60_000));
  /** Hangs up and returns what the server did in Telegram and what it saved. */
  const done = async () => {
    await client.close();
    return report;
  };
  return { client, prompts, call, send, later, done };
}

describe("confirmation on the 2026-07-28 protocol", () => {
  it("asks the person before leaving a chat, and leaves it after a yes", async () => {
    const app = await connect("auto", yes);
    expect(app.client.getProtocolEra()).toBe("modern");
    expect(app.client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
    expect(await app.call("leave_chats", { chats: ["Crypto Signals VIP"] })).toMatch(/^Left 1: Crypto Signals VIP\./);
    expect(app.prompts).toEqual(["Leave 1 Telegram chat: Crypto Signals VIP?"]);
    expect((await app.done()).calls).toContain("channels.LeaveChannel");
  }, 30_000);

  it.each<[string, Answer]>([
    ["declines", { action: "decline" }],
    ["cancels", { action: "cancel" }],
    ["leaves the box unticked", { action: "accept", content: { confirm: false } }],
  ])("leaves nothing and allows nothing when the person %s", async (_what, answer) => {
    const app = await connect("auto", answer);
    expect(app.client.getProtocolEra()).toBe("modern");
    expect(await app.call("leave_chats", { chats: ["Crypto Signals VIP"] })).toMatch(/^Nothing was left: /);
    expect(await app.call("allow_chats", { chats: ["Family"] })).toMatch(/^Nothing was allowed: /);
    expect(app.prompts).toEqual(["Leave 1 Telegram chat: Crypto Signals VIP?", 'Let your AI assistant read the messages in "Family"?']);
    const after = await app.done();
    expect(after.calls).not.toContain("channels.LeaveChannel");
    expect(after.allowed).toEqual([]);
  }, 30_000);

  it("widens the allow list after a yes", async () => {
    const app = await connect("auto", yes);
    expect(await app.call("allow_chats", { chats: ["Family"] })).toMatch(/^Allowed: chat Family \[group, id -222\]/);
    expect(app.prompts).toEqual(['Let your AI assistant read the messages in "Family"?']);
    expect((await app.done()).allowed).toEqual(["-222"]);
  }, 30_000);

  it("sends widening to the terminal when the app can't show a question", async () => {
    const app = await connect("auto");
    expect(app.client.getProtocolEra()).toBe("modern");
    expect(await app.call("allow_chats", { chats: ["Family"] })).toMatch(/^Nothing was allowed: this app can't show tg-digest's own confirmation.* allow -222/);
    expect((await app.done()).allowed).toEqual([]);
  }, 30_000);

  it("asks the same way on the older protocol over stdio", async () => {
    const app = await connect("legacy", yes);
    expect(app.client.getProtocolEra()).toBe("legacy");
    expect(await app.call("leave_chats", { chats: ["Crypto Signals VIP"] })).toMatch(/^Left 1: Crypto Signals VIP\./);
    expect(await app.call("allow_chats", { chats: ["Family"] })).toMatch(/^Allowed: chat Family/);
    expect(app.prompts).toEqual(["Leave 1 Telegram chat: Crypto Signals VIP?", 'Let your AI assistant read the messages in "Family"?']);
    const after = await app.done();
    expect(after.calls).toContain("channels.LeaveChannel");
    expect(after.allowed).toEqual(["-222"]);
  }, 30_000);
});

describe("an answer counts only for the question it was given to", () => {
  const family = { chats: ["Family"] };
  const ASK_FAMILY = 'Let your AI assistant read the messages in "Family"?';

  it("takes a yes only with the ticket of its question, and only once", async () => {
    const app = await connect("auto", yes, true);
    expect(app.client.getProtocolEra()).toBe("modern");
    // A yes that no question was asked for: the question is asked.
    const first = await app.send("allow_chats", family, { allow: yes });
    expect(first.question).toMatchObject({ key: "allow", message: ASK_FAMILY });
    expect(first.question!.ticket).toMatch(/^[\w-]{20,}$/);
    // A yes with a ticket the server never gave out.
    expect((await app.send("allow_chats", family, { allow: yes }, "made-up-ticket")).question?.message).toBe(ASK_FAMILY);
    // The answer to the question that was asked.
    const second = await app.send("allow_chats", family);
    expect((await app.send("allow_chats", family, { allow: yes }, second.question!.ticket)).text).toMatch(/^Allowed: chat Family \[group, id -222\]/);
    // The same answer again, after the chat was taken off the list: asked again.
    expect((await app.send("disallow_chats", family)).text).toMatch(/^Removed: chat "Family"\./);
    expect((await app.send("allow_chats", family, { allow: yes }, second.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    // The ticket of the very first question was never answered, and still is good for its own question.
    expect((await app.send("allow_chats", family, { allow: yes }, first.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
    expect((await app.done()).allowed).toEqual(["-222"]);
  }, 30_000);

  it("doesn't take a yes to one question as the answer to another", async () => {
    const app = await connect("auto", yes, true);
    const aboutFamily = await app.send("allow_chats", family);
    // The same tool, other chats.
    const other = await app.send("allow_chats", { chats: ["Alex"] }, { allow: yes }, aboutFamily.question!.ticket);
    expect(other.question?.message).toBe('Let your AI assistant read the messages in "Alex"?');
    // Another tool, with the answer under its own key.
    const leave = await app.send("leave_chats", { chats: ["Crypto Signals VIP"] });
    expect(leave.question).toMatchObject({ key: "leave", message: "Leave 1 Telegram chat: Crypto Signals VIP?" });
    expect((await app.send("allow_chats", family, { allow: yes }, leave.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    // Each of those tickets was used up by the wrong answer.
    expect((await app.send("allow_chats", family, { allow: yes }, aboutFamily.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    expect((await app.send("leave_chats", { chats: ["Crypto Signals VIP"] }, { leave: yes }, leave.question!.ticket)).question?.key).toBe("leave");
    const after = await app.done();
    expect(after.allowed).toEqual([]);
    expect(after.calls).not.toContain("channels.LeaveChannel");
  }, 30_000);

  it("tells two chats with the same name apart", async () => {
    // The question reads the same for both, so the wording alone wouldn't tell which chat the person agreed to.
    const app = await connect("auto", yes, true, { "-100666": "Family" });
    const asked = await app.send("allow_chats", { chats: ["-222"] });
    expect(asked.question?.message).toBe(ASK_FAMILY);
    expect((await app.send("allow_chats", { chats: ["-100666"] }, { allow: yes }, asked.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    expect((await app.done()).allowed).toEqual([]);
  }, 30_000);

  it("takes a no for a no, and the ticket is used up with it", async () => {
    const app = await connect("auto", yes, true);
    const asked = await app.send("allow_chats", family);
    expect((await app.send("allow_chats", family, { allow: { action: "decline" } }, asked.question!.ticket)).text).toMatch(/^Nothing was allowed: /);
    expect((await app.send("allow_chats", family, { allow: yes }, asked.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    expect((await app.done()).allowed).toEqual([]);
  }, 30_000);

  it("doesn't take an answer that comes more than half an hour after the question", async () => {
    const app = await connect("auto", yes, true);
    const asked = await app.send("allow_chats", family);
    app.later(31);
    expect((await app.send("allow_chats", family, { allow: yes }, asked.question!.ticket)).question?.message).toBe(ASK_FAMILY);
    const again = await app.send("allow_chats", family);
    app.later(31 + 29);
    expect((await app.send("allow_chats", family, { allow: yes }, again.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
    expect((await app.done()).allowed).toEqual(["-222"]);
  }, 30_000);
});

describe("a no is a no, whatever happened since the question", () => {
  const family = { chats: ["Family"] };
  const no: Answer = { action: "decline" };
  // The Digest folder takes every group that is neither muted nor archived. Family is muted, so unmuting it would open it.
  const mutedFamily: Account = { folder: { groups: true, excludeMuted: true, excludeArchived: true }, states: { "-222": { muted: "forever" } } };
  const UNMUTE = 'Unmuting "Family", now or when the mute ends, would let your AI assistant read it: a folder your AI assistant may read would then include it. Go ahead?';

  it.each([
    { tool: "mute_chats", args: { ...family, duration: "off" }, key: "widen", account: mutedFamily, question: UNMUTE, answer: /^Nothing was changed: you didn't confirm\./, change: "updateNotifySettings" },
    {
      tool: "archive_chats",
      args: { ...family, archived: false },
      key: "widen",
      account: { folder: { groups: true, excludeArchived: true }, states: { "-222": { archived: true } } } as Account,
      question: 'Unarchiving "Family" would let your AI assistant read it: a folder your AI assistant may read would then include it. Go ahead?',
      answer: /^Nothing was changed: you didn't confirm\./,
      change: "folders.EditPeerFolders",
    },
    {
      tool: "add_to_folder",
      args: { ...family, folder: "Digest" },
      key: "folder",
      account: {} as Account,
      question: 'Add "Family" to "Digest"? Your AI assistant may read every chat in that folder.',
      answer: /^Nothing was added: you didn't confirm\./,
      change: "updateDialogFilter",
    },
  ])("$tool changes nothing after a no, also when nothing needs a yes by then", async ({ tool, args, key, account, question, answer, change }) => {
    const app = await connect("auto", yes, true, {}, account);
    const asked = await app.send(tool, args);
    expect(asked.question).toMatchObject({ key, message: question });
    // Meanwhile the person allows the chat itself, so the change opens nothing more and needs no question.
    const allow = await app.send("allow_chats", family);
    expect((await app.send("allow_chats", family, { allow: yes }, allow.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
    // Their no to the first question stands all the same.
    expect((await app.send(tool, args, { [key]: no }, asked.question!.ticket)).text).toMatch(answer);
    const after = await app.done();
    expect(after.calls).not.toContain(change);
  }, 30_000);

  it("uses up the ticket of a question that got a no, also when nothing needed a yes by then", async () => {
    const app = await connect("auto", yes, true);
    const first = await app.send("allow_chats", family);
    const second = await app.send("allow_chats", family);
    expect((await app.send("allow_chats", family, { allow: yes }, second.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
    // Family is allowed now, so nothing would be asked. A no to the first question is still a no…
    expect((await app.send("allow_chats", family, { allow: no }, first.question!.ticket)).text).toMatch(/^Nothing was allowed: you didn't confirm\./);
    // …and its ticket is gone: once the chat is off the list again, a yes with that ticket is no answer.
    expect((await app.send("disallow_chats", family)).text).toMatch(/^Removed: chat "Family"\./);
    expect((await app.send("allow_chats", family, { allow: yes }, first.question!.ticket)).question?.message).toBe('Let your AI assistant read the messages in "Family"?');
    expect((await app.done()).allowed).toEqual([]);
  }, 30_000);

  it("takes an answer the SDK kept back for a no, also when nothing needs a yes by then", async () => {
    const args = { ...family, duration: "off" };
    // The SDK passes on only answers that are plain objects and not a whole message. Of any other it gives the key alone.
    for (const kept of [{ method: "elicitation/create", result: { action: "decline" } }, { result: { action: "decline" } }]) {
      const app = await connect("auto", yes, true, {}, mutedFamily);
      const asked = await app.send("mute_chats", args);
      expect(asked.question).toMatchObject({ key: "widen", message: UNMUTE });
      // Meanwhile the person allows the chat itself, so the unmute opens nothing more and needs no question.
      const allow = await app.send("allow_chats", family);
      expect((await app.send("allow_chats", family, { allow: yes }, allow.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
      // The app sends the person's no in a wrapping. What they chose can't be read, so it isn't taken for "no answer".
      expect((await app.send("mute_chats", args, { widen: kept as unknown as Answer }, asked.question!.ticket)).text).toMatch(
        /^Nothing was changed: the app's answer to the question couldn't be read, so it counts as a no\. Call again to be asked\./,
      );
      expect((await app.done()).calls).not.toContain("updateNotifySettings");
    }
  }, 30_000);

  it("uses up a ticket also on a call that came to ask nothing", async () => {
    const args = { ...family, duration: "off" };
    const app = await connect("auto", yes, true, {}, mutedFamily);
    const asked = await app.send("mute_chats", args);
    expect(asked.question).toMatchObject({ key: "widen", message: UNMUTE });
    // The person allows the chat itself. An unmute opens nothing more now, so this call asks nothing and unmutes.
    const allow = await app.send("allow_chats", family);
    expect((await app.send("allow_chats", family, { allow: yes }, allow.question!.ticket)).text).toMatch(/^Allowed: chat Family/);
    expect((await app.send("mute_chats", args, { widen: yes }, asked.question!.ticket)).text).toMatch(/^Unmuted: Family\./);
    // The chat is taken off the list again, and in the fake account it is still muted: the same question is due.
    // The yes of before came with a ticket that the call above used up, so it is asked anew.
    expect((await app.send("disallow_chats", family)).text).toMatch(/^Removed: chat "Family"\./);
    expect((await app.send("mute_chats", args, { widen: yes }, asked.question!.ticket)).question).toMatchObject({ key: "widen", message: UNMUTE });
    expect((await app.done()).calls.filter((c) => c === "updateNotifySettings")).toHaveLength(1);
  }, 30_000);

  it("unmutes after a yes to the question that was asked, and adds to a folder after a yes to that question", async () => {
    const app = await connect("auto", yes, true, {}, mutedFamily);
    const unmute = await app.send("mute_chats", { ...family, duration: "off" });
    expect(unmute.question).toMatchObject({ key: "widen", message: UNMUTE });
    expect((await app.send("mute_chats", { ...family, duration: "off" }, { widen: yes }, unmute.question!.ticket)).text).toMatch(/^Unmuted: Family\./);
    const add = await app.send("add_to_folder", { ...family, folder: "Digest" });
    expect(add.question).toMatchObject({ key: "folder", message: 'Add "Family" to "Digest"? Your AI assistant may read every chat in that folder.' });
    expect((await app.send("add_to_folder", { ...family, folder: "Digest" }, { folder: yes }, add.question!.ticket)).text).toMatch(/^Added to folder "Digest": Family\./);
    const after = await app.done();
    expect(after.calls.filter((c) => c === "updateNotifySettings" || c === "updateDialogFilter")).toEqual(["updateNotifySettings", "updateDialogFilter"]);
  }, 30_000);

  it("doesn't take a yes for the same chat when the question reads otherwise", async () => {
    // Family is in the archive, with a mute that ends in an hour: unmuting it would open it, and so would unarchiving it.
    const app = await connect("auto", yes, true, {}, { folder: mutedFamily.folder, states: { "-222": { muted: 3600, archived: true } } });
    const unmute = await app.send("mute_chats", { ...family, duration: "off" });
    expect(unmute.question).toMatchObject({
      key: "widen",
      message: 'Unmuting "Family", now or when the mute ends (an unmuted chat leaves the archive with its next message), would let your AI assistant read it: a folder your AI assistant may read would then include it. Go ahead?',
    });
    // The same tool key and the same chat, but another question: the yes to the first one is no answer to it.
    const unarchive = await app.send("archive_chats", { ...family, archived: false }, { widen: yes }, unmute.question!.ticket);
    expect(unarchive.question).toMatchObject({
      key: "widen",
      message: 'Unarchiving "Family", now or when a mute ends, would let your AI assistant read it: a folder your AI assistant may read would then include it. Go ahead?',
    });
    const after = await app.done();
    expect(after.calls.filter((c) => c === "updateNotifySettings" || c === "folders.EditPeerFolders")).toEqual([]);
  }, 30_000);
});

describe("a ticket is good for the one call that brings it, whichever tool that call is for", () => {
  const family = { chats: ["Family"] };
  const no: Answer = { action: "decline" };
  const ASK_FAMILY = 'Let your AI assistant read the messages in "Family"?';
  // One call of every tool the server has, with nothing in it that the person would have to say yes to for Family.
  const CALLS: Record<string, Record<string, unknown>> = {
    list_chats: {},
    list_folders: {},
    get_messages: { chat: "Alex", since: "7d" },
    get_unread: {},
    search_messages: { query: "zebra" },
    review_chats: { limit: 1 },
    allow_chats: { chats: ["Alex"] },
    disallow_chats: { chats: ["Tech News"] },
    send_digest: { text: "Nothing new today." },
    mark_read: { chats: ["Alex"] },
    archive_chats: { chats: ["Alex"] },
    mute_chats: { chats: ["Alex"], duration: "1h" },
    add_to_folder: { folder: "Digest", chats: ["Alex"] },
    leave_chats: { chats: ["Crypto Signals VIP"] },
    remove_from_folder: { folder: "Channels", chats: ["Alex"] },
  };

  it("uses up a ticket that came with a call to any other tool", async () => {
    const app = await connect("auto", yes, true, {}, { config: { delivery: { enabled: true } } });
    const tools = (await app.client.listTools()).tools.map((t) => t.name).sort();
    expect(Object.keys(CALLS).sort()).toEqual(tools); // a tool that is added gets its line above
    for (const [tool, args] of Object.entries(CALLS)) {
      const asked = await app.send("allow_chats", family);
      expect(asked.question, tool).toMatchObject({ key: "allow", message: ASK_FAMILY });
      // The app sends the person's yes, with its ticket, to another tool, or to the same tool for another chat.
      await app.send(tool, args, { allow: yes }, asked.question!.ticket);
      // Sent once more where it belongs, it is no answer any more: the question is asked anew.
      const again = await app.send("allow_chats", family, { allow: yes }, asked.question!.ticket);
      expect(again.question, tool).toMatchObject({ key: "allow", message: ASK_FAMILY });
      expect(again.question!.ticket, tool).not.toBe(asked.question!.ticket);
      expect((await app.send("allow_chats", family, { allow: no }, again.question!.ticket)).text, tool).toMatch(/^Nothing was allowed: you didn't confirm\./);
    }
    expect((await app.done()).allowed).toEqual([]);
  }, 60_000);
});
