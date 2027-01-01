import { randomUUID } from "node:crypto";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, withTheWaysOutOfItsKind, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind, type FlowchartVariable, type RunRecordStep } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { readFlowchartRun, startFlowchartRun } from "./flowchart-run-state.js";
import { flowchartStepHandlers, type StepHandlers } from "./flowchart-step-handlers.js";
import { walkFlowchartRun, type WalkFlowchartOptions } from "./flowchart-walker.js";

const RUN = "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";
const SAVE = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const COMPANIES = ["Brightwater Studio", "Harbour & Pine", "Northgate Bakery"];

/** A step of `kind` with an arrow from each way out named in `to`; `failed` in `to` gives it a way out for failing. */
function s(kind: FlowchartStepKind, id: string, to: Record<string, string | null> = {}, fields: object = {}): FlowchartStep {
  const first = newFlowchartStep(kind, id);
  const ids = [...new Set([...first.waysOut.map((w) => w.id), ...Object.keys(to)])];
  const waysOut = ids.map((w) => ({ id: w, label: first.waysOut.find((x) => x.id === w)?.label ?? w, to: to[w] ?? null }));
  return withTheWaysOutOfItsKind({ ...first, ...fields, waysOut } as FlowchartStepInput);
}
const v = (id: string, type: FlowchartVariable["type"]): FlowchartVariable => ({ id, name: id[0]!.toUpperCase() + id.slice(1), type });
const jobOf = (variables: FlowchartVariable[], steps: FlowchartStep[]): FlowchartJob =>
  FlowchartJobSchema.parse({ ...newFlowchartJob("Brightwater follow-ups"), variables, steps: [s("start", "start", { next: steps[0]!.id }), ...steps] });

async function walked(job: FlowchartJob, o: Partial<WalkFlowchartOptions> & { handlers?: StepHandlers } = {}) {
  const dir = tempRoot();
  const logs: string[] = [];
  const log = (text: string) => void logs.push(text);
  const t = Date.parse("2026-12-08T09:00:00Z");
  const state = await startFlowchartRun(dir, { run: RUN, save: SAVE, scheduledFor: t, startedAt: t, job }, log);
  const outcome = await walkFlowchartRun({ key: "brightwater-follow-ups", state, stepTries: 2, limits: { runMinutes: 30, dayMinutes: 90, runTokens: 1_000_000, dayTokens: 5_000_000 }, dayMinutesSpent: 0, dayTokensSpent: 0, now: () => t, log, ...o, handlers: { ...flowchartStepHandlers(), ...o.handlers } });
  await state.written();
  const back = (await readFlowchartRun(dir, log))!;
  return { outcome, lines: back.lines(), variables: back.variables(), paths: back.paths(), logs };
}
/** Each line as `step[which one of each list]→way out`. */
const went = (lines: RunRecordStep[]) => lines.map((l) => `${l.step}${l.of ? `[${l.of.map((x) => x.n).join(".")}]` : ""}→${l.wayOut ?? (l.waits ? "waits" : "ends")}`);
/** An AI step's stand-in that gives `sets`. */
const gives = (sets: Record<string, string[]>): StepHandlers => ({ ai: () => ({ wayOut: "next", sets }) });

test("a run walks from the start; a for each gives each one in the list's order, then goes on by done; a counter counts across the list", async () => {
  const job = jobOf(
    [v("companies", "list"), v("company", "text"), v("sent", "number")],
    [s("ai", "find", { next: "each" }), s("for-each", "each", { each: "count" }, { list: "companies", each: "company" }), s("counter", "count", {}, { counts: "sent" })],
  );
  const r = await walked(job, { handlers: gives({ companies: COMPANIES }) });
  expect(r.outcome).toEqual({ outcome: "ran" });
  expect(went(r.lines)).toEqual(["start→next", "find→next", "each[0]→each", "count[0]→next", "each[1]→each", "count[1]→next", "each[2]→each", "count[2]→next", "each→done"]);
  expect(r.lines[0]!.gaveOut).toEqual([{ name: "Sent", variable: "sent", value: 0 }]);
  expect(r.lines[4]).toMatchObject({ of: [{ forEach: "each", n: 1 }], gaveOut: [{ name: "Company", variable: "company", value: "Harbour & Pine" }] });
  expect(r.lines[5]).toMatchObject({ tookIn: [], gaveOut: [{ variable: "sent", value: 2 }] });
  expect(r.variables).toMatchObject({ sent: 3, company: "Northgate Bakery" });
  expect(r.paths).toEqual([]);
});

