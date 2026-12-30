// Two agents settle a conflict that git can't, as a real Codex has it (isoplan-app#490): when its agent is
// given the note, what it sends with agree_on_conflict, and the one line its person reads. What is compared and
// agreed on is tested in src/conflicts, and two real agents in a real office in the app's packages/e2e.

import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { agreeStep, lineStep, PROPOSED, withKim, type WithKim } from "./conflict-with-kim.js";
import { KEYS, shellStep, sleep, subagentStep, waitForSubagentsStep } from "./kit.js";
import { profileCount } from "./profile-count.js";
import type { Screen } from "./screen.js";
import { leave } from "./work-menus.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;
/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;
const STARTS = "Isoplan: Kim's agent and yours changed the same lines of a file. Your agent is settling it with the other one now.";
const RESOLVED = "Conflict resolved with Kim's agent · Cart total · medium";
const [KIMS, MINE, BOTH] = ["line 10, Kim's", "line 10, Sam's", "line 10, both's"];
const EDIT = lineStep("line 10", MINE);

const flat = (codex: Screen) => codex.text(true).replace(/\s+/g, " ");
const times = (text: string, of: string) => text.split(of).length - 1;
/** Nothing that was written for an agent, no lines as git marks them, and no question. While the agent works, Codex itself says which tool was called. */
const agentsText = /git can't merge|proposes the lines|<<<<<<<|(?<!Called isoplan\.)agree_on_conflict|Possible conflict|Allow/;
/** The office hears of an edit as its call is made. A turn that is ended before the edit is in the file leaves nothing to compare. */
const inItsFile = ({ kit }: WithKim) => expect.poll(() => fs.readFileSync(path.join(kit.computer.repo, "src", "cart.ts"), "utf8"), { timeout: 30_000 }).toContain(MINE);
const isIdle = ({ kit }: WithKim) => expect.poll(() => [...kit.office.agents().values()][0]?.status, { timeout: 30_000 }).toBe("idle");
/** The other side, whose agent changed the line last, proposes one that keeps both. */
async function kimProposes({ kim, bothEdited, office }: WithKim): Promise<void> {
  await kim.edited("line 10", KIMS);
  await bothEdited("kim");
  await expect.poll(async () => (await kim.given()).length, { timeout: 30_000 }).toBe(1);
  kim.clone.change(KIMS, BOTH);
  expect(await kim.says(PROPOSED)).not.toHaveProperty("failed");
  await expect.poll(() => office.sent.some(({ type, to }) => type === "conflict-told" && to.startsWith("codex:")), { timeout: 10_000 }).toBe(true);
  await sleep(1000);
}
/** Still at work when both files were compared as a whole: a line for its person comes into the conversation then, and otherwise with their next prompt. */
const onceResolved = (w: WithKim) => async () => {
  await expect.poll(() => w.office.state, { timeout: 40_000 }).toBe("resolved");
  await sleep(1500);
};
const agrees = (w: WithKim) => [lineStep(MINE, BOTH), agreeStep({ outcome: "agree", file: "src/cart.ts" }), { say: "Agreed to it.", after: onceResolved(w) }];

