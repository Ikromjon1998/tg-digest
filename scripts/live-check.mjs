// Read-only check of this build against your own Telegram account.
//
//   node scripts/live-check.mjs [search word]
//
// It starts dist/tg-digest.js with your normal login and settings (~/.config/tg-digest, or TG_DIGEST_HOME),
// calls the reading tools, and prints only counts and PASS/FAIL: no chat names, ids or message text, so the
// output is safe to paste into an issue. It changes nothing in Telegram or in your settings. Run
// `node dist/tg-digest.js consent` first if the notice changed.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const query = process.argv[2] || "a";
// TG_DIGEST_LIVE_CMD (a JSON array) replaces the server command; it exists only to test this script itself.
const [cmd, ...cmdArgs] = process.env.TG_DIGEST_LIVE_CMD
  ? JSON.parse(process.env.TG_DIGEST_LIVE_CMD)
  : [process.execPath, fileURLToPath(new URL("../dist/tg-digest.js", import.meta.url)), "serve"];
const server = spawn(cmd, cmdArgs, { stdio: ["pipe", "pipe", "inherit"], env: process.env });

let nextId = 1;
const pending = new Map();
createInterface({ input: server.stdout }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
server.on("exit", (code) => {
  if (pending.size) {
    console.log(`STOP  the server exited (code ${code})`);
    process.exit(1);
  }
});

function request(method, params, timeoutMs = 180_000) {
  const id = nextId++;
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} got no answer in ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
}

async function tool(name, args = {}) {
  const started = Date.now();
  const res = await request("tools/call", { name, arguments: args });
  if (res.error) throw new Error(`${name}: ${res.error.message}`);
  const text = (res.result?.content ?? []).map((c) => c.text ?? "").join("\n");
  return { text, isError: Boolean(res.result?.isError), ms: Date.now() - started };
}