test("leaving early: a path that reaches a for each's done step leaves it and every for each inside it, gives no more and doesn't take done; nested, it goes on in the outer one", async () => {
  const variables = [v("regions", "list"), v("region", "text"), v("companies", "list"), v("company", "text"), v("found", "number")];
  const steps = (innerDone: string, outerDone: string | null, found: string) => [
    s("ai", "find", { next: "regions" }),
    s("for-each", "regions", { each: "companies", done: outerDone }, { list: "regions", each: "region" }),
    s("for-each", "companies", { each: "check", done: innerDone }, { list: "companies", each: "company" }),
    s("if-else", "check", { true: found }, { variable: "company", test: "is", with: { fixed: "Harbour & Pine" } }),
    s("counter", found, {}, { counts: "found" }),
  ];
  const handlers = gives({ regions: ["North", "South"], companies: COMPANIES });

  // Found inside the inner one, at the outer one's done step: both are left, and South is never given.
  const outer = await walked(jobOf(variables, steps("regions", "after", "after")), { handlers });
  expect(went(outer.lines)).toEqual(["start→next", "find→next", "regions[0]→each", "companies[0.0]→each", "check[0.0]→else", "companies[0.1]→each", "check[0.1]→true", "after→next"]);
  expect(outer.variables.found).toBe(1);

  // Found at the inner one's done step: only it is left, and the outer one gives South.
  const inner = await walked(jobOf(variables, steps("tally", null, "tally")), { handlers });
  expect(went(inner.lines)).toEqual([
    "start→next", "find→next",
    "regions[0]→each", "companies[0.0]→each", "check[0.0]→else", "companies[0.1]→each", "check[0.1]→true", "tally[0]→next",
    "regions[1]→each", "companies[1.0]→each", "check[1.0]→else", "companies[1.1]→each", "check[1.1]→true", "tally[1]→next",
    "regions→done",
  ]);
  expect(inner.variables.found).toBe(2);
});

test("a failing step is tried again; after its last try it takes its failed way out, giving why, if it has one, else only its path ends and the run goes on", async () => {
  const variables = [v("companies", "list"), v("company", "text"), v("why", "text"), v("failures", "number")];
  const calls: string[] = [];
  const handlers: StepHandlers = {
    ai: (c) => {
      if (c.step.id === "find") return { wayOut: "next", sets: { companies: COMPANIES } };
      const company = c.variables.company as string;
      calls.push(company);
      if (company === "Harbour & Pine" || (company === "Brightwater Studio" && c.try === 1)) return { failed: `No email address is on file for ${company}.` };
      return { wayOut: "next" };
    },
  };
  const steps = (write: FlowchartStep) => [s("ai", "find", { next: "each" }), s("for-each", "each", { each: "write" }, { list: "companies", each: "company" }), write, s("counter", "note", {}, { counts: "failures" })];

  const withFailed = await walked(jobOf(variables, steps(s("ai", "write", { failed: "note" }, { title: "Write the email", givesWhyItFailed: "why" }))), { handlers });
  expect(went(withFailed.lines)).toEqual(["start→next", "find→next", "each[0]→each", "write[0]→next", "each[1]→each", "write[1]→failed", "note[1]→next", "each[2]→each", "write[2]→next", "each→done"]);
  expect(withFailed.lines[3]).toMatchObject({ tries: 2 });
  expect(withFailed.lines[5]).toMatchObject({ tries: 2, failed: "No email address is on file for Harbour & Pine.", gaveOut: [{ variable: "why", value: "No email address is on file for Harbour & Pine." }] });
  expect(withFailed.variables).toMatchObject({ why: "No email address is on file for Harbour & Pine.", failures: 1 });
  expect(withFailed.logs).toContain(`builder-made employee brightwater-follow-ups: run ${RUN}: the step "Write the email" for "Harbour & Pine" failed after 2 tries: No email address is on file for Harbour & Pine.`);
  expect(calls).toEqual(["Brightwater Studio", "Brightwater Studio", "Harbour & Pine", "Harbour & Pine", "Northgate Bakery"]);

  // Its own tries over the computer's; with no way out for failing, only that path ends.
  calls.length = 0;
  const without = await walked(jobOf(variables, steps(s("ai", "write", {}, { tries: 3 }))), { handlers });
  expect(without.outcome).toEqual({ outcome: "ran" });
  expect(went(without.lines)).toEqual(["start→next", "find→next", "each[0]→each", "write[0]→next", "each[1]→each", "write[1]→ends", "each[2]→each", "write[2]→next", "each→done"]);
  expect(without.lines[5]).toMatchObject({ tries: 3, failed: "No email address is on file for Harbour & Pine." });
  expect(calls.filter((c) => c === "Harbour & Pine")).toHaveLength(3);
});

