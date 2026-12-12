// Starts the built dist/tg-digest.js the way Claude does (stdio) and talks MCP to it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";

const script = join(__dirname, "..", "dist", "tg-digest.js");

async function start(config?: object) {
  const home = mkdtempSync(join(tmpdir(), "tgd-stdio-"));
  if (config) writeFileSync(join(home, "config.json"), JSON.stringify(config));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [script, "serve"],
    env: { TG_DIGEST_HOME: home, PATH: process.env.PATH ?? "" },
    stderr: "pipe",
  });
  const client = new Client({ name: "stdio-test", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

describe("built server over stdio", () => {
  it("starts, lists tools and explains login", async () => {
    const client = await start();
    expect(client.getServerVersion()?.name).toBe("tg-digest");
    const tools = (await client.listTools()).tools.map((t) => t.name);
    expect(tools).toHaveLength(8);
    const r: any = await client.callTool({ name: "get_unread", arguments: {} });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/not logged in to Telegram yet/);
    expect(r.content[0].text).toMatch(/tg-digest\.js" login/);
    await client.close();
  }, 20_000);

  it("registers organizing tools from config", async () => {
    const client = await start({ write_tools: true });
    expect((await client.listTools()).tools).toHaveLength(14);
    await client.close();
  }, 20_000);

  it("adds send_digest only when delivery is on", async () => {
    const client = await start({ delivery: { enabled: true }, write_tools: true });
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("send_digest");
    expect(names).toHaveLength(15);
    await client.close();
  }, 20_000);
});
