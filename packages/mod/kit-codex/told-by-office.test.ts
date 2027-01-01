// What the office has for a session's agent besides conflicts: that a handover its person made was
// rejected, and a reply to a question of its own that came after it had stopped waiting. A real agent has
// each once, and its person never sees more of it than is written for them.

import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { codexKit, KEYS, shellStep, sleep, type CodexKit, type KitOptions } from "./kit.js";
import type { Step } from "./scripted-model.js";
import type { Screen } from "./screen.js";
import { tellWhereCodexIs } from "./where-codex-is.js";
import { chooseByNumber, leave } from "./work-menus.js";

const REJECTED = 'Isoplan: Kim rejected your handover in app: "I am away this week"';
const REPLY_LINE = /› Isoplan: a reply to your question to the earlier session has come/;
/** Longer than Codex takes to look for a queued line, which is every ten seconds in a window of its own. */
const LOOKED_MS = 12_000;

/** A Codex window whose agent has worked on `steps`. */
async function working(steps: (kit: () => CodexKit) => Step[], o: KitOptions = {}): Promise<{ kit: CodexKit; codex: Screen }> {
  const kit: CodexKit = await codexKit(o, { work: steps(() => kit) });
  await tellWhereCodexIs(kit.computer);
  const codex = await kit.open();
  await codex.type("RUN:work");
  return { kit, codex };
}

const agent = (kit: CodexKit) => [...kit.office.agents().values()][0];
const isIdle = (kit: CodexKit) => expect.poll(() => agent(kit)?.status, { timeout: 30_000 }).toBe("idle");
async function rejected(kit: CodexKit): Promise<void> {
  await expect.poll(() => agent(kit)?.session, { timeout: 30_000 }).toBeTruthy();
  kit.office.sayToApp({ type: "handovers", v, waiting: [], given: [], took: [], rejected: [{ id: "h7k2", session: agent(kit)!.session, by: "Kim", repo: "app", reason: "I am away this week", at: new Date().toISOString() }] });
}
const replied = (kit: CodexKit) => kit.office.say({ type: "asked", v, question: "q1", text: "Why a table?", state: "answered", answer: "For the audit.", owner: "Kim" });
/** How often the model was given `text`, as its last request has it. */
const timesTold = (kit: CodexKit, text: string) => JSON.stringify(kit.model.requests.at(-1)!.input).split(JSON.stringify(text).slice(1, -1)).length - 1;

test("a rejection that comes while the agent works is in front of it with its next step, once", async () => {
  const { kit, codex } = await working((of) => [{ ...shellStep("echo one"), after: () => rejected(of()) }, shellStep("echo two"), shellStep("echo three")]);
  await codex.until(/Done\./, { ms: 60_000 });
  expect(timesTold(kit, REJECTED)).toBe(1);
  await codex.until(/Kim rejected your handover in app/);
  await expect.poll(() => kit.office.sent.some(({ type }) => type === "handover-rejection-seen"), { timeout: 10_000 }).toBe(true);
});

test("a rejection that comes as the agent has nothing to do starts nothing, and is in front of it with the person's next prompt, once", async () => {
  const { kit, codex } = await working(() => []);
  await isIdle(kit);
  const before = kit.model.requests.length;
  await rejected(kit);
  await codex.until(/Kim rejected your handover in app/);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  await codex.type("go on");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(before + 1);
  await codex.type("and on");
  await expect.poll(() => kit.model.requests.length, { timeout: 20_000 }).toBe(before + 2);
  expect(timesTold(kit, REJECTED)).toBe(1);
});

test.each([
  ["as a menu,", "on-request", leave],
  ["as a numbered list, where Codex shows no menus,", "never", (codex: Screen) => chooseByNumber(codex, "Close")],
] as const)("$isoplan:menu opens the handovers that were rejected first, %s and the notice stays until the person's next prompt for their agent", async (_, approvals, close) => {
  const { kit, codex } = await working(() => [], { approvals });
  await isIdle(kit);
  await rejected(kit);
  await codex.until(/Kim rejected your handover in app/);
  await codex.type("$isoplan:menu");
  await codex.until(/Your handovers that were rejected[^]*Dismiss/);
  await close(codex);
  await expect.poll(() => codex.footer(), { timeout: 10_000 }).toMatch(/Kim rejected your handover in app/);
  await codex.type("go on");
  await expect.poll(() => codex.footer(), { timeout: 20_000 }).toMatch(/Isoplan\s+Acme ✓/);
});

test.each([
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
])("a late reply starts an agent that has stopped, with one line its person sees too and the reply unseen by them, in a session %s", async (_, background) => {
  const { kit, codex } = await working(() => [], { background });
  await isIdle(kit);
  const before = kit.model.requests.length;
  replied(kit);
  await expect.poll(() => kit.model.wasTold("> For the audit."), { timeout: 40_000 }).toBe(true);
  await codex.until(REPLY_LINE);
  expect(codex.text(true)).not.toContain("For the audit.");
  await expect.poll(() => kit.office.sent.filter(({ type }) => type === "asked-ack"), { timeout: 20_000 }).toMatchObject([{ question: "q1" }]);
  // The office may not have heard that in time, and says it again.
  await isIdle(kit);
  replied(kit);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before + 1);
});

test("a late reply starts nothing after the person stopped the turn, and goes with their next prompt", async () => {
  const { kit, codex } = await working(() => [{ say: "Never.", after: () => sleep(60_000) }]);
  await expect.poll(() => agent(kit)?.status, { timeout: 30_000 }).toBe("working");
  await codex.press(KEYS.esc);
  await expect.poll(() => agent(kit)?.status, { timeout: 30_000 }).not.toBe("working");
  const before = kit.model.requests.length;
  replied(kit);
  await sleep(LOOKED_MS);
  expect(kit.model.requests).toHaveLength(before);
  expect(kit.office.sent.some(({ type }) => type === "asked-ack")).toBe(false);
  await codex.type("go on");
  await expect.poll(() => kit.model.wasTold("> For the audit."), { timeout: 30_000 }).toBe(true);
});