const outcomes = [];
const check = (ok, label, detail) => {
  outcomes.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` (${detail})` : ""}`);
};
const info = (label, detail) => console.log(`INFO  ${label}: ${detail}`);
const finish = (code) => {
  server.kill();
  process.exit(code);
};

/** "## Title (kind @handle, id 123)" → "123" */
const headerIds = (text) => [...text.matchAll(/^## .*[(,] ?id (-?\d+)\)/gm)].map((m) => m[1]);

try {
  const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-check", version: "1.0.0" } });
  if (init.error) throw new Error(init.error.message);
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const tools = (await request("tools/list", {})).result.tools.map((t) => t.name);
  info("server", `${init.result.serverInfo?.name} ${init.result.serverInfo?.version}, ${tools.length} tools, organizing tools ${tools.includes("leave_chats") ? "on" : "off"}`);
  check(/never read/.test(init.result.instructions ?? ""), "the instructions say channel posts and bot chats are never read");

  // 1. Chat list: every channel and bot chat is marked "not read", whatever the allow list says.
  const list = await tool("list_chats", { limit: 1000 });
  if (list.isError) {
    console.log(`STOP  ${list.text.split("\n")[0]}`);
    finish(1);
  }
  const rows = list.text
    .split("\n")
    .map((line) => line.match(/^- .* · (person|saved messages|bot|group|channel) · id (-?\d+) · .*(✓ readable|✗ not read|✗ not readable)/))
    .filter(Boolean)
    .map((m) => ({ kind: m[1], id: m[2], state: m[3] }));
  const of = (kind) => rows.filter((r) => r.kind === kind);
  const totals = list.text.match(/match \(of (\d+) total\); (\d+) of them readable/);
  const blocked = [...of("channel"), ...of("bot")];
  check(
    rows.length > 0 && blocked.every((r) => r.state === "✗ not read"),
    "channels and bot chats are never readable",
    `${totals ? `${totals[1]} chats, ${totals[2]} readable; ` : ""}${rows.length} listed: ${of("channel").length} channels, ${of("bot").length} bot chats, ${list.ms} ms`,
  );
  // All readable chats, also beyond the first 1000 rows. Called right after the first list, it reuses that list.
  const readableList = await tool("list_chats", { readable_only: true, limit: 1000 });
  const readable = new Set(
    readableList.text
      .split("\n")
      .map((line) => line.match(/^- .* · id (-?\d+) · /)?.[1])
      .filter(Boolean),
  );
  if (readableList.isError) check(false, "list_chats with readable_only works", readableList.text.split("\n")[0]);
  else info("second chat list", `${readableList.ms} ms (the first took ${list.ms} ms; a reused list is much faster)`);

  // 2a. Reading one readable chat or group works (nothing of it is printed).
  const sample = rows.find((r) => readable.has(r.id) && (r.kind === "group" || r.kind === "person"));
  if (sample) {
    const r = await tool("get_messages", { chat: sample.id, since: "7d", limit: 5 });
    check(!r.isError, "get_messages reads a readable chat", r.isError ? r.text.split("\n")[0].replace(/"[^"]*"/g, '"…"') : `${r.ms} ms`);
  } else info("readable chat", "none in the first 1000 rows, skipped");

  // 2. Reading a channel or a bot chat directly is refused.
  const channel = of("channel")[0];
  if (channel) {
    const r = await tool("get_messages", { chat: channel.id, since: "1d" });
    check(r.isError && /is a channel\. tg-digest doesn't read/.test(r.text), "reading a channel is refused, with a link");
  } else info("channel", "no channel in the chat list, skipped");
  const bot = of("bot")[0];
  if (bot) {
    const r = await tool("get_messages", { chat: bot.id, since: "1d" });
    check(r.isError && /is a bot chat\./.test(r.text), "reading a bot chat is refused");
  } else info("bot chat", "no bot chat in the chat list, skipped");

  // 3. Unread digest: only readable chats and groups are read; channels appear by name, count and link.
  const unread = await tool("get_unread", { max_chats: 10, per_chat_limit: 20 });
  if (unread.isError) check(false, "get_unread works", unread.text.split("\n")[0].replace(/"[^"]*"/g, '"…"'));
  else {
    const read = headerIds(unread.text);
    const section = unread.text.split("Channels and bot chats the user allowed")[1]?.split("\n\n")[0] ?? "";
    const listed = section.split("\n").filter((l) => l.startsWith("- ")).length;
    const placeholders = (unread.text.match(/\[post from the channel /g) ?? []).length;
    check(
      read.every((id) => readable.has(id)),
      "get_unread reads only readable chats and groups",
      `${read.length} chats read, ${listed} channels or bot chats listed by name, ${placeholders} channel-post placeholders, ${unread.ms} ms`,
    );
    check(!/Sponsored message/.test(unread.text), "no sponsored messages in the output");
  }

  // 4. Search: only readable chats, one at a time, and nothing about the others.
  const found = await tool("search_messages", { query, limit: 50 });
  if (found.isError) check(false, "search works", found.text.split("\n")[0].replace(/"[^"]*"/g, '"…"'));
  else {
    const scope = found.text.match(/in (\d+) of the (\d+) chats? you may read/);
    const hits = headerIds(found.text);
    const stopped = /slow down/.test(found.text);
    check(
      Boolean(scope) && hits.every((id) => readable.has(id)) && !/may not read/.test(found.text),
      "search covers only readable chats and says nothing about others",
      `${scope ? `searched ${scope[1]} of ${scope[2]}` : "no scope line"}, ${hits.length} chats with matches, ${found.ms} ms${stopped ? ", stopped by Telegram's rate limit" : ""}`,
    );
  }

  // 5. Cleanup review of groups: recent messages only for readable ones.
  if (of("group").length) {
    const review = await tool("review_chats", { types: "groups", limit: 5, samples: 2, my_activity: false });
    if (review.isError) check(false, "review_chats works for groups", review.text.split("\n")[0].replace(/"[^"]*"/g, '"…"'));
    else {
      const blocks = review.text.split(/\n\n(?=## )/).filter((b) => b.startsWith("## "));
      const withSamples = blocks.filter((b) => /^Recent \(\d+\):/m.test(b));
      check(
        blocks.length > 0 && withSamples.every((b) => readable.has(b.match(/^## .* · id (-?\d+)/)?.[1])),
        "group review shows recent messages only for readable groups",
        `${blocks.length} groups reviewed, ${withSamples.length} with recent messages, ${review.ms} ms`,
      );
    }
  }

  // 6. Cleanup review of channels: description and numbers, but no posts and no "you wrote" counts.
  if (of("channel").length) {
    const review = await tool("review_chats", { types: "channels", limit: 5, samples: 3, my_activity: true });
    if (review.isError) check(false, "review_chats works", review.text.split("\n")[0].replace(/"[^"]*"/g, '"…"'));
    else {
      const blocks = review.text.split(/\n\n(?=## )/).filter((b) => b.startsWith("## "));
      const clean = blocks.every((b) => /Recent messages: not shown \(tg-digest doesn't read channel posts/.test(b) && !/^You: /m.test(b));
      check(blocks.length > 0 && clean, "channel review shows no posts and no activity counts", `${blocks.length} channels reviewed, ${review.ms} ms`);
    }
  }
} catch (err) {
  console.log(`STOP  ${err instanceof Error ? err.message : String(err)}`);
  finish(1);
}

const failed = outcomes.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} of ${outcomes.length} checks failed.` : `\nAll ${outcomes.length} checks passed.`);
finish(failed ? 1 : 0);
