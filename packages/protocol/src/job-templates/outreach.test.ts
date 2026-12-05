import { expect, test } from "vitest";
import { applyFlowchartJobOperation } from "../apply-flowchart-job-operation.js";
import { checkFlowchartJob } from "../flowchart-check.js";
import { WAY_OUT } from "../flowchart-ids.js";
import type { FlowchartJob } from "../flowchart-job.js";
import { forEachesLeftAt, stepsARunCanReach } from "../flowchart-reach.js";
import type { StorageKeyPart } from "../flowchart-steps-storage.js";
import { FLOWCHART_STEP_KINDS, type FlowchartStep, type FlowchartStepKind } from "../flowchart-steps.js";
import { MAX_LIST_ITEMS } from "../flowchart-values.js";
import outreach from "./outreach.json" with { type: "json" };
import { outreachFlowchartJob } from "./outreach.js";

/** The steps a path given one by a for each's `each` can reach before it leaves, the for each itself left out. */
function stepsReachedFromEach(job: FlowchartJob): Set<string> {
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const reached = new Set<string>();
  const toVisit = job.steps.flatMap((step) => (step.kind === "for-each" ? step.waysOut.filter((wayOut) => wayOut.id === "each" && wayOut.to !== null).map((wayOut) => wayOut.to!) : []));
  for (let id = toVisit.pop(); id !== undefined; id = toVisit.pop()) {
    if (reached.has(id) || byId.get(id)?.kind === "for-each" || forEachesLeftAt(job, id).length > 0) continue;
    reached.add(id);
    for (const wayOut of byId.get(id)?.waysOut ?? []) if (wayOut.to !== null) toVisit.push(wayOut.to);
  }
  return reached;
}

/** The steps reached from `from` along arrows, `from` among them, never going past a step in `walls`. */
function stepsReachedFrom(job: FlowchartJob, from: string[], walls: Set<string> = new Set()): Set<string> {
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const reached = new Set<string>();
  const toVisit = [...from];
  for (let id = toVisit.pop(); id !== undefined; id = toVisit.pop()) {
    if (reached.has(id)) continue;
    reached.add(id);
    if (walls.has(id)) continue;
    for (const wayOut of byId.get(id)?.waysOut ?? []) if (wayOut.to !== null) toVisit.push(wayOut.to);
  }
  return reached;
}

const wayOutTo = (step: FlowchartStep, id: string) => step.waysOut.find((wayOut) => wayOut.id === id)?.to;
const keyText = (key: StorageKeyPart[]) => JSON.stringify(key);
const SENDS_AN_EMAIL = new Set(["mcp__claude_ai_Gmail__send_message", "mcp__claude_ai_Gmail__reply"]);
const CHANGES_A_CRM_STAGE = "mcp__attio__update-record";
const KINDS_THAT_CAN_FAIL = new Set<FlowchartStepKind>(["ai", "tool", "feedback", "get", "set", "remove"]);

test("it parses, with its 70 steps", () => {
  expect(outreachFlowchartJob().steps).toHaveLength(70);
});

test("a run writes a draft for a company only past a check that none waits for it, kept while one waits (#420)", () => {
  const job = outreachFlowchartJob();
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const checks = job.steps.flatMap((step) => (step.kind === "get" && step.key[0] !== undefined && "text" in step.key[0] && step.key[0].text === "draft-waiting:" ? [step] : []));
  expect(checks).toHaveLength(2);
  for (const check of checks) {
    const found = byId.get(wayOutTo(check, WAY_OUT.next)!)!;
    expect(found.kind === "if-else" && found.variable === check.givesWhetherFound && found.test === "is" && found.with !== undefined && "fixed" in found.with && found.with.fixed === false, check.id).toBe(true);
    expect(wayOutTo(found, WAY_OUT.else), check.id).toBeNull();
  }
  const drafts = job.steps.flatMap((step) => (step.kind === "review" && step.as === "draft" ? [step] : []));
  const questions = job.steps.filter((step) => step.kind === "review" && step.as === "question").map((step) => step.id);
  const reachedPastNoCheck = stepsReachedFrom(job, ["start"], new Set([...checks.map((check) => check.id), ...questions]));
  for (const draft of drafts) {
    expect(reachedPastNoCheck.has(draft.id), draft.id).toBe(false);
    const waysIn = job.steps.filter((step) => step.waysOut.some((wayOut) => wayOut.to === draft.id));
    expect(waysIn.length, draft.id).toBeGreaterThan(0);
    for (const wayIn of waysIn) {
      expect(wayIn.kind, draft.id).toBe("set");
      if (wayIn.kind !== "set") continue;
      expect(checks.some((check) => keyText(check.key) === keyText(wayIn.key)), wayIn.id).toBe(true);
      expect((wayIn.keptForDays ?? 0) * 24, wayIn.id).toBeGreaterThan(draft.waitsForHours!);
    }
    const forget = byId.get(wayOutTo(draft, WAY_OUT.noAnswer)!);
    expect(forget?.kind === "remove" && waysIn.some((wayIn) => wayIn.kind === "set" && keyText(wayIn.key) === keyText(forget.key)), draft.id).toBe(true);
  }
});

