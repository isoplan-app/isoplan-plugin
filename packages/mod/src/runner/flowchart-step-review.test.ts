// What waits at a review step of a builder-made employee's run, and its owner's answers
// (flowchart-step-review.ts), walked by the walker (flowchart-walker.ts) with stand-in AI steps.

import path from "node:path";
import { EmployeeReviewWaitingMessageSchema, type AiStep, FlowchartJobSchema, newFlowchartJob, newFlowchartStep, PROTOCOL_VERSION, withTheWaysOutOfItsKind, type EmployeeReviewAnsweredMessage, type EmployeeReviewWaitingMessage, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind, type FlowchartVariable, type RunRecordStep } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { flowchartRunDir, startFlowchartRun, type FlowchartRunState } from "./flowchart-run-state.js";
import { flowchartStepHandlers, type StepHandler, type StepHandlers, type StepResult } from "./flowchart-step-handlers.js";
import { createFlowchartReviews, REVIEW_SENT_AGAIN_AFTER_MS, type FlowchartReviews } from "./flowchart-step-review.js";
import { walkFlowchartRun } from "./flowchart-walker.js";
import { loadPatterns, scan as scanText } from "./scan.js";

const KEY = "brightwater-follow-ups";
const EMPLOYEE = "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d";
const SERVER = "https://office.brightwater.example";
const ACCOUNT = "acct-adam";
const RUN = "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";
const SAVE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const T0 = Date.parse("2026-12-08T09:00:00Z");
const HOUR = 3600000;
const COMPANIES = ["Brightwater Studio", "Harbour & Pine", "Northgate Bakery"];

/** A step of `kind` with an arrow from each way out named in `to`. */
function s(kind: FlowchartStepKind, id: string, to: Record<string, string | null> = {}, fields: object = {}): FlowchartStep {
  const first = newFlowchartStep(kind, id);
  const waysOut = first.waysOut.map((w) => ({ ...w, to: to[w.id] ?? null }));
  return withTheWaysOutOfItsKind({ ...first, ...fields, waysOut } as FlowchartStepInput);
}
const v = (id: string, type: FlowchartVariable["type"]): FlowchartVariable => ({ id, name: id[0]!.toUpperCase() + id.slice(1), type });

/** For each company: write an email, review it; approve sends, reject rewrites it with the correction and reviews it again, skip ends, no answer counts. */
function emailJob(review: object = {}): FlowchartJob {
  return FlowchartJobSchema.parse({
    ...newFlowchartJob("Brightwater follow-ups"),
    variables: [v("companies", "list"), v("company", "text"), v("email", "text"), v("answer", "text"), v("changes", "text"), v("correction", "text"), v("sent", "number"), v("unanswered", "number")],
    steps: [
      s("start", "start", { next: "find" }),
      s("ai", "find", { next: "each" }),
      s("for-each", "each", { each: "write" }, { list: "companies", each: "company" }),
      s("ai", "write", { next: "review" }),
      s("review", "review", { approve: "send", reject: "rewrite", "no-answer": "count-unanswered" }, { title: "Review: the email", shows: ["company", "email"], canChange: ["email"], givesTheAnswer: "answer", givesWhatWasChanged: "changes", givesTheCorrection: "correction", ...review }),
      s("counter", "send", {}, { counts: "sent" }),
      s("ai", "rewrite", { next: "review" }),
      s("counter", "count-unanswered", {}, { counts: "unanswered" }),
    ],
  });
}

/** AI steps' stand-in: finds `companies`, writes an email, and rewrites it with the correction. */
const aiStandIn = (companies: string[]): StepHandler<AiStep> => (c): StepResult => {
  const values = c.variables as Record<string, string>;
  if (c.step.id === "find") return { wayOut: "next", sets: { companies } };
  if (c.step.id === "write") return { wayOut: "next", sets: { email: `Hello ${values.company}` } };
  return { wayOut: "next", sets: { email: `Hello again ${values.company} (${values.correction})` } };
};

