import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { PROTOCOL_VERSION, type EmployeeDraftDecidedMessage } from "@isoplan/protocol";
import { tempRoot } from "../data-layer/fixture.js";
import { createEmployeeDraftsHere, STOPPED_AFTER_APPROVAL } from "./employee-drafts-here.js";
import { ADAM, draftTo, GROUNDS, RECORD, setUpEmployee, until, type EmployeeRule } from "./employee-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
for (const [k, v] of Object.entries({ GIT_AUTHOR_NAME: "Adam", GIT_AUTHOR_EMAIL: "adam@example.invalid", GIT_COMMITTER_NAME: "Adam", GIT_COMMITTER_EMAIL: "adam@example.invalid" })) vi.stubEnv(k, v);
vi.setConfig({ testTimeout: 180000 });

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

const RUN = "Today's run";
async function started(rules: EmployeeRule[], o: Parameters<typeof setUpEmployee>[0] = {}) {
  const s = await setUpEmployee({ rules: [...GROUNDS, ...rules], ...o });
  closing.push(s.close);
  await s.ready();
  return s;
}
type S = Awaited<ReturnType<typeof started>>;
async function runAt(s: S, iso: string) {
  const before = s.e().runs!.listing().ended.length;
  s.clock.t = Date.parse(iso);
  await until(async () => (await s.e().runs!.tick(), s.e().runs!.listing().ended.length > before && !s.e().runs!.running()), 90000, `the run at ${iso}`);
  return s.e().runs!.listing().ended[0]!;
}
const idOf = (s: S, address: string) => s.e().drafts.toSend().flatMap((x) => x.drafts).find((d) => d.to?.address === address)!.id;
const rejected = (s: S) => JSON.parse(fs.readFileSync(path.join(s.dir, "rejected-for-the-next-run.json"), "utf8")).recipients.map((r: { address: string }) => r.address);

// One draft on its own, its run ended, for the tests of the drafts alone.
async function oneDraft(afterApproval: boolean) {
  const dir = path.join(tempRoot(), "employee");
  const clock = { t: Date.parse("2026-11-26T09:00:00Z") };
  const make = () => createEmployeeDraftsHere({ dir, account: () => ADAM, afterApproval: () => afterApproval, now: () => clock.t, log: () => {} });
  const d = make();
  await d.load();
  const answers = { "adams-writing": [{ question: "How does Adam open?", answer: "With their newest project.", files: [{ path: "voice.md" }] }] };
  expect(await d.leave("r1", { text: "Hello Ana.", to: { name: "Ana", address: "ana@agency.example" } }, 10, answers)).toBe("Left draft 1 of 10.");
  await d.endRun("r1", { held: new Set(), expiresAt: "2026-11-28T09:00:00.000Z", outcome: "ran" });
  const id = d.toSend()[0]!.drafts[0]!.id;
  const decided = (decision: EmployeeDraftDecidedMessage["decision"], more: Record<string, unknown> = {}) => d.decide({ type: "employee-draft-decided", v: PROTOCOL_VERSION, key: "adams-outreach", expertRecordId: RECORD, draft: id, by: ADAM, at: "2026-11-26T10:00:00.000Z", decision, ...more } as EmployeeDraftDecidedMessage);
  return { dir, clock, make, d, id, decided };
}

test("approved: answered and applied once, only for its owner; approved after an edit, its owner's change is kept and waits to be learned from, and an edit that changed nothing is an approval as it was left; skipped is only that", async () => {
  const s = await started([{ kind: "fork", text: RUN, calls: ["ana", "bo", "cy", "di"].map((n) => draftTo(`${n}@agency.example`)), reply: "done" }]);
  await runAt(s, "2026-11-26T09:01:00Z");
  const ana = idOf(s, "ana@agency.example");
  const bo = idOf(s, "bo@agency.example");
  const cy = idOf(s, "cy@agency.example");
  expect(await s.decided("approved", ana)).toEqual({});
  expect(await s.decided("approved", ana)).toEqual({});
  // Another account's decision is refused.
  expect(await s.employees.decide("adams-outreach", { type: "employee-draft-decided", v: PROTOCOL_VERSION, key: "adams-outreach", expertRecordId: RECORD, draft: bo, by: { id: "claude:acc-valentina", name: "Valentina" }, at: "2026-11-26T10:00:00.000Z", decision: "approved" })).toEqual({ refused: "not-yours" });

  expect(await s.decided("approved", bo, { edited: { text: "Hello Bo, a shorter one.", subject: "A question" } })).toEqual({});
  await s.decided("approved", cy, { edited: { text: "Hello from Adam, for cy@agency.example.", subject: "A question" } });
  await s.decided("skipped", idOf(s, "di@agency.example"));
  expect(s.e().drafts.toLearn().map((d) => [d.draft.id, d.decision!.edited])).toEqual([[bo, { text: "Hello Bo, a shorter one.", subject: "A question" }]]);
  // Its job says nothing of what happens after approval: nothing waits to be finished.
  expect(s.e().drafts.toFinish()).toEqual([]);
  expect(s.e().drafts.waiting()).toBe(0);
  expect(rejected(s)).toEqual([]);
});

