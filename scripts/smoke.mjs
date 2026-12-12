// Starts the built dist/tg-digest.js the way an AI app does (stdio, JSON-RPC) and lists its tools.
// Uses only Node itself, so CI can run it on the oldest supported Node without installing anything.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../dist/tg-digest.js", import.meta.url));
const home = mkdtempSync(join(tmpdir(), "tgd-smoke-"));
const server = spawn(process.execPath, [script, "serve"], {
  env: { TG_DIGEST_HOME: home, PATH: process.env.PATH ?? "" },
  stdio: ["pipe", "pipe", "inherit"],
});

function finish(code, message) {
  (code ? console.error : console.log)(message);
  server.removeAllListeners("exit");
  server.kill();
  process.exit(code);
}

const timer = setTimeout(() => finish(1, "Smoke test failed: no answer within 15 seconds."), 15_000);
server.on("exit", (code) => finish(1, `Smoke test failed: the server exited with code ${code}.`));

const send = (msg) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
createInterface({ input: server.stdout }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.error) finish(1, `Smoke test failed: ${JSON.stringify(msg.error)}`);
  if (msg.id === 1) {
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list" });
  } else if (msg.id === 2) {
    clearTimeout(timer);
    const names = (msg.result?.tools ?? []).map((t) => t.name);
    if (!names.includes("get_unread")) finish(1, `Smoke test failed: unexpected tools: ${names.join(", ")}`);
    finish(0, `Node ${process.version}: the server started and lists ${names.length} tools.`);
  }
});

send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1.0.0" } } });