async function walked(job: FlowchartJob, companies = COMPANIES, scan = async (text: string): Promise<string | null> => (text.includes("SECRET") ? "test secret" : null)) {
  const employeesDir = tempRoot();
  const clock = { t: T0 };
  const sent: RunnerEmployeeBuilderMessage[] = [];
  const logs: string[] = [];
  const log = (text: string) => void logs.push(text);
  const file = { employee: EMPLOYEE, server: SERVER, job };
  let reviews: FlowchartReviews;
  const handlers: StepHandlers = { ...flowchartStepHandlers(undefined, (c) => reviews.handler(c)), ai: aiStandIn(companies) };
  const walk = (state: FlowchartRunState, p?: string) =>
    walkFlowchartRun({ key: KEY, state, handlers, stepTries: 1, limits: { runMinutes: 30, dayMinutes: 90, runTokens: 1_000_000, dayTokens: 5_000_000 }, dayMinutesSpent: 0, dayTokensSpent: 0, now: () => clock.t, log, path: p, waited: (x) => reviews.waited(KEY, state, x) });
  const make = () =>
    createFlowchartReviews({
      employeesDir,
      keys: () => [KEY],
      employeeOf: (key) => (key === KEY ? file : null),
      employeeOfRun: (runDir) => (path.basename(path.dirname(path.dirname(runDir))) === KEY ? file : null),
      account: ACCOUNT,
      reviewWaitsForHours: async () => 48,
      send: (_server, m) => (sent.push(m), true),
      carryOn: async (_key, state, p) => void (await walk(state, p)),
      scan,
      log,
      now: () => clock.t,
      tickMs: null,
    });
  reviews = make();
  await reviews.load();
  await reviews.start();
  const state = await startFlowchartRun(flowchartRunDir(path.join(employeesDir, KEY), RUN), { run: RUN, save: SAVE, scheduledFor: T0, startedAt: T0, job }, log);
  const outcome = await walk(state);
  const waits = () => sent.filter((m): m is EmployeeReviewWaitingMessage => m.type === "employee-review-waiting");
  const stillWaiting = () => sent.filter((m) => m.type === "employee-reviews-still-waiting").at(-1);
  /** Answers what waits as `id`, and waits for the path it carries on. */
  const answer = async (id: string, wayOut: string, more: Partial<EmployeeReviewAnsweredMessage> = {}) => {
    const applied = await reviews.answered(SERVER, { type: "employee-review-answered", v: PROTOCOL_VERSION, id, employee: EMPLOYEE, wayOut, by: { id: ACCOUNT, name: "Adam" }, at: new Date(clock.t).toISOString(), ...more });
    await reviews.settled();
    await state.written();
    return applied;
  };
  return { reviews, make, state, outcome, clock, sent, waits, stillWaiting, answer, file, logs };
}

/** Each line as `step[which one of the list]→way out`. */
const went = (lines: RunRecordStep[]) => lines.map((l) => `${l.step}${l.of ? `[${l.of.map((x) => x.n).join(".")}]` : ""}→${l.wayOut ?? (l.waits ? "waits" : "ends")}`);

