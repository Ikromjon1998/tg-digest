// The MCP server over stdio, started the way `tg-digest serve` starts it, on the fake Telegram account of the tests.
// test/modern-protocol.test.ts bundles and runs this file: only a real stdio connection speaks the 2026-07-28 protocol.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Api } from "teleproto";
import type { TelegramClient } from "teleproto";
import { CONSENT_VERSION, ConfigStore, defaultConfig } from "../src/config.js";
import { TelegramService } from "../src/telegram.js";
import { createMcpServer } from "../src/tools.js";
import { FakeClient } from "./fake-client.js";

// A test moves this server's clock forward by writing a number of milliseconds into this file.
const clock = process.env.TGD_FAKE_CLOCK;
if (clock) {
  const real = Date.now.bind(Date);
  Date.now = () => {
    try {
      return real() + (Number(readFileSync(clock, "utf8")) || 0);
    } catch {
      return real();
    }
  };
}

const store = new ConfigStore({ TG_DIGEST_HOME: mkdtempSync(join(tmpdir(), "tgd-fake-")) });
store.save({
  ...defaultConfig(),
  api_id: 12345,
  api_hash: "a".repeat(32),
  consent: { version: CONSENT_VERSION, accepted_at: "2026-12-12T10:00:00.000Z" },
  ...JSON.parse(process.env.TGD_FAKE_CONFIG ?? "{}"),
});
store.saveSession("fake-session");

const fake = new FakeClient();
// Other titles for some chats, by id: two chats can share one.
for (const [id, title] of Object.entries(JSON.parse(process.env.TGD_FAKE_TITLES ?? "{}") as Record<string, string>)) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dialog = fake.dialogs.find((d: any) => d.id === id) as any;
  dialog.title = title;
  dialog.entity.title = title;
}
// Rules of its own for the Digest folder, and chats that are muted (for so many seconds, or "forever") or archived:
// for the questions about a change that would open a chat.
const rules = JSON.parse(process.env.TGD_FAKE_FOLDER ?? "null") as Record<string, unknown> | null;
if (rules) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const i = fake.filters.findIndex((f: any) => f.id === 2);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fake.filters[i] = new Api.DialogFilter({ id: 2, title: (fake.filters[i] as any).title, pinnedPeers: [], includePeers: [], excludePeers: [], ...rules });
}
for (const [id, state] of Object.entries(JSON.parse(process.env.TGD_FAKE_STATES ?? "{}") as Record<string, { muted?: number | "forever"; archived?: boolean }>)) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dialog = fake.dialogs.find((d: any) => d.id === id) as any;
  if (state.muted !== undefined) dialog.dialog.notifySettings = { muteUntil: state.muted === "forever" ? 2147483647 : Math.floor(Date.now() / 1000) + state.muted };
  if (state.archived !== undefined) dialog.archived = state.archived;
}
const svc = new TelegramService(store, () => fake as unknown as TelegramClient, { connectTimeoutMs: 300, callTimeoutMs: 300 });
const handle = serveStdio(() => createMcpServer(svc, store), { onerror: (err) => console.error(`[fake-server] ${err.message}`) });

// When the client hangs up, say what was asked of Telegram and what is on the allow list, for the test to read.
let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await handle.close().catch(() => undefined);
  const report = { calls: fake.calls.map((c) => c.method), allowed: store.loadStored().allow.chats };
  process.stderr.write(`REPORT ${JSON.stringify(report)}\n`, () => process.exit(0));
};
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
