// "Start a new session to take it", as Isoplan tells who has a session at work when a handover comes. They
// close Codex and open it again, or go on to a new session in the same window, and press 1: the session they
// left counts as working in its folder no more, so the work is checked out there. One that is still open
// does count, however long nothing was done in it and whatever else its window shows meanwhile, and the
// work goes in a folder beside it.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { HANDOVER_BRANCH, handoverOffice } from "./handover-office.js";
import { stopBackgroundServer } from "./background-server.js";
import { codexKit, KEYS, sleep, subagentStep, waitForSubagentsStep, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";
import { shareRepo } from "./shared-repos.js";

const REPORTED = /Isoplan\s+Acme ✓/;
const OFFERED = /Handover from Kim[^]*1 Take it/;
const TAKEN = /↳ Hook · Isoplan · Took over Kim's handover · Refund button/;
const BESIDE = /another\s+session\s+works\s+in\s+this\s+folder/;

/** A session at work in the repo, with Kim's handover waiting for its person. */
async function working(o: KitOptions = {}, prompt = "hello"): Promise<{ kit: CodexKit; codex: Screen; branch: () => string }> {
  const office = handoverOffice();
  const kit = await codexKit({ ...o, office: office.options }, { sub: [subagentStep("say hi"), waitForSubagentsStep(5000)] });
  const { remote, push } = shareRepo(kit.computer, kit.computer.repo, "app");
  const commit = push(HANDOVER_BRANCH, "refund.ts", "export const refund = 1;\n");
  const codex = await kit.open();
  await atWork(codex, prompt);
  office.wait(kit.office, { title: "Refund button", brief: "Goal: the refund button.", repos: [{ path: ".", remote, branch: HANDOVER_BRANCH, commit }] });
  await codex.until(/Handover from Kim/, { ms: 40_000 });
  return { kit, codex, branch: () => kit.computer.git("branch", "--show-current") };
}

async function atWork(codex: Screen, prompt: string): Promise<void> {
  await codex.type(prompt);
  await codex.until(REPORTED, { ms: 60_000 });
}

/** They press 1 as soon as it is offered. */
async function take(codex: Screen): Promise<string> {
  await codex.until(OFFERED, { ms: 40_000 });
  await codex.type("1");
  await codex.until(TAKEN, { ms: 60_000 });
  return codex.text(true);
}

test.each<[string, KitOptions, (codex: Screen) => Promise<unknown>]>([
  ["Codex closed", { background: true }, (codex) => codex.quit()],
  ["Codex closed, where each window holds its own session,", {}, (codex) => codex.quit()],
  ["the terminal closed", { background: true }, async ({ pid }) => process.kill(pid)],
])("%s and opened again: 1 checks the work out in the same folder", { timeout: 240_000 }, async (_, o, close) => {
  const { kit, codex, branch } = await working(o);
  await close(codex);
  const said = await take(await kit.open());
  expect(said).not.toMatch(BESIDE);
  expect(branch()).toBe(HANDOVER_BRANCH);
});

test.each<[string, KitOptions]>([
  ["/new", { background: true }],
  ["/clear", {}],
])("%s in the same window: 1 checks the work out in the same folder", { timeout: 240_000 }, async (command, o) => {
  const { codex, branch } = await working(o);
  await codex.type(command);
  await sleep(1500);
  // It asks where the new one is to run; the folder it is in comes first.
  if (/Where should the new conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  const said = await take(codex);
  expect(said).not.toMatch(BESIDE);
  expect(branch()).toBe(HANDOVER_BRANCH);
});

test("a session that is open and quiet still counts, though another window closes: the work goes beside its folder", { timeout: 300_000 }, async () => {
  const { kit, branch } = await working({ background: true });
  const live = path.join(kit.computer.claudeDir, "isoplan", "live");
  const other = await kit.open();
  await other.type("hello from the other");
  await other.until(/Done\./);
  // One that closes sooner than anyone closes one isn't known to have been open (runner/closed-windows.ts).
  await sleep(4000);
  await expect.poll(() => fs.readdirSync(live).length, { timeout: 40_000 }).toBe(2);
  expect(await other.quit()).toBe(true);
  await expect.poll(() => fs.readdirSync(live).length, { timeout: 10_000 }).toBe(1);
  // Longer than a session that Codex says nothing of any more counts.
  await sleep(35_000);
  expect(fs.readdirSync(live)).toHaveLength(1);
  const said = await take(await kit.open());
  expect(said).toMatch(BESIDE);
  expect(branch()).toBe("voucher-fix");
});

const SUBAGENTS = { next: "\x1b[1;3D", back: "\x1b[1;3C" };

test.each<[string, KitOptions, string, (codex: Screen, kit: CodexKit) => Promise<unknown>, (codex: Screen) => Promise<unknown>]>([
  [
    "whose subagent is on the screen",
    {},
    "RUN:sub",
    async (codex) => {
      await codex.until(/• Done\./, { ms: 40_000 });
      await codex.press(SUBAGENTS.next);
      await codex.until(/Viewing sub-agent/);
      await sleep(35_000);
    },
    (codex) => codex.press(SUBAGENTS.back),
  ],
  [
    "with a side chat beside it",
    { background: true },
    "hello",
    async (codex) => {
      await codex.type("/side");
      await codex.until(/Side chat/);
      await sleep(35_000);
    },
    // It asks whether to put the side chat away for good: with a list, and in Codex 0.178 with two buttons.
    async (codex) => {
      await codex.press(KEYS.ctrlC);
      await codex.until(/2\. Yes, archive|Cancel +Archive/);
      if (codex.text().includes("2. Yes, archive")) return codex.press("2");
      await codex.press("\x1b[C");
      await codex.press(KEYS.enter);
    },
  ],
  [
    "that waits for Codex's background server",
    { background: true },
    "hello",
    async (_codex, kit) => {
      stopBackgroundServer(kit.computer);
      await sleep(12_000);
    },
    // The window opened to take it started it again.
    (codex) => codex.until(REPORTED, { ms: 40_000 }),
  ],
])("a session %s is open: the work goes beside its folder", { timeout: 300_000 }, async (_, o, prompt, enter, leave) => {
  const { kit, codex, branch } = await working(o, prompt);
  await enter(codex, kit);
  const said = await take(await kit.open());
  // Codex doesn't close from there as from its prompt.
  await leave(codex);
  expect(said).toMatch(BESIDE);
  expect(branch()).toBe("voucher-fix");
});