test("a path waits at a review step while the run goes on with the next; what waits goes to its office, again until received, with the office's list; one matching a secret pattern fails its path and nothing is sent", async () => {
  const r = await walked(emailJob(), [...COMPANIES.slice(0, 2), "SECRET Labs"]);
  expect(r.outcome).toEqual({ outcome: "ran" });
  expect(went(r.state.lines())).toEqual(["start→next", "find→next", "each[0]→each", "write[0]→next", "review[0]→waits", "each[1]→each", "write[1]→next", "review[1]→waits", "each[2]→each", "write[2]→next", "review[2]→ends", "each→done"]);
  expect(r.state.lines()[10]!.failed).toBe('What "Review: the email" shows matched the secret pattern test secret, so nothing was sent.');

  const [first, second] = r.waits();
  expect(r.waits()).toHaveLength(2);
  expect(first).toEqual({
    type: "employee-review-waiting", v: PROTOCOL_VERSION, id: first!.id, employee: EMPLOYEE, run: RUN, save: SAVE, step: "review", title: "Review: the email", of: [{ forEach: "each", n: 0 }], as: "draft",
    shows: [{ variable: "company", name: "Company", type: "text", value: "Brightwater Studio" }, { variable: "email", name: "Email", type: "text", value: "Hello Brightwater Studio" }],
    canChange: ["email"],
    waysOut: [{ id: "approve", label: "Approve" }, { id: "reject", label: "Reject, with a correction", asksForACorrection: true }, { id: "skip", label: "Skip" }],
    expiresAt: new Date(T0 + 48 * HOUR).toISOString(),
  });
  for (const m of r.waits()) expect(EmployeeReviewWaitingMessageSchema.safeParse(m).success).toBe(true);
  expect(r.stillWaiting()).toEqual({ type: "employee-reviews-still-waiting", v: PROTOCOL_VERSION, ids: [first!.id, second!.id] });
  expect(r.state.paths().map((p) => p.id)).toEqual([first!.id, second!.id]);

  r.clock.t += REVIEW_SENT_AGAIN_AFTER_MS / 2;
  await r.reviews.tick();
  expect(r.waits()).toHaveLength(2);
  r.reviews.received(SERVER, { type: "employee-review-waiting-received", v: PROTOCOL_VERSION, id: first!.id });
  r.clock.t += REVIEW_SENT_AGAIN_AFTER_MS;
  await r.reviews.tick();
  expect(r.waits().slice(2)).toEqual([second]);

  // A restarted runner reads what waits from the run's folder and sends it on its next link.
  r.reviews.stop();
  const again = r.make();
  await again.load();
  await again.start();
  r.sent.length = 0;
  again.linked(SERVER);
  expect(r.waits()).toEqual([first, second]);
  expect(r.stillWaiting()!).toMatchObject({ ids: [first!.id, second!.id] });
});

test("each answer carries its path on straight away from its way out, with the owner's changes, the answer, what was changed and the correction; what it sets is its own; the same answer again is answered as before", async () => {
  const r = await walked(emailJob());
  const [brightwater, harbour, northgate] = r.waits().map((m) => m.id);

  expect(await r.answer(brightwater!, "approve", { changed: { email: "Hi Brightwater" } })).toEqual({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: brightwater, employee: EMPLOYEE });
  expect(went(r.state.lines().slice(-2))).toEqual(["review[0]→approve", "send[0]→next"]);
  expect(r.state.lines().at(-2)!.gaveOut).toEqual([
    { name: "Email", variable: "email", value: "Hi Brightwater" },
    { name: "Answer", variable: "answer", value: "Approve" },
    { name: "Changes", variable: "changes", value: '"Email" was "Hello Brightwater Studio" and is now "Hi Brightwater".' },
    { name: "Correction", variable: "correction", value: "" },
  ]);
  expect(r.state.lines().at(-1)!.gaveOut).toEqual([{ name: "Sent", variable: "sent", value: 1 }]);
  expect(r.state.variables().sent).toBe(0);

  await r.answer(harbour!, "reject", { correction: "Mention their harbour-side office." });
  expect(went(r.state.lines().slice(-3))).toEqual(["review[1]→reject", "rewrite[1]→next", "review[1]→waits"]);
  expect(r.state.lines().at(-3)!.gaveOut).toContainEqual({ name: "Correction", variable: "correction", value: "Mention their harbour-side office." });
  const rewritten = r.waits().at(-1)!;
  expect(rewritten.shows[1]).toEqual({ variable: "email", name: "Email", type: "text", value: "Hello again Harbour & Pine (Mention their harbour-side office.)" });
  expect(rewritten.of).toEqual([{ forEach: "each", n: 1 }]);

  await r.answer(northgate!, "skip");
  expect(went(r.state.lines().slice(-1))).toEqual(["review[2]→skip"]);
  expect(r.state.paths().map((p) => p.id)).toEqual([rewritten.id]);
  expect(r.stillWaiting()).toMatchObject({ ids: [rewritten.id] });

  const linesBefore = r.state.lines().length;
  expect(await r.answer(brightwater!, "approve")).toEqual({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: brightwater, employee: EMPLOYEE });
  expect(r.state.lines()).toHaveLength(linesBefore);
});