test("a step that sends an email is tried once, so a send that seemed to fail never goes twice", () => {
  const sends = outreachFlowchartJob().steps.flatMap((step) => (step.kind === "tool" && step.tool !== undefined && SENDS_AN_EMAIL.has(step.tool) ? [step] : []));
  expect(sends).toHaveLength(2);
  for (const send of sends) expect(send.tries, send.id).toBe(1);
});

test("when the CRM write after a send fails, its owner is asked to add it, and a first email's company is set aside", () => {
  const job = outreachFlowchartJob();
  const byId = new Map(job.steps.map((step) => [step.id, step]));
  const setAsideKey = job.steps.find((step) => step.id === "get-set-aside")!;
  if (setAsideKey.kind !== "get") throw new Error("get-set-aside is a get");
  for (const send of job.steps.filter((step) => step.kind === "tool" && step.tool !== undefined && SENDS_AN_EMAIL.has(step.tool))) {
    const record = byId.get(wayOutTo(send, WAY_OUT.next)!)!;
    const onFailing: FlowchartStep[] = [];
    for (let id = wayOutTo(record, WAY_OUT.failed); id; id = onFailing.at(-1)!.kind === "review" ? null : wayOutTo(onFailing.at(-1)!, WAY_OUT.next)) onFailing.push(byId.get(id)!);
    const last = onFailing.at(-1);
    expect(last?.kind === "review" && last.as === "question", record.id).toBe(true);
    for (const step of onFailing) if (step.kind === "set") expect(wayOutTo(step, WAY_OUT.failed), step.id).toBe(wayOutTo(step, WAY_OUT.next));
    if (send.section === "new-companies") expect(onFailing.some((step) => step.kind === "set" && keyText(step.key) === keyText(setAsideKey.key)), record.id).toBe(true);
  }
});

test("a rewrite after a correction reads the last template used again, so the templates only move forward", () => {
  const job = outreachFlowchartJob();
  expect(job.steps.filter((step) => step.waysOut.some((wayOut) => wayOut.to === "write-the-email")).map((step) => step.id)).toEqual(["get-last-template"]);
});

test("a step before the agencies that fails goes on to What came back, never ending the run", () => {
  const job = outreachFlowchartJob();
  const walls = new Set(["for-each-agency", "list-companies-waiting"]);
  const before = stepsReachedFrom(job, ["start"], walls);
  for (const wall of walls) before.delete(wall);
  const canFail = job.steps.filter((step) => before.has(step.id) && KINDS_THAT_CAN_FAIL.has(step.kind));
  expect(canFail.length).toBeGreaterThan(0);
  for (const step of canFail) expect(wayOutTo(step, WAY_OUT.failed), step.id).toBe("list-companies-waiting");
});

test("in What came back, a storage write that fails still leads to the CRM change its success leads to", () => {
  const job = outreachFlowchartJob();
  const changesAStage = (ids: Set<string>) => job.steps.some((step) => ids.has(step.id) && step.kind === "tool" && step.tool === CHANGES_A_CRM_STAGE);
  const writes = job.steps.filter((step) => step.section === "what-came-back" && (step.kind === "set" || step.kind === "remove"));
  for (const write of writes) {
    const next = wayOutTo(write, WAY_OUT.next);
    if (next === null || next === undefined || !changesAStage(stepsReachedFrom(job, [next]))) continue;
    const failed = wayOutTo(write, WAY_OUT.failed);
    expect(failed !== null && failed !== undefined && changesAStage(stepsReachedFrom(job, [failed])), write.id).toBe(true);
  }
});

