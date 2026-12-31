import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TelegramClient } from "teleproto";
import { describe, expect, it, vi } from "vitest";
import { CONSENT_VERSION, type Config, ConfigStore, defaultConfig } from "../src/config.js";
import { changePermissions, permissionsView } from "../src/permissions.js";
import { TelegramService } from "../src/telegram.js";
import { FakeClient } from "./fake-client.js";

function settings(overrides: Partial<Config> = {}) {
  const store = new ConfigStore({ TG_DIGEST_HOME: mkdtempSync(join(tmpdir(), "tgd-permissions-")) });
  store.save({ ...defaultConfig(), api_id: 12345, api_hash: "a".repeat(32), ...overrides });
  store.saveSession("fake-session");
  return store;
}

describe("terminal permissions view", () => {
  it("explains the configured rule, blocked content, privacy and consent without reading history", async () => {
    const store = settings({ write_tools: true, delivery: { enabled: true } });
    const fake = new FakeClient();
    const history = vi.spyOn(fake, "iterMessages");
    const svc = new TelegramService(store, () => fake as unknown as TelegramClient, { requireConsent: false });
    const chats = await svc.chats(true);
    const folders = await svc.folders(true);
    const cfg = store.load();
    const view = () => permissionsView(cfg, chats, folders);
    expect(view()).toContain("8 chats: 0 text, 0 metadata only, 8 hidden");
    expect(view()).toContain("inactive without consent");
    cfg.consent = { version: CONSENT_VERSION, accepted_at: "2026-12-12" };
    expect(view()).toContain("8 chats: 3 text, 5 metadata only, 0 hidden");
    expect(view()).toMatch(/text +111 +user +"Alex" +\(folder "Digest"\)/);
    expect(view()).toMatch(/metadata +.*"Family" +\(outside the allow list\)/);
    expect(permissionsView(cfg, chats, folders, "CITY jobs")).toContain("1 of 8 chats matched: 1 text, 0 metadata only, 0 hidden");
    expect(permissionsView(cfg, chats, folders, "@Alex_K")).toContain('"Alex"');
    expect(permissionsView(cfg, chats, folders, "-222")).toContain('"Family"');
    expect(permissionsView(cfg, chats, folders, "222")).toContain("0 of 8 chats matched");
    cfg.hide_unreadable = true;
    cfg.allow.chats = ["-222"];
    expect(view()).toContain("8 chats: 4 text, 0 metadata only, 4 hidden");
    expect(view()).toMatch(/text +.*"Family" +\(chat "-222"\)/);
    expect(view()).toContain("Organizing tools: on for readable chats");
    expect(view()).toContain("Digest delivery: on, only to your Saved Messages");
    cfg.allow_all = true;
    expect(view()).toMatch(/hidden +.*"Bank Bot" +\(reading blocked/);
    expect(view()).toMatch(/hidden +.*"Tech News" +\(reading blocked/);
    expect(view()).not.toContain("fake-session");
    expect(view()).not.toContain(cfg.api_hash!);
    expect(history).not.toHaveBeenCalled();
    await svc.close();
  });
});

describe("permission changes in a terminal", () => {
  const grantCases: [string, (cfg: Config) => void][] = [
    ["allow", (c) => c.allow.chats.push("111")],
    ["allow --folder", (c) => c.allow.folders.push("Work")],
    ["allow-all on", (c) => { c.allow_all = true; }],
    ["write-tools on", (c) => { c.write_tools = true; }],
    ["delivery on", (c) => { c.delivery.enabled = true; }],
    ["deliver-to me", (c) => { c.delivery = { enabled: true }; }],
    ["privacy off", (c) => { c.hide_unreadable = false; }],
  ];

  it.each(grantCases)("refuses %s without an interactive terminal", async (_, edit) => {
    const store = settings({ hide_unreadable: true });
    const before = store.loadStored();
    const ask = vi.fn(async () => "yes");
    await expect(changePermissions(store, { interactive: false, ask }, edit)).rejects.toThrow("interactive terminal");
    expect(ask).not.toHaveBeenCalled();
    expect(store.loadStored()).toEqual(before);
  });

  it("shows the specific destination and rejects a switch unless explicitly confirmed", async () => {
    const store = settings({ delivery: { enabled: true } });
    const edit = (cfg: Config) => { cfg.delivery.chat = { id: "-222", title: "Family" }; };
    const ask = vi.fn(async (_prompt: string) => "");
    await expect(changePermissions(store, { interactive: true, ask }, edit)).rejects.toThrow("Not confirmed");
    expect(ask.mock.calls[0]![0]).toContain('"Family" (id -222)');
    expect(store.loadStored().delivery).toEqual({ enabled: true });
    ask.mockResolvedValue("yes");
    await changePermissions(store, { interactive: true, ask }, edit);
    expect(store.loadStored().delivery.chat?.id).toBe("-222");
    await expect(changePermissions(store, { interactive: false, ask }, (cfg) => { cfg.delivery = { enabled: true }; })).rejects.toThrow("interactive terminal");
  });

  it("keeps terminal controls in untrusted names out of the approval and the local snapshot", async () => {
    const store = settings();
    const name = "Name\x1b[2J\u202edemo\nNext\rEnd\u0085\u2028";
    const ask = vi.fn(async (_prompt: string) => "yes");
    const cfg = await changePermissions(store, { interactive: true, ask }, (c) => {
      c.allow.folders.push(name);
      c.allow.chats.push("111");
    }, { chatLabels: new Map([["111", `${name} (id 111)`]]) });
    expect(ask.mock.calls[0]![0]).toContain("id 111");
    expect(ask.mock.calls[0]![0]).not.toMatch(/[\x1b\u202e\r\u0085\u2028]|\nNext/);
    expect(cfg.allow.folders).toContain(name);
    const fake = new FakeClient();
    fake.dialogs[0]!.title = name;
    const svc = new TelegramService(store, () => fake as unknown as TelegramClient, { requireConsent: false });
    expect(permissionsView(cfg, await svc.chats(true), [])).not.toMatch(/[\x1b\u202e\r\u0085\u2028]|\nNext/);
    await svc.close();
  });

  it("never overwrites a concurrent revocation after asking", async () => {
    const store = settings({ delivery: { enabled: true } });
    const ask = async () => {
      store.update((c) => { c.delivery.enabled = false; });
      return "yes";
    };
    await expect(changePermissions(store, { interactive: true, ask }, (c) => { c.write_tools = true; })).rejects.toThrow("changed during confirmation");
    expect(store.loadStored()).toMatchObject({ delivery: { enabled: false }, write_tools: false });
  });

  it("allows revocations and no-ops without prompting or writing a stale setting", async () => {
    const store = settings({ allow_all: true, write_tools: true, delivery: { enabled: true } });
    const terminal = { interactive: false, ask: vi.fn(async () => "no") };
    await changePermissions(store, terminal, (c) => { c.delivery.enabled = true; });
    await changePermissions(store, terminal, (c) => {
      c.write_tools = c.allow_all = c.delivery.enabled = false;
      c.hide_unreadable = true;
      c.allow.folders = [];
    });
    expect(store.loadStored()).toMatchObject({ allow_all: false, write_tools: false, delivery: { enabled: false }, hide_unreadable: true, allow: { folders: [] } });
    expect(terminal.ask).not.toHaveBeenCalled();
  });
});