test("a path carried on after an answer goes through a for each it enters after, each one in turn and then done; while it walks, a path of the employee is being carried on", async () => {
  const job = FlowchartJobSchema.parse({
    ...newFlowchartJob("Brightwater follow-ups"),
    variables: [v("companies", "list"), v("company", "text"), v("sent", "number")],
    steps: [
      s("start", "start", { next: "find" }),
      s("ai", "find", { next: "approve-list" }),
      s("review", "approve-list", { approve: "each" }, { title: "Approve the list", shows: ["companies"] }),
      s("for-each", "each", { each: "send" }, { list: "companies", each: "company" }),
      s("counter", "send", {}, { counts: "sent" }),
    ],
  });
  const r = await walked(job);
  const [list] = r.waits();
  const applied = r.reviews.answered(SERVER, { type: "employee-review-answered", v: PROTOCOL_VERSION, id: list!.id, employee: EMPLOYEE, wayOut: "approve", by: { id: ACCOUNT, name: "Adam" }, at: new Date(T0).toISOString() });
  await applied;
  expect(r.reviews.carryingOn(KEY)).toBe(true);
  await r.reviews.settled();
  await r.state.written();
  expect(r.reviews.carryingOn(KEY)).toBe(false);
  expect(went(r.state.lines())).toEqual(["start→next", "find→next", "approve-list→waits", "approve-list→approve", "each[0]→each", "send[0]→next", "each[1]→each", "send[1]→next", "each[2]→each", "send[2]→next", "each→done"]);
  expect(r.state.paths()).toEqual([]);
});

test("what waits is checked against the secret patterns as the text a person reads, so a secret at the start of a line or in quotes is held and nothing is sent", async () => {
  const patterns = await loadPatterns(path.join(modDir, "secret-patterns.json"), path.join(tempRoot(), "none.json"), () => {});
  const awsKey = "AKIA" + "B".repeat(16);
  const r = await walked(emailJob(), ["Brightwater Studio", `Notes:\n${awsKey}`, 'password: "Harbour2026Pine!x"'], async (text) => scanText(text, patterns));
  expect(r.waits().map((m) => m.shows[0]!.value)).toEqual(["Brightwater Studio"]);
  expect(r.state.lines().filter((l) => l.failed).map((l) => l.failed)).toEqual([
    'What "Review: the email" shows matched the secret pattern AWS access key id, so nothing was sent.',
    'What "Review: the email" shows matched the secret pattern assigned secret, so nothing was sent.',
  ]);
});

