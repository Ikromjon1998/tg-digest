import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { TelegramClient } from "teleproto";
import { CONSENT_VERSION, type Config, ConfigStore, defaultConfig } from "../src/config.js";
import { TelegramService } from "../src/telegram.js";
import { createMcpServer } from "../src/tools.js";
import { FakeClient } from "./fake-client.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function setup(
  opts: {
    config?: Partial<Config>;
    loggedIn?: boolean;
    client?: () => unknown;
    consent?: boolean;
    /** How the person answers confirmation prompts; leave out for a client that can't show them. */
    elicit?: (message: string) => { action: "accept" | "decline" | "cancel"; content?: Record<string, string | number | boolean | string[]> };
    /** What the client says it can show, when that isn't a form: `{ elicitation: { url: {} } }` for one that only opens links. */
    capabilities?: Record<string, unknown>;
    /** Force a protocol version, e.g. the 2025 one Claude Code uses today. */
    protocol?: string;
    /** Time budget of one review_chats call. */
    reviewBudgetMs?: number;
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "tgd-test-"));
  const store = new ConfigStore({ TG_DIGEST_HOME: dir });
  store.save({
    ...defaultConfig(),
    api_id: 12345,
    api_hash: "a".repeat(32),
    consent: opts.consent === false ? undefined : { version: CONSENT_VERSION, accepted_at: "2026-12-12T10:00:00.000Z" },
    ...opts.config,
  });
  if (opts.loggedIn !== false) store.saveSession("fake-session");
  const fake = new FakeClient();
  const svc = new TelegramService(store, () => (opts.client ? opts.client() : fake) as TelegramClient, { connectTimeoutMs: 300, callTimeoutMs: 300 });
  const server = createMcpServer(svc, store, { reviewBudgetMs: opts.reviewBudgetMs });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const prompts: string[] = [];
  const client = new Client(
    { name: "test", version: "1.0.0" },
    {
      ...(opts.capabilities ? { capabilities: opts.capabilities } : opts.elicit ? { capabilities: { elicitation: { form: {} } } } : {}),
      ...(opts.protocol ? { supportedProtocolVersions: [opts.protocol] } : {}),
    },
  );
  if (opts.elicit) {
    client.setRequestHandler("elicitation/create", async (request: any) => {
      prompts.push(request.params.message);
      return opts.elicit!(request.params.message);
    });
  }
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { text: (r.content as any[]).map((c) => c.text).join("\n"), isError: Boolean(r.isError) };
  };
  return { client, call, fake, store, svc, prompts, era: client.getProtocolEra() };
}