test("rejected: the recipient and correction go to the next run's prompt; a failed run keeps them for its try again, a run that drafts them marks the draft after a correction, a run that doesn't lets them go", async () => {
  const s = await started([{ kind: "fork", text: RUN, calls: [draftTo("ana@agency.example"), draftTo("bo@agency.example")], reply: "done" }]);
  await runAt(s, "2026-11-26T09:01:00Z");
  await s.decided("rejected", idOf(s, "ana@agency.example"), { correction: "Name their newest project." });
  await s.decided("rejected", idOf(s, "bo@agency.example"), { correction: "Too long." });
  expect(rejected(s)).toEqual(["ana@agency.example", "bo@agency.example"]);

  // A run that fails keeps them for its try again; its prompt carried them.
  s.rules([...GROUNDS, { kind: "fork", text: RUN, exit: true }]);
  expect((await runAt(s, "2026-11-27T09:01:00Z")).outcome).toBe("failed");
  const prompt = s.claude().filter((x) => x.kind === "fork" && x.text?.includes(RUN)).at(-1)!.text!;
  expect(prompt).toContain("ana@agency.example>: Name their newest project.");
  expect(rejected(s)).toEqual(["ana@agency.example", "bo@agency.example"]);

  // Its try again drafts ana again (after a correction) but not bo, who is let go.
  s.rules([...GROUNDS, { kind: "fork", text: RUN, calls: [draftTo("ana@agency.example")], reply: "done" }]);
  const retry = await runAt(s, "2026-11-27T09:11:00Z");
  expect(retry).toMatchObject({ wasTheTryAgain: true, drafts: 1 });
  expect(s.e().drafts.toSend().flatMap((x) => x.drafts).find((d) => d.to?.address === "ana@agency.example")!.afterACorrection).toBe(true);
  expect(rejected(s)).toEqual([]);
});

test("expired: no longer waiting, and a late decision is still applied, even 29 days past its expiry", async () => {
  const s = await started([{ kind: "fork", text: RUN, calls: [draftTo("ana@agency.example"), draftTo("bo@agency.example")], reply: "done" }]);
  await runAt(s, "2026-11-26T09:01:00Z");
  const ana = idOf(s, "ana@agency.example");
  const bo = idOf(s, "bo@agency.example");
  s.clock.t = Date.parse("2026-11-28T10:00:00Z");
  await s.e().drafts.tidy();
  expect(s.e().drafts.waiting()).toBe(0);
  expect(await s.decided("approved", ana)).toEqual({});
  s.clock.t = Date.parse("2026-12-27T09:00:00Z");
  await s.e().drafts.tidy();
  expect(await s.decided("rejected", bo)).toEqual({});
  expect(rejected(s)).toEqual(["bo@agency.example"]);
});

test("decisions are applied one at a time, so the same rejection twice at once is applied once; the next run can't draft its recipient while a newer draft to them waits", async () => {
  const s = await started([{ kind: "fork", text: RUN, calls: [draftTo("ana@agency.example")], reply: "done" }]);
  await runAt(s, "2026-11-26T09:01:00Z");
  const first = idOf(s, "ana@agency.example");
  // Expired; the next run drafts ana again.
  s.clock.t = Date.parse("2026-11-28T10:00:00Z");
  await s.e().drafts.tidy();
  await runAt(s, "2026-11-29T09:01:00Z");

  // The first draft's rejection comes late, twice at once.
  const [a, b] = await Promise.all([s.decided("rejected", first), s.decided("rejected", first)]);
  expect(b).toEqual(a);
  expect(rejected(s)).toEqual(["ana@agency.example"]);
  await runAt(s, "2026-11-30T09:01:00Z");
  expect(s.results().at(-1)).toBe("A draft to ana@agency.example waits for your owner already: pick another.");
  expect(rejected(s)).toEqual([]);
});

test("learning from a rejection: the employee's fork and each expert taught count their own failed tries, so one giving up leaves the rest waiting; 30 days past its expiry the draft goes, learned from or not", async () => {
  const { dir, clock, d, id, decided } = await oneDraft(false);
  await decided("rejected", { correction: "Shorter.", teach: ["adams-writing"] });
  // The employee's fork fails twice and gives up; the expert, whose instance wasn't ready each time, still waits.
  await d.learned([id], "employee", false);
  expect(d.toLearn()[0]!.learning).toEqual({ employee: false, experts: [], tries: { employee: 1 } });
  await d.learned([id], "employee", false);
  expect(d.toLearn()[0]!.learning).toEqual({ employee: true, experts: [], tries: { employee: 2 } });
  clock.t = Date.parse("2026-12-28T09:01:00Z");
  await d.tidy();
  expect(d.toLearn()).toEqual([]);
  expect(JSON.parse(fs.readFileSync(path.join(dir, "drafts-waiting.json"), "utf8")).drafts).toEqual([]);
});

test("after approval: an approved draft of a job that says what happens after approval waits to be finished; each state goes to the office once, one not over yet again on a new connection; one running as the runner stopped failed and never starts again; its last state sent, the draft goes", async () => {
  const { dir, make, d, id, decided } = await oneDraft(true);
  await decided("approved");
  expect(d.toFinish().map((x) => x.draft.id)).toEqual([id]);
  expect(d.afterApprovalToSend(false)).toEqual([]);
  await d.finishing(id, "running");
  expect(d.toFinish()).toEqual([]);
  expect(d.afterApprovalToSend(false)).toEqual([{ draft: id, state: "running" }]);
  await d.afterApprovalSent(id, "running");
  expect(d.afterApprovalToSend(false)).toEqual([]);
  expect(d.afterApprovalToSend(true)).toEqual([{ draft: id, state: "running" }]);
  await d.written();

  // The runner stopped as it ran.
  const again = make();
  await again.load();
  expect(again.toFinish()).toEqual([]);
  expect(again.afterApprovalToSend(false)).toEqual([{ draft: id, state: "failed", why: STOPPED_AFTER_APPROVAL }]);
  await again.afterApprovalSent(id, "failed");
  await again.written();
  expect(JSON.parse(fs.readFileSync(path.join(dir, "drafts-waiting.json"), "utf8")).drafts).toEqual([]);
});