test.for(WINDOWS)("the agent that edited last is given both sides' lines while it works, proposes one, and its person reads one line once Kim's agrees: a session %s", async ([, background]) => {
  const w = await withKim({ background }, () => ({
    edit: [
      EDIT,
      { ...shellStep("echo on"), after: async () => (await w.edited(), await w.bothEdited("codex")) },
      lineStep(MINE, BOTH),
      agreeStep(PROPOSED),
      { say: "All done.", after: async () => (await w.kimAgrees(KIMS, BOTH), await sleep(1500)) },
    ],
  }));
  await w.kim.edited("line 10", KIMS);
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await codex.until(/All done\./, { ms: 90_000 });
  await codex.until(/Hook · Isoplan · Conflict resolved with/);
  expect(w.kit.model.toolOutputs().join("\n")).toContain("Proposed to Kim's agent.");
  const given = JSON.stringify(w.kit.model.requests.at(-1)!.input);
  expect(times(given, "git can't merge the two")).toBe(1);
  for (const line of [KIMS, MINE]) expect(given).toContain(line);
  const screen = flat(codex);
  expect(screen).toContain(`↳ Hook · Isoplan · ${RESOLVED}`);
  expect(times(screen, "Hook · Isoplan · Conflict resolved with")).toBe(1);
  expect(screen).not.toMatch(agentsText);
  // Under the prompt too, with what the lines do now, until their next prompt.
  await codex.until(/^ *Isoplan {2}Conflict resolved with Kim's agent · Cart total +▮▮▯ medium +The discount comes off first\./m);
  expect(w.office.state).toBe("resolved");
  await expect.poll(async () => (await w.kim.read()).join(), { timeout: 10_000 }).toContain("Conflict resolved with Sam's agent · Cart total · medium");
  expect(await profileCount(w.kit)).toMatchObject({ conflicts: 1 });
});

test.for(WINDOWS)("an agent that has stopped is started with one line its person can read, has the proposal whole with it, and agrees: a session %s", async ([, background]) => {
  const w = await withKim({ background }, (made) => ({ edit: [EDIT], "Your agent is settling it": agrees(made) }));
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await w.edited();
  await isIdle(w);
  const before = w.kit.model.requests.length;
  await kimProposes(w);
  await codex.until(/› Isoplan: Kim's agent and yours changed the same lines/, { ms: 40_000 });
  await expect.poll(() => w.office.state, { timeout: 40_000 }).toBe("resolved");
  await codex.until(/Hook · Isoplan · Conflict resolved with/);
  await isIdle(w);
  await sleep(LOOKED_MS);
  // The two steps and the answer after them: started once.
  expect(w.kit.model.requests).toHaveLength(before + 3);
  const screen = flat(codex);
  expect([times(screen, STARTS), times(screen, RESOLVED)]).toEqual([1, 1]);
  expect(screen).not.toMatch(agentsText);
  expect(w.kit.computer.git("diff", "--stat")).toContain("src/cart.ts");
});

test("Isoplan's app starts again after the agent proposed lines: with the key it kept, both files are still compared once Kim's agrees, and then nothing of it is kept", async () => {
  const w = await withKim({}, () => ({
    edit: [EDIT, { ...shellStep("echo on"), after: async () => (await w.edited(), await w.bothEdited("codex")) }, lineStep(MINE, BOTH), agreeStep(PROPOSED), { say: "All done." }],
    next: [{ say: "Going on." }],
  }));
  await w.kim.edited("line 10", KIMS);
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await codex.until(/All done\./, { ms: 90_000 });
  const folder = path.join(w.kit.computer.claudeDir, "isoplan", "runner", "conflicts");
  expect(fs.readdirSync(folder)).toHaveLength(1);
  const [{ secret }] = (JSON.parse(fs.readFileSync(path.join(folder, fs.readdirSync(folder)[0]!), "utf8")) as { exchanges: [{ secret: string }] }).exchanges;
  await w.startsAgain();
  await w.kimAgrees(KIMS, BOTH);
  await expect.poll(() => w.office.state, { timeout: 40_000 }).toBe("resolved");
  await codex.type("RUN:next");
  await codex.until(/Hook · Isoplan · Conflict resolved with/, { ms: 40_000 });
  expect(times(flat(codex), RESOLVED)).toBe(1);
  await expect.poll(() => fs.readdirSync(folder), { timeout: 20_000 }).toEqual([]);
  // The key was in no message, and in no log.
  expect(w.kit.office.heard(secret)).toBe(false);
  expect(w.kit.app.log()).not.toContain(secret);
});

test.for(WINDOWS)("after Esc the agent is left alone, and has the proposal with its person's next prompt: a session %s", async ([, background]) => {
  const w = await withKim({ background }, (made) => ({ edit: [EDIT, { say: "Never.", after: () => sleep(60_000) }], next: agrees(made) }));
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await w.edited();
  await inItsFile(w);
  await codex.press(KEYS.esc);
  await expect.poll(() => [...w.kit.office.agents().values()][0]?.status, { timeout: 30_000 }).not.toBe("working");
  const before = w.kit.model.requests.length;
  await kimProposes(w);
  await sleep(LOOKED_MS);
  expect(w.kit.model.requests).toHaveLength(before);
  await codex.type("RUN:next");
  await expect.poll(() => w.office.state, { timeout: 40_000 }).toBe("resolved");
  await codex.until(/Hook · Isoplan · Conflict resolved with/);
  expect(flat(codex)).not.toContain(STARTS);
  expect(flat(codex)).not.toMatch(agentsText);
});

test("a menu of Isoplan's opened while the agent works ends its turn, and once it is closed a proposal starts the agent as it would any other", async () => {
  const w = await withKim({ background: true, approvals: "on-request" }, (made) => ({ edit: [EDIT, { ...shellStep("echo one"), after: () => sleep(4000) }, { say: "Never." }], "Your agent is settling it": agrees(made) }));
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await w.edited();
  await inItsFile(w);
  await codex.type("$isoplan:menu");
  await codex.until(/Acme · member[^]*Close/, { ms: 30_000 });
  await leave(codex);
  await codex.until(/Your agent stopped for this/, { ms: 30_000 });
  await isIdle(w);
  await kimProposes(w);
  await expect.poll(() => w.office.state, { timeout: 60_000 }).toBe("resolved");
  await codex.until(/Hook · Isoplan · Conflict resolved with/);
  expect(times(flat(codex), STARTS)).toBe(1);
});

test("a subagent settles the conflict of its own edit, and the person reads its line in their session", async () => {
  const w = await withKim({}, () => ({
    lead: [subagentStep("RUN:helper"), waitForSubagentsStep(90_000)],
    helper: [EDIT, { ...shellStep("echo on"), after: async () => (await w.edited((agent) => !agent.endsWith(":lead")), await w.bothEdited("codex")) }, lineStep(MINE, BOTH), agreeStep(PROPOSED), { say: "Fitted.", after: async () => (await w.kimAgrees(KIMS, BOTH), await onceResolved(w)()) }],
  }));
  await w.kim.edited("line 10", KIMS);
  const codex = await w.kit.open();
  await codex.type("RUN:lead");
  await codex.until(/Hook · Isoplan · Conflict resolved with[^]*Done\./, { ms: 120_000 });
  expect(times(flat(codex), RESOLVED)).toBe(1);
  expect(flat(codex)).not.toMatch(agentsText);
  // Its lead heard nothing of it.
  const leads = w.kit.model.requests.filter(({ input }) => JSON.stringify(input).includes("RUN:lead"));
  expect(JSON.stringify(leads)).not.toContain("git can't merge the two");
});

test("lines longer than Codex keeps with a tool's answer come whole with the next few", async () => {
  // In a script of three bytes a character: Codex counts bytes.
  const long = "長".repeat(2500);
  const w = await withKim({}, () => ({
    edit: [EDIT, { ...shellStep("echo one"), after: async () => (await w.edited(), await w.bothEdited("codex")) }, shellStep("echo two"), shellStep("echo three"), lineStep(MINE, BOTH), agreeStep(PROPOSED)],
  }));
  await w.kim.edited("line 10", `${KIMS} ${long}`);
  const codex = await w.kit.open();
  await codex.type("RUN:edit");
  await expect.poll(() => w.kit.model.toolOutputs().join("\n"), { timeout: 90_000 }).toContain("Proposed to Kim's agent.");
  const given = JSON.stringify(w.kit.model.requests.at(-1)!.input);
  expect(times(given, "長")).toBe(2500);
  expect(given).toMatch(/Isoplan: this goes on\. [^]*Isoplan: this goes on from/);
  expect(given).not.toMatch(/Full hook output saved|tokens truncated/);
  expect(flat(codex)).not.toContain("長");
});
