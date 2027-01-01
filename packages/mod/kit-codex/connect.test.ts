// Connecting from inside Codex. First from nothing to a session on the floor, on a computer without Claude
// Code: the plugin added to Codex, opened once, connected with an office's link, and approved as Codex
// opens again. Then by the command, which works once the hooks run. The window that asks
// the person is the only stand-in (stand-in-dialog.ts); Isoplan installs and starts its app by itself.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { configPath, hooksPath } from "../src/codex/install/own-parts.js";
import { connectScriptPath } from "../src/install/runner-copy.js";
import { codexKit, isoplanToolStep, trustAll, type CodexKit, type KitOptions } from "./kit.js";
import type { Office } from "./office.js";
import { windowsShown } from "./stand-in-dialog.js";

const CODE = "c".repeat(43);
const ANSWERS: KitOptions = {
  office: {
    answer: ({ path: at }) => {
      if (at.endsWith("/connect/peek")) return { body: { person: { name: "Sam", email: "sam@example.com" } } };
      if (at.endsWith("/connect")) return { body: { credential: "paired now" } };
      return at.endsWith("/token") ? { body: { token: "token", expires: Date.now() + 86_400_000 } } : undefined;
    },
  },
};
const NEW: KitOptions = { ...ANSWERS, hooks: "none", footer: "none", installs: true, isConnected: false };
const originOf = (office: Office) => office.url.replace("ws://", "http://").replace("/data-layer", "");
const linkTo = (office: Office) => `isoplan://connect?office=${encodeURIComponent(originOf(office))}&code=${CODE}&name=Acme`;
/** So wide that the link is on one line, as the kit looks for what it typed. */
const WIDE = { cols: 260 };
/** Until the program that connects is on the computer, which opening Codex put there. */
const waitForApp = (kit: CodexKit) => expect.poll(() => fs.existsSync(connectScriptPath(kit.computer.claudeDir)), { timeout: 20_000 }).toBe(true);

test("opened with no office Isoplan writes nothing of Codex's; its link connects by way of the model, and Codex asks about the hooks once", async () => {
  const kit = await codexKit({ ...NEW, pressesConnect: true });
  const { codexHome, claudeDir } = kit.computer;
  const config = () => fs.readFileSync(configPath(codexHome), "utf8");
  kit.model.scripts.link = [isoplanToolStep("connect_office", { link: linkTo(kit.office) })];

  const first = await kit.open();
  await expect.poll(() => fs.existsSync(path.join(claudeDir, "isoplan", "agents-set-up.json")), { timeout: 20_000 }).toBe(true);
  await first.type("hello");
  await first.until(/Done\./);
  expect(fs.existsSync(hooksPath(codexHome))).toBe(false);
  expect(config()).not.toContain("status_line_provider");

  await first.type("$isoplan:connect RUN:link");
  await first.until(/Done\.[^]*Done\./, { ms: 60_000 });
  // The skill's text went to the model, which has the tool for it.
  expect(kit.model.wasTold("tell me in one short sentence that a window is opening")).toBe(true);
  expect(kit.model.toolOutputs().join()).toMatch(/Connected to 127\.0\.0\.1:\d+/);
  expect(kit.model.toolOutputs().join()).toContain("Trust all and continue");
  const host = new URL(originOf(kit.office)).host;
  // The question, and once all is done how it went.
  await expect.poll(() => windowsShown(kit.computer), { timeout: 40_000 }).toEqual([
    { title: "Connect Codex to Isoplan", text: expect.stringContaining(`Connect this computer to ${host} as Sam (sam@example.com)?`) },
    { title: "Isoplan", text: expect.stringMatching(/^Connected to .* as Sam\. .*Trust all and continue/) },
  ]);
  expect(config()).toContain("status_line_provider = { server = \"isoplan\", tool = \"footer\" }");
  expect(fs.existsSync(hooksPath(codexHome))).toBe(true);
  // The app Isoplan put in place reports to the office by itself.
  await expect.poll(() => kit.office.sent.some(({ type }) => type === "runner"), { timeout: 60_000 }).toBe(true);
  // This window has no hooks, which Codex reads as it opens.
  expect(kit.office.agents().size).toBe(0);
  expect(await first.quit()).toBe(true);

  const second = await kit.open();
  await trustAll(second);
  await second.until(/Isoplan/);
  await second.type("hello again");
  await expect.poll(() => kit.office.agents().size, { timeout: 40_000 }).toBe(1);
  expect(await second.quit()).toBe(true);

  const third = await kit.open();
  await third.type("and once more");
  await third.until(/Done\./);
  expect(third.text(true)).not.toMatch(/Hooks need review/);
  await expect.poll(() => kit.office.agents().size, { timeout: 40_000 }).toBe(2);
  // Nothing was made for Claude Code, which isn't here.
  expect(fs.readdirSync(claudeDir).filter((name) => !["isoplan", "windows-shown.jsonl"].includes(name))).toEqual([]);
});

