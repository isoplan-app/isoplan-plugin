// A colleague's messages in the owner's Codex session (isoplan-app#530), in real Codex: the owner reads each
// in a line, their agent is given it, whether it works or has stopped, and gives it an outcome; one it
// doesn't answer is asked about twice, then left to the owner; and what the owner wants on it counts only
// in their own words.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { isoplanToolStep, shellStep, sleep, type CodexKit, type KitOptions } from "./kit.js";
import { ownersSession } from "./owners-session.js";

const HOWS: [string, KitOptions][] = [
  ["as Codex opens one by default", { background: true }],
  ["in a window of its own", {}],
  ["whose approvals Codex's reviewer gives", { approvals: "auto-review" }],
];
const soon = { timeout: 30_000, interval: 200 };
const ONE = "mpp-000000000001";
const outcome = (args: object) => isoplanToolStep("multiplayer_give_outcome", { point: ONE, ...args });
const outcomes = ({ office }: CodexKit) => office.sent.filter(({ type }) => type === "multiplayer-give-outcome");
const shown = ({ office }: CodexKit) => office.sent.filter(({ type }) => type === "multiplayer-point-shown").map(({ point, revision }) => [point, revision]);
/** The files that Isoplan keeps on the computer with `text` in them. */
function keeping({ computer }: CodexKit, text: string): string[] {
  const folder = path.join(computer.claudeDir, "isoplan");
  const files = (fs.readdirSync(folder, { recursive: true }) as string[]).map((file) => path.join(folder, file));
  return files.filter((file) => fs.statSync(file).isFile() && fs.readFileSync(file, "utf8").includes(text));
}
/** Where Codex leaves what a hook gave its agent, when that was too long for it. */
const cutShort = (id: string) => fs.existsSync(path.join(os.tmpdir(), "hook_outputs", id));

