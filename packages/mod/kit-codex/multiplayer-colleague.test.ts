// A colleague's session in a multiplayer session (isoplan-app#530) in real Codex, once it has joined: its
// agent reads the owner's conversation along without a turn of its own and without its person seeing it,
// sends what they say and starts for what became of that; and it goes on so after Isoplan's app or Codex
// was started again, and with another session in the same window.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { invitationOffice } from "./invitation-office.js";
import { codexKit, editStep, isoplanToolStep, KEYS, shellStep, sleep, subagentStep, waitForSubagentsStep, type CodexKit, type KitOptions } from "./kit.js";
import type { Screen } from "./screen.js";
import type { Step } from "./scripted-model.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;
/** For what the office said to have reached Isoplan's app: nothing shows when it has. */
const CAME_MS = 1500;
const IN_IT = /Isoplan\s+Multiplayer with Adam/;
const NEWS = "Isoplan: there is news of what you sent Adam. Your agent will say what it is.";

async function joined(scripts: Record<string, Step[]> = {}, o: KitOptions = {}) {
  const adam = invitationOffice();
  const kit = await codexKit({ ...o, office: adam.options }, scripts);
  adam.invites(kit.office);
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.until(/Adam invites you/, { ms: 40_000 });
  await codex.type("1");
  await codex.until(/Joined Adam[^]*Done\./, { ms: 60_000 });
  await expect.poll(() => kit.office.sent.some((m) => m.type === "full" && JSON.stringify(m).includes('"multiplayer":true')), { timeout: 30_000 }).toBe(true);
  await isIdle(kit);
  return { adam, kit, codex };
}
const isIdle = (kit: CodexKit) => expect.poll(() => [...kit.office.agents().values()][0]?.status, { timeout: 30_000 }).toBe("idle");
/** Types `prompt`, which no script plays, and waits for the answer. */
async function ask(codex: Screen, prompt: string): Promise<void> {
  await codex.type(prompt);
  await codex.until(new RegExp(`› ${prompt.replace(/\W/g, "\\$&")}[^]*Done\\.`), { ms: 40_000, all: true });
}
const leftInFiles = ({ adam }: Awaited<ReturnType<typeof joined>>) => fs.existsSync(path.join(os.tmpdir(), "hook_outputs", adam.session()!.replace("codex:", "")));

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("the owner's conversation is in front of the agent with its next step or its person's next prompt, never by a turn, and the person sees nothing of it, in a session %s", async (_, background) => {
  const scripts: Record<string, Step[]> = {};
  const all = await joined(scripts, { background });
  const { adam, kit, codex } = all;
  const says = async (...texts: string[]) => (adam.says(...texts), await sleep(CAME_MS));
  scripts.look = [
    { ...shellStep("echo one"), after: () => says("WITH-A-TOOL") },
    { say: "All done.", after: () => says("AS-IT-ENDS") },
  ];
  await says("WHILE-IDLE", "HIS-AGENTS-ANSWER");
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(1);
  await codex.type("RUN:look");
  await codex.until(/All done\./, { ms: 60_000 });
  await isIdle(kit);
  await sleep(LOOKED_MS);
  // The brief, the prompt and the tool's answer: the turn ended as any does.
  expect(kit.model.requests).toHaveLength(3);
  expect(JSON.stringify(kit.model.requests[1])).toMatch(/WHILE-IDLE[^]*HIS-AGENTS-ANSWER/);
  expect(["WITH-A-TOOL", "AS-IT-ENDS"].map((text) => kit.model.wasTold(text))).toEqual([true, false]);
  expect(kit.app.keeps("AS-IT-ENDS")).toBe(false);
  await ask(codex, "What do they say?");
  expect(kit.model.wasTold("AS-IT-ENDS")).toBe(true);
  // Each once, in the newest request, which has the whole session.
  for (const text of ["WHILE-IDLE", "HIS-AGENTS-ANSWER", "WITH-A-TOOL", "AS-IT-ENDS"]) expect(JSON.stringify(kit.model.requests.at(-1)).split(text)).toHaveLength(2);
  expect(codex.text(true)).not.toMatch(/WHILE-IDLE|HIS-AGENTS|WITH-A-TOOL|AS-IT-ENDS|Blocked by hook/);
  expect(leftInFiles(all)).toBe(false);
});