test("what a step also took in goes on its record line after its inputs, whether it ran or failed", async () => {
  const job = jobOf([v("company", "text"), v("sent", "number")], [s("counter", "count", { next: "write" }, { counts: "sent" }), s("ai", "write", { next: "log" }, { inputs: ["sent"] }), s("ai", "log", {}, { inputs: ["sent"], tries: 1 })]);
  const also = [{ name: "Ran without its experts", value: "None could be asked." }];
  const r = await walked(job, { handlers: { ai: (c) => ({ ...(c.step.id === "write" ? { wayOut: "next" } : { failed: "No address." }), alsoTookIn: also }) } });
  expect(r.lines.slice(-2)).toMatchObject([{ step: "write", wayOut: "next" }, { step: "log", failed: "No address." }]);
  for (const l of r.lines.slice(-2)) expect(l.tookIn).toEqual([{ name: "Sent", variable: "sent", value: 1 }, ...also]);
});

test("a path that waits at a review step keeps its own copy of the variables and its place in each for each, and the run goes on with the next", async () => {
  const job = jobOf([v("companies", "list"), v("company", "text")], [s("ai", "find", { next: "each" }), s("for-each", "each", { each: "ask" }, { list: "companies", each: "company" }), s("review", "ask")]);
  const r = await walked(job, { handlers: { ...gives({ companies: COMPANIES.slice(0, 2) }), review: () => ({ waits: { id: randomUUID(), expiresAt: Date.parse("2026-12-10T09:00:00Z") } }) } });
  expect(r.outcome).toEqual({ outcome: "ran" });
  expect(went(r.lines)).toEqual(["start→next", "find→next", "each[0]→each", "ask[0]→waits", "each[1]→each", "ask[1]→waits", "each→done"]);
  expect(r.lines[3]!.endedAt).toBeUndefined();
  expect(r.paths).toMatchObject([
    { at: "ask", waits: { since: Date.parse("2026-12-08T09:00:00Z"), expiresAt: Date.parse("2026-12-10T09:00:00Z") }, forEaches: [{ forEach: "each", n: 0 }], variables: { company: "Brightwater Studio" } },
    { at: "ask", waits: { since: Date.parse("2026-12-08T09:00:00Z"), expiresAt: Date.parse("2026-12-10T09:00:00Z") }, forEaches: [{ forEach: "each", n: 1 }], variables: { company: "Harbour & Pine" } },
  ]);
});

test("its limits end a run between steps or as a step's process reaches one; the runner stopping leaves the running step marked for the next start", async () => {
  const job = jobOf([v("sent", "number")], [s("ai", "write", { next: "count" }), s("counter", "count", {}, { counts: "sent" })]);
  const clock = { t: Date.parse("2026-12-08T09:00:00Z") };
  const now = () => clock.t;

  const slow = await walked(job, { now, handlers: { ai: () => ((clock.t += 31 * 60000), { wayOut: "next" }) } });
  expect(slow.outcome).toEqual({ outcome: "stopped", limit: "run-minutes" });
  expect(went(slow.lines)).toEqual(["start→next", "write→next"]);
  expect(slow.paths).toEqual([]);

  const costly = await walked(job, { handlers: { ai: () => ({ wayOut: "next", tokens: 1_500_000 }) } });
  expect(costly.outcome).toEqual({ outcome: "stopped", limit: "run-tokens" });

  const cutShort = await walked(job, { handlers: { ai: (c) => ({ limit: c.limitAt(6_000_000)! }) } });
  expect(cutShort.outcome).toEqual({ outcome: "stopped", limit: "run-tokens" });
  expect(cutShort.lines[1]).toMatchObject({ step: "write", failed: "The run reached its limit, run-tokens, while this step ran." });

  const daySpent = await walked(job, { dayMinutesSpent: 90 });
  expect(daySpent.outcome).toEqual({ outcome: "stopped", limit: "day-minutes" });
  expect(daySpent.lines).toEqual([]);

  let closed = false;
  const left = await walked(job, { closed: () => closed, handlers: { ai: () => ((closed = true), { failed: "the process was ended" }) } });
  expect(left.outcome).toEqual({ outcome: "left" });
  expect(left.paths).toMatchObject([{ at: "write", running: { try: 1 } }]);
  expect(went(left.lines)).toEqual(["start→next"]);
});