test("once the hooks run, the command connects with no turn of the model's, and leaves nothing to approve", async () => {
  const kit = await codexKit({ ...ANSWERS, pressesConnect: true, installs: true });
  const codex = await kit.open(WIDE);
  const { host } = new URL(originOf(kit.office));
  await waitForApp(kit);
  await codex.type("$isoplan:connect");
  await codex.until(new RegExp(`This computer is connected to Isoplan at Acme \\(${host}\\)\\.`));
  await codex.type(`$isoplan:connect ${linkTo(kit.office)}`);
  await codex.until(/Connected to 127\.0\.0\.1:\d+ as\s+sam@example\.com\./, { ms: 60_000 });
  expect(codex.text(true)).not.toContain("Trust all and continue");
  expect(kit.model.requests).toEqual([]);
  await expect.poll(() => windowsShown(kit.computer).map(({ text }) => text), { timeout: 40_000 }).toEqual([expect.stringContaining("This replaces its current pairing"), expect.stringMatching(/from your next prompt\.$/)]);
});

test("connected from the office's page, the windows that are open and have Isoplan in them say so, with nothing to close", async () => {
  const kit = await codexKit({ ...ANSWERS, background: true, installs: true, isConnected: false, pressesConnect: true });
  const [had, fresh] = [await kit.open(), await kit.open()];
  await had.type("hello");
  await had.until(/Done\./);
  await fresh.until(/Isoplan\s+not connected/, { ms: 30_000 });
  await waitForApp(kit);
  // What the operating system does with the page's link.
  spawn(process.execPath, [connectScriptPath(kit.computer.claudeDir)], { cwd: kit.computer.claudeDir, env: { ...kit.computer.env, ISOPLAN_CONNECT_URL: linkTo(kit.office) }, windowsHide: true, stdio: "ignore" });
  await had.until(/Isoplan\s+acme ✓/i, { ms: 60_000 });
  await fresh.until(/Isoplan\s+acme ready/i);
});

test("a person who doesn't press Connect is told so, and nothing changes", async () => {
  const kit = await codexKit({ ...ANSWERS, installs: true });
  const codex = await kit.open(WIDE);
  await waitForApp(kit);
  await codex.type(`$isoplan:connect ${linkTo(kit.office)}`);
  await codex.until(/Not connected to[^]*cancelled/, { ms: 60_000 });
  expect(JSON.parse(fs.readFileSync(path.join(kit.computer.claudeDir, "isoplan", "pairing.json"), "utf8"))).toMatchObject({ offices: { [kit.office.url]: { "claude:acc-1": { credential: "cred" } } } });
  await codex.type("$isoplan:connect isoplan://connect?office=http://example.com&code=1&name=x");
  await codex.until(/Not connected, because[^]*https/);
  expect(windowsShown(kit.computer)).toHaveLength(1);
});