test("an answer is refused does-not-fit, in words, for a way out the step doesn't have or a change it doesn't allow or that doesn't fit; not-yours from another person; unknown for anything else; and nothing changes", async () => {
  const r = await walked(emailJob(), COMPANIES.slice(0, 1));
  const id = r.waits()[0]!.id;
  const refused = async (wayOut: string, more: Partial<EmployeeReviewAnsweredMessage> = {}) => {
    const { type, v: version, tooLate, ...rest } = await r.answer(id, wayOut, more);
    expect([type, version, tooLate]).toEqual(["employee-review-answer-applied", PROTOCOL_VERSION, undefined]);
    return rest;
  };
  expect(await refused("maybe")).toEqual({ id, employee: EMPLOYEE, refused: "does-not-fit", says: '"Review: the email" has no answer "maybe".' });
  expect(await refused("no-answer")).toMatchObject({ refused: "does-not-fit" });
  expect(await refused("approve", { changed: { company: "Harbour & Pine" } })).toMatchObject({ refused: "does-not-fit", says: '"Review: the email" doesn\'t let "Company" be changed.' });
  expect(await refused("approve", { changed: { email: 42 } })).toMatchObject({ refused: "does-not-fit", says: '"Email" holds text.' });
  expect(await refused("approve", { by: { id: "acct-valentina", name: "Valentina" } })).toMatchObject({ refused: "not-yours" });
  expect(await refused("approve", { employee: "7c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f" })).toMatchObject({ refused: "unknown" });
  expect((await r.reviews.answered("https://office.other.example", { type: "employee-review-answered", v: PROTOCOL_VERSION, id, employee: EMPLOYEE, wayOut: "approve", by: { id: ACCOUNT, name: "Adam" }, at: new Date(T0).toISOString() })).refused).toBe("unknown");
  expect(await refused("approve", { id: "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e" })).toMatchObject({ refused: "unknown" });

  expect(went(r.state.lines().slice(-2))).toEqual(["review[0]→waits", "each→done"]);
  expect(r.state.paths()).toMatchObject([{ id, waits: {} }]);
});

test("when its time passes, the path takes no-answer and carries on from it; an answer after that is applied tooLate", async () => {
  const r = await walked(emailJob({ waitsForHours: 2 }), COMPANIES.slice(0, 1));
  const [m] = r.waits();
  expect(m!.expiresAt).toBe(new Date(T0 + 2 * HOUR).toISOString());

  r.clock.t = T0 + 2 * HOUR - 1;
  await r.reviews.tick();
  expect(r.state.paths()).toHaveLength(1);

  r.clock.t = T0 + 2 * HOUR;
  await r.reviews.tick();
  await r.reviews.settled();
  await r.state.written();
  expect(went(r.state.lines().slice(-2))).toEqual(["review[0]→no-answer", "count-unanswered[0]→next"]);
  expect(r.state.lines().at(-2)!.gaveOut).toContainEqual({ name: "Answer", variable: "answer", value: "no answer in time" });
  expect(r.state.paths()).toEqual([]);
  expect(r.stillWaiting()).toMatchObject({ ids: [] });
  expect(await r.answer(m!.id, "approve")).toEqual({ type: "employee-review-answer-applied", v: PROTOCOL_VERSION, id: m!.id, employee: EMPLOYEE, tooLate: true });
});

test("the start step's hold: a draft of the last run that waits holds back the next, unless its job says startsARunWhileADraftWaits; a question, or one of an earlier run, never does", async () => {
  const r = await walked(emailJob(), COMPANIES.slice(0, 2));
  expect(r.reviews.draftsHoldingBackANewRun(KEY, RUN)).toBe(2);
  expect(r.reviews.draftsHoldingBackANewRun(KEY, "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e")).toBe(0);
  expect(r.reviews.draftsHoldingBackANewRun(KEY, null)).toBe(0);

  // A restarted runner holds it back once it has read what waits, before it looks at the time.
  const restarted = r.make();
  await restarted.load();
  expect(restarted.draftsHoldingBackANewRun(KEY, RUN)).toBe(2);

  await r.answer(r.waits()[0]!.id, "skip");
  expect(r.reviews.draftsHoldingBackANewRun(KEY, RUN)).toBe(1);
  r.file.job = { ...r.file.job, schedule: { ...r.file.job.schedule, startsARunWhileADraftWaits: true } };
  expect(r.reviews.draftsHoldingBackANewRun(KEY, RUN)).toBe(0);

  const question = await walked(emailJob({ as: "question" }), COMPANIES.slice(0, 2));
  expect(question.waits()).toHaveLength(2);
  expect(question.reviews.draftsHoldingBackANewRun(KEY, RUN)).toBe(0);
});