test.each(HOWS)("one that comes once the agent has stopped starts it, and it says what it did with it: a session %s", async (_, how) => {
  const { kit, codex, adam, id } = await ownersSession(how, { "a message from Adam has come": [outcome({ outcome: "used", words: "The button shows only on settled orders.", proof: "payments.test.ts" }), { say: "I took that in." }] });
  await sleep(3000);
  adam.sends(kit.office, { kind: "blocker", text: "You can't refund an order that hasn't settled.", reason: "The payment API refuses it." });
  await codex.until(/Isoplan: a message from Adam has come\. Read it and answer it\.[^]*I took that in\./, { ms: 60_000 });
  await codex.until(/Isoplan · Adam: You can't do that\. You can't refund an order that hasn't settled\./);
  expect(outcomes(kit)).toEqual([expect.objectContaining({ point: ONE, outcome: "used", words: "The button shows only on settled orders.", proof: "payments.test.ts" })]);
  expect(shown(kit)).toEqual([[ONE, 1]]);
  expect(kit.model.wasTold("The payment API refuses it.")).toBe(true);
  // How it is to be answered is for the agent alone.
  expect(codex.text(true)).not.toMatch(/Check the reason now|Its id, for/);
  expect([keeping(kit, "hasn't settled"), cutShort(id)]).toEqual([[], false]);
  await sleep(12_000);
  expect(codex.text(true).match(/Adam: You can't do that/g)).toHaveLength(1);
  expect(codex.text(true).match(/a message from Adam has come/g)).toHaveLength(1);
});

test("one that comes while the agent works reaches it with its next tool call, of each kind", async () => {
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex, adam } = await ownersSession({}, { busy: [{ ...shellStep("echo one"), after: () => held }, outcome({ outcome: "used", words: "Noted." }), outcome({ point: "mpp-000000000002", outcome: "answered", words: "Yes, both." }), { say: "All of it done." }] });
  await codex.type("RUN:busy");
  await sleep(1500);
  adam.sends(kit.office, { kind: "heads-up", text: "The refund table is renamed on Monday." });
  adam.sends(kit.office, { kind: "question", text: "Does it work for guests?" });
  await sleep(1500);
  goOn();
  await codex.until(/All of it done\./, { ms: 60_000 });
  expect(outcomes(kit).map(({ point, outcome: what }) => [point, what])).toEqual([[ONE, "used"], ["mpp-000000000002", "answered"]]);
  await codex.until(/Adam: Be aware of this\. The refund table is renamed on Monday\./);
  await codex.until(/Adam: A question\. Does it work for guests\?/);
  await sleep(12_000);
  expect(codex.text(true)).not.toContain("has come. Read it");
});

test("more than fits with one answer of a tool's comes in parts, whole, and none of it is left on the computer", async () => {
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const step = shellStep("echo on");
  const { kit, codex, adam, id } = await ownersSession({}, { busy: [{ ...step, after: () => held }, step, step, step, { say: "Read it all." }] });
  await codex.type("RUN:busy");
  await sleep(1500);
  const long = (nth: number) => `Number ${nth} ${"longer ".repeat(200)}ends ${nth}`;
  for (let i = 1; i <= 7; i++) adam.sends(kit.office, { kind: "blocker", text: long(i), reason: `Because of ${i} ${"reasons ".repeat(170)}so ${i}` });
  await sleep(2500);
  goOn();
  await codex.until(/Read it all\./, { ms: 60_000 });
  for (let i = 1; i <= 7; i++) await expect.poll(() => [kit.model.wasTold(`ends ${i}`), kit.model.wasTold(`so ${i}`)], soon).toEqual([true, true]);
  expect(cutShort(id)).toBe(false);
  expect(keeping(kit, "longer longer")).toEqual([]);
});

test("a choice is the owner's: their agent asks, and only words they typed count, however it quotes them", async () => {
  const choices = [{ label: "Use a table", description: "Adam's way." }, { label: "Keep the list", description: "As now." }];
  const chose = (owner_said: string) => outcome({ outcome: "owner-chose", choice: "Use a table", words: "It becomes a table.", owner_said });
  const { kit, codex, adam } = await ownersSession({}, { "a message from Adam has come": [outcome({ outcome: "owner-chooses", words: "I build a list, as you asked." }), { say: "Adam would use a table. Table or list?" }], "go with Adam": [chose("Yes, use a table, that is better"), chose("go with Adam on this one"), { say: "A table it is." }] });
  await sleep(3000);
  adam.sends(kit.office, { kind: "different-approach", text: "I'd use a table.", reason: "It sorts." });
  await codex.until(/Table or list\?/, { ms: 60_000 });
  adam.sends(kit.office, { id: ONE, kind: "different-approach", text: "I'd use a table.", choices });
  await sleep(2000);
  await codex.type("OK, go with Adam on this one then");
  await codex.until(/A table it is\./, { ms: 40_000 });
  expect(outcomes(kit).map(({ outcome: what, ownerSaid }) => [what, ownerSaid])).toEqual([["owner-chooses", undefined], ["owner-chose", "go with Adam on this one"]]);
  expect(adam.point(ONE)).toMatchObject({ state: "used", by: "owner", choice: "Use a table" });
});

test("what the owner chose on the floor starts their agent with it", async () => {
  const { kit, codex, adam } = await ownersSession({}, { "a message from Adam has come": [outcome({ outcome: "owner-chooses", words: "I build a list." }), { say: "Table or list?" }], "message is decided": [{ say: "Doing that." }] });
  await sleep(3000);
  adam.sends(kit.office, { kind: "different-approach", text: "I'd use a table.", reason: "It sorts." });
  await codex.until(/Table or list\?/, { ms: 60_000 });
  adam.sends(kit.office, { id: ONE, kind: "different-approach", text: "I'd use a table.", state: "used", by: "owner", words: "A table, but only on wide screens." });
  await codex.until(/what to do about Adam's message is decided[^]*Doing that\./, { ms: 60_000 });
  expect(kit.model.wasTold("only on wide screens")).toBe(true);
  expect(codex.text(true)).not.toContain("only on wide screens");
});

test("one the agent gives no outcome is asked about twice, then waits for the owner", async () => {
  const { kit, codex, adam } = await ownersSession();
  await sleep(3000);
  adam.sends(kit.office, { kind: "question", text: "Does it work for guests?" });
  await expect.poll(() => outcomes(kit), { timeout: 120_000, interval: 500 }).toEqual([expect.objectContaining({ point: ONE, outcome: "asking-owner" })]);
  await sleep(12_000);
  expect(codex.text(true).match(/a message from Adam has come/g)).toHaveLength(1);
  expect(codex.text(true).match(/Adam is still waiting for an answer/g)).toHaveLength(2);
  expect(outcomes(kit)).toHaveLength(1);
  // The agent hears of it with its person's next prompt, and has something to ask them.
  await codex.type("anything new?");
  await expect.poll(() => kit.model.wasTold("is waiting for your person now"), soon).toBe(true);
});