test("a lot of it in a script of three bytes a character goes in whole, over a few answers, and nothing of it is left in a file", async () => {
  const all = await joined({ look: Array.from({ length: 12 }, (_, i) => shellStep(`echo ${i}`)) });
  const { adam, kit, codex } = all;
  adam.says("請".repeat(7990), "問".repeat(7990));
  await sleep(CAME_MS);
  await codex.type("RUN:look");
  await codex.until(/RUN:look[^]*Done\./, { ms: 90_000, all: true });
  const last = JSON.stringify(kit.model.requests.at(-1)!.input);
  expect(["請", "問"].map((character) => last.split(character).length - 1)).toEqual([7990, 7990]);
  expect(last).not.toMatch(/Full hook output saved|tokens truncated/);
  expect(leftInFiles(all)).toBe(false);
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-heard-taken").length, { timeout: 20_000 }).toBeGreaterThan(0);
  expect(codex.text(true)).not.toContain("請");
});

test("what the person says goes to the owner's agent, and what became of it starts the idle session with one plain line; in that turn the agent sends nothing by itself, nor does a subagent", async () => {
  const send = isoplanToolStep("multiplayer_send_point", { kind: "blocker", text: "Orders lock after an hour.", reason: "orders.ts line 12" });
  const { adam, kit, codex } = await joined({ tell: [send], help: [subagentStep("RUN:tell"), waitForSubagentsStep(30_000)], "there is news of what you sent": [send, { say: "Adam's agent moved it before the lock." }] });
  await codex.type("RUN:help");
  await expect.poll(() => kit.model.toolOutputs().join(), { timeout: 60_000 }).toContain("not a subagent");
  await codex.until(/RUN:help[^]*Done\./, { ms: 60_000 });
  expect(adam.points()).toEqual([]);
  await codex.type("RUN:tell");
  await codex.until(/RUN:tell[^]*Done\./, { ms: 40_000 });
  expect(adam.points()).toMatchObject([{ kind: "blocker", text: "Orders lock after an hour.", reason: "orders.ts line 12" }]);
  await isIdle(kit);
  adam.outcome(adam.points()[0]!.id, { state: "used", by: "agent", words: "MOVED-IT-BEFORE-THE-LOCK", proof: "read orders.ts" });
  await codex.until(/› Isoplan: there is news of what you sent Adam\. Your agent will say what it is\.[^]*Adam's agent moved it before the lock\./, { ms: 60_000 });
  expect(kit.model.wasTold("MOVED-IT-BEFORE-THE-LOCK")).toBe(true);
  expect(kit.model.toolOutputs().at(-1)).toContain("Ask your person first");
  expect(adam.points()).toHaveLength(1);
  expect(codex.text(true)).not.toContain("MOVED-IT");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "multiplayer-point-shown"), { timeout: 20_000 }).toHaveLength(1);
  await sleep(LOOKED_MS);
  expect(codex.text(true).split(NEWS.slice(0, 40))).toHaveLength(2);
});