test("the companies waiting are asked for no more than a list holds", () => {
  const step = outreachFlowchartJob().steps.find((candidate) => candidate.id === "list-companies-waiting")!;
  expect(step.kind === "ai" && step.brief.includes(`at most ${MAX_LIST_ITEMS}`)).toBe(true);
});

test("the check finds nothing, with no list of tools and with a list holding each tool it names", () => {
  const job = outreachFlowchartJob();
  const tools = [...new Set(job.steps.flatMap((step) => (step.kind === "ai" ? step.tools : step.kind === "tool" && step.tool !== undefined ? [step.tool] : [])))];
  expect(checkFlowchartJob(job)).toEqual([]);
  expect(checkFlowchartJob(job, tools.map((name) => ({ name })))).toEqual([]);
});

test("a run can reach every step", () => {
  const job = outreachFlowchartJob();
  expect(stepsARunCanReach(job)).toEqual(new Set(job.steps.map((step) => step.id)));
});

test("it holds every kind of step, both feedback steps for each draft, and 48 hours on each review step", () => {
  const job = outreachFlowchartJob();
  expect(new Set(job.steps.map((step) => step.kind))).toEqual(new Set(FLOWCHART_STEP_KINDS));
  const reviews = job.steps.flatMap((step) => (step.kind === "review" ? [step] : []));
  const learnsFrom = new Set(job.steps.flatMap((step) => (step.kind === "feedback" && step.correction !== undefined ? [step.correction] : [])));
  for (const review of reviews) expect(review.waitsForHours).toBe(48);
  const drafts = reviews.filter((review) => review.as === "draft");
  expect(drafts).toHaveLength(2);
  for (const draft of drafts) {
    expect(learnsFrom.has(draft.givesWhatWasChanged!)).toBe(true);
    expect(learnsFrom.has(draft.givesTheCorrection!)).toBe(true);
  }
  expect(reviews.some((review) => review.as === "question")).toBe(true);
});

test("every tool step says what it needs, and every AI step a for each's one reaches has inputs", () => {
  const job = outreachFlowchartJob();
  for (const step of job.steps) if (step.kind === "tool") expect(step.needs, step.id).toBeTruthy();
  const reachedFromEach = stepsReachedFromEach(job);
  for (const step of job.steps) if (step.kind === "ai" && reachedFromEach.has(step.id)) expect(step.inputs.length, step.id).toBeGreaterThan(0);
});

test("only list-companies-waiting leaves a for each, and it leaves for-each-agency", () => {
  const job = outreachFlowchartJob();
  for (const step of job.steps) expect(forEachesLeftAt(job, step.id), step.id).toEqual(step.id === "list-companies-waiting" ? ["for-each-agency"] : []);
});

test("with the companies still waiting listed by hand at a review step, the check still finds nothing (#420's \"I'll do this part myself\")", () => {
  const changed = applyFlowchartJobOperation(outreachFlowchartJob(), {
    op: "change-step",
    step: {
      id: "list-companies-waiting",
      kind: "review",
      title: "List the companies still waiting",
      section: "what-came-back",
      as: "question",
      shows: ["companies-waiting"],
      canChange: ["companies-waiting"],
      correctionOn: [],
      waysOut: [{ id: "listed", label: "Listed", to: "for-each-company-waiting" }],
    },
  });
  if (!changed.ok) throw new Error(changed.says);
  expect(checkFlowchartJob(changed.job)).toEqual([]);
  expect(forEachesLeftAt(changed.job, "list-companies-waiting")).toEqual(["for-each-agency"]);
});

test("its text holds no address and no link", () => {
  const text = JSON.stringify(outreach);
  expect(text).not.toContain("@");
  expect(text).not.toContain("://");
});

test("two calls give two objects", () => {
  const first = outreachFlowchartJob();
  const second = outreachFlowchartJob();
  expect(second).not.toBe(first);
  first.steps[0]!.title = "Changed";
  expect(second.steps[0]!.title).toBe("Start");
  expect(outreachFlowchartJob().steps[0]!.title).toBe("Start");
});