test("it goes on after Isoplan's app was started again and after codex resume; away, back and the end show in the footer, and the agent has each with the next prompt", async () => {
  const { adam, kit, codex } = await joined();
  adam.tell({ otherAway: true, listening: true });
  await codex.until(/Multiplayer with Adam · their session is closed or offline now/, { ms: 40_000 });
  adam.says("BEFORE-THE-APP-STOPPED");
  await sleep(CAME_MS);
  await kit.app.stop();
  await sleep(1000);
  await kit.app.start();
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "full").length, { timeout: 60_000 }).toBeGreaterThan(1);
  await sleep(CAME_MS);
  await ask(codex, "Is he there?");
  expect(["BEFORE-THE-APP-STOPPED", "Adam's session is closed or offline now."].map((text) => kit.model.wasTold(text))).toEqual([true, true]);
  adam.tell({ otherAway: undefined });
  adam.says("SINCE-IT-CAME-BACK");
  await sleep(CAME_MS);
  await codex.until(IN_IT);
  expect(codex.footer()).not.toContain("offline");
  await ask(codex, "And now?");
  expect(["SINCE-IT-CAME-BACK", "Adam's session is connected now."].map((text) => kit.model.wasTold(text))).toEqual([true, true]);
  expect(await codex.quit()).toBe(true);

  const again = await kit.open({ args: ["resume", "--last"] });
  await again.until(IN_IT, { ms: 40_000 });
  adam.says("AFTER-RESUME");
  await sleep(CAME_MS);
  await ask(again, "What did I miss?");
  expect(kit.model.wasTold("AFTER-RESUME")).toBe(true);
  await isIdle(kit);
  const before = kit.model.requests.length;
  adam.tell({ state: "ended", listening: false, ended: "Adam ended it.", news: true });
  await again.until(/Your multiplayer session with Adam ended: Adam ended it\./, { ms: 40_000 });
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  await ask(again, "Thanks");
  expect(kit.model.wasTold("the multiplayer session with Adam has ended. The reason: Adam ended it.")).toBe(true);
  await again.until(/Multiplayer with Adam has ended/);
  expect(again.text(true)).not.toMatch(/AFTER-RESUME|SINCE-IT-CAME-BACK/);
});

test("its person ends it in $isoplan:menu: the office hears, and what the owner says from then on doesn't reach the agent", async () => {
  const { adam, kit, codex } = await joined();
  await codex.type("$isoplan:menu");
  await codex.until(/1\. End it/, { ms: 40_000 });
  await codex.type("1");
  await codex.until(/1\. Yes, end it/i);
  adam.says("JUST-BEFORE");
  await sleep(CAME_MS);
  await codex.type("1");
  await codex.until(/Your multiplayer session with Adam ended\. To change the code, open a new Codex session: your agent here is told not\s+to\./, { ms: 40_000 });
  expect(kit.office.sent.filter(({ type }) => type === "multiplayer-end")).toHaveLength(1);
  await sleep(CAME_MS);
  await ask(codex, "Thanks");
  // Said once.
  expect(codex.text(true).split("Your multiplayer session with Adam ended")).toHaveLength(2);
  expect([kit.model.wasTold("JUST-BEFORE"), kit.model.wasTold("the multiplayer session with Adam has ended")]).toEqual([false, true]);
});

test.each<[string, KitOptions]>([
  ["/new", { background: true }],
  ["/clear", {}],
])("%s in the same window is a session of its own: it may change the code and hears nothing, and says where the other one stayed", async (command, o) => {
  const { adam, kit, codex } = await joined({ edit: [editStep("*** Update File: cart.ts\n@@\n-export const total = 1;\n+export const total = 2;")] }, o);
  await codex.type(command);
  await sleep(1500);
  if (/Where should the new conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await codex.until(/Isoplan\s+Acme ready/, { ms: 40_000 });
  adam.says("FOR-THE-OTHER");
  await sleep(CAME_MS);
  await codex.type("RUN:edit");
  await codex.until(/RUN:edit[^]*Done\./, { ms: 40_000 });
  expect(fs.readFileSync(path.join(kit.computer.repo, "cart.ts"), "utf8").trim()).toBe("export const total = 2;");
  await codex.until(/multiplayer session with Adam stayed with your earlier conversation/, { ms: 60_000 });
  expect(kit.model.wasTold("FOR-THE-OTHER")).toBe(false);
});

test("a fork of it says that it is a copy, and hears nothing", async () => {
  const { adam, kit, codex } = await joined({}, { background: true });
  await codex.type("/fork");
  await sleep(3000);
  if (/Where should the (new|forked) conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(2000);
  await ask(codex, "Whose am I?");
  await codex.until(/Copy of a multiplayer session with Adam/, { ms: 40_000 });
  adam.says("FOR-THE-OTHER");
  await sleep(CAME_MS);
  await ask(codex, "What do they say?");
  expect(kit.model.wasTold("FOR-THE-OTHER")).toBe(false);
});
