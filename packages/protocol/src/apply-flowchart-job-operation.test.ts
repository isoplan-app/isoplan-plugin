import { expect, test } from "vitest";
import { applyFlowchartJobOperation } from "./apply-flowchart-job-operation.js";
import { FlowchartJobSchema, MAX_FLOWCHART_JOB_LENGTH, newFlowchartJob, type FlowchartJob } from "./flowchart-job.js";
import type { FlowchartJobOperation } from "./flowchart-job-operations.js";
import { newFlowchartStep, type FlowchartStep } from "./flowchart-steps.js";
import type { AiStep } from "./flowchart-steps-ai-and-tool.js";

const NEW_ID = "0b6f9c1e-3d4a-4c2b-9e8f-7a6b5c4d3e2f";

/** Start → find (a tool step) → ask (a review step, in "drafts"), with "email", and a feedback step "learn" that improves "find". */
const job = (): FlowchartJob => {
  const start = newFlowchartStep("start", "start");
  const find = { ...newFlowchartStep("tool", "find"), title: "Find companies", tool: "mcp__crm__search", outputs: ["email"] };
  const ask = { ...newFlowchartStep("review", "ask"), shows: ["email"], section: "drafts" };
  const learn = { ...newFlowchartStep("feedback", "learn"), improves: ["find"] };
  start.waysOut[0]!.to = "find";
  find.waysOut[0]!.to = "ask";
  ask.waysOut[0]!.to = "find";
  return FlowchartJobSchema.parse({
    ...newFlowchartJob("Outreach"),
    variables: [{ id: "email", name: "Email", type: "text" }],
    sections: [{ id: "drafts", title: "Drafts" }],
    steps: [start, find, ask, learn],
  });
};

const deepFrozen = <T>(value: T): T => {
  if (typeof value === "object" && value !== null) Object.values(value).forEach(deepFrozen);
  return Object.freeze(value);
};
const applied = (operation: FlowchartJobOperation) => {
  const result = applyFlowchartJobOperation(deepFrozen(job()), operation);
  if (!result.ok) throw new Error(result.says);
  return result;
};
const says = (operation: unknown) => {
  const result = applyFlowchartJobOperation(deepFrozen(job()), operation as FlowchartJobOperation);
  return result.ok ? null : result.says;
};
const stepOf = (value: FlowchartJob, id: string) => value.steps.find((step) => step.id === id)!;
const arrows = (step: FlowchartStep) => Object.fromEntries(step.waysOut.map((wayOut) => [wayOut.id, wayOut.to]));

test("add-step adds the step with its kind's ways out, and with from, joins that way out to it", () => {
  const { waysOut: _, ...sent } = { ...newFlowchartStep("if-else", NEW_ID), title: "Qualifies?" };
  const result = applied({ op: "add-step", step: sent, from: { step: "find", wayOut: "next" } });
  expect(arrows(stepOf(result.job, NEW_ID))).toEqual({ true: null, else: null });
  expect(arrows(stepOf(result.job, "find")).next).toBe(NEW_ID);
  expect(result.changed).toEqual([NEW_ID, "find"]);
});

test("change-step replaces the step whole with its kind's ways out, and dropping failed clears why it failed", () => {
  const failing = { ...stepOf(job(), "find"), waysOut: [{ id: "next", label: "", to: "ask" }, { id: "failed", label: "", to: "learn" }], givesWhyItFailed: "email" };
  const withFailing = applied({ op: "change-step", step: failing });
  expect(stepOf(withFailing.job, "find")).toMatchObject({ givesWhyItFailed: "email", waysOut: [{ id: "next", to: "ask" }, { id: "failed", label: "if it fails", to: "learn" }] });
  expect(withFailing.changed).toEqual(["find"]);

  const without = applyFlowchartJobOperation(withFailing.job, { op: "change-step", step: { ...failing, waysOut: [{ id: "next", label: "", to: "ask" }] } });
  expect(without.ok && "givesWhyItFailed" in stepOf(without.job, "find")).toBe(false);
});

test("change-step with no waysOut keeps the step's ways out and their arrows", () => {
  const changed = { ...stepOf(job(), "ask"), title: "Check the email" };
  const { waysOut, ...withoutWaysOut } = changed;
  expect(stepOf(applied({ op: "change-step", step: withoutWaysOut }).job, "ask")).toEqual({ ...changed, waysOut });
});

test("change-step with waysOut that leave out a fixed way out keeps its arrow, but not failed's", () => {
  const ask = stepOf(job(), "ask");
  const answers = [...ask.waysOut.filter((wayOut) => wayOut.id !== "no-answer"), { id: "later", label: "Later", to: null }];
  const withNoAnswer = applied({ op: "join-way-out", step: "ask", wayOut: "no-answer", to: "learn" }).job;
  const result = applyFlowchartJobOperation(withNoAnswer, { op: "change-step", step: { ...ask, waysOut: answers } });
  expect(result.ok && arrows(stepOf(result.job, "ask"))).toEqual({ approve: "find", reject: null, skip: null, later: null, "no-answer": "learn" });

  const failing = { ...stepOf(job(), "find"), waysOut: [{ id: "next", label: "", to: "ask" }, { id: "failed", label: "", to: "learn" }] };
  const withFailing = applied({ op: "change-step", step: failing }).job;
  const without = applyFlowchartJobOperation(withFailing, { op: "change-step", step: { ...failing, waysOut: [{ id: "next", label: "", to: "ask" }] } });
  expect(without.ok && arrows(stepOf(without.job, "find"))).toEqual({ next: "ask" });
});

test("a tool step turned into a review step keeps its id and the arrows into it, and gets no-answer", () => {
  const { waysOut: _, ...review } = { ...newFlowchartStep("review", "find"), title: "I'll do this part myself", shows: ["email"], canChange: ["email"] };
  const result = applied({ op: "change-step", step: review });
  expect(stepOf(result.job, "find").kind).toBe("review");
  expect(stepOf(result.job, "find").waysOut.at(-1)).toEqual({ id: "no-answer", label: "no answer in time", to: null });
  expect(arrows(stepOf(result.job, "start")).next).toBe("find");
  expect(arrows(stepOf(result.job, "ask")).approve).toBe("find");
});

test("change-step turns an AI step's running commands and writing files on, and off by leaving it out", () => {
  const { waysOut: _, ...ai } = { ...newFlowchartStep("ai", "find"), title: "Find companies", brief: "Find them." } as AiStep;
  const on = applied({ op: "change-step", step: { ...ai, runsCommandsAndWritesFiles: true } }).job;
  expect(stepOf(on, "find")).toMatchObject({ kind: "ai", runsCommandsAndWritesFiles: true });
  const off = applyFlowchartJobOperation(on, { op: "change-step", step: ai });
  expect(off.ok && "runsCommandsAndWritesFiles" in stepOf(off.job, "find")).toBe(false);
});

test("remove-step clears every arrow into it, and a feedback step's improves keeps its id", () => {
  const result = applied({ op: "remove-step", step: "find" });
  expect(result.job.steps.map((step) => step.id)).toEqual(["start", "ask", "learn"]);
  expect(arrows(stepOf(result.job, "start")).next).toBeNull();
  expect(arrows(stepOf(result.job, "ask")).approve).toBeNull();
  expect(stepOf(result.job, "learn")).toMatchObject({ improves: ["find"] });
  expect(result.changed).toEqual(["start", "ask"]);
});

test("join-way-out and unjoin-way-out set and clear an arrow", () => {
  const joined = applied({ op: "join-way-out", step: "ask", wayOut: "skip", to: "learn" });
  expect(arrows(stepOf(joined.job, "ask")).skip).toBe("learn");
  expect(joined.changed).toEqual(["ask"]);
  expect(arrows(stepOf(applied({ op: "unjoin-way-out", step: "find", wayOut: "next" }).job, "find")).next).toBeNull();
});

test("variables are added, changed by id and removed, and steps that name a removed one keep it", () => {
  const added = applied({ op: "add-variable", variable: { id: NEW_ID, name: "Template", type: "one-of", options: ["A", "B"] } });
  expect(added.job.variables.at(-1)).toEqual({ id: NEW_ID, name: "Template", type: "one-of", options: ["A", "B"] });
  expect(applied({ op: "change-variable", variable: { id: "email", name: "Email body", type: "text" } }).job.variables).toEqual([{ id: "email", name: "Email body", type: "text" }]);
  const removed = applied({ op: "remove-variable", variable: "email" });
  expect(removed.job.variables).toEqual([]);
  expect(stepOf(removed.job, "find")).toMatchObject({ outputs: ["email"] });
  expect(removed.changed).toEqual([]);
});

test("sections are added and renamed, and a removed one's steps stay in no section", () => {
  expect(applied({ op: "add-section", section: { id: NEW_ID, title: "Research" } }).job.sections.at(-1)).toEqual({ id: NEW_ID, title: "Research" });
  expect(applied({ op: "rename-section", section: "drafts", title: "Emails" }).job.sections).toEqual([{ id: "drafts", title: "Emails" }]);
  const removed = applied({ op: "remove-section", section: "drafts" });
  expect(removed.job.sections).toEqual([]);
  expect("section" in stepOf(removed.job, "ask")).toBe(false);
  expect(removed.changed).toEqual(["ask"]);
});

test("change-job-settings replaces each setting given, whole", () => {
  const result = applied({ op: "change-job-settings", settings: { name: "Agency outreach", schedule: { every: "day", at: "07:30" } } });
  expect(result.job).toMatchObject({ name: "Agency outreach", whatItDoes: "", schedule: { every: "day", at: "07:30" } });
});

test.each<[string, unknown, string | RegExp]>([
  ["a second start", { op: "add-step", step: newFlowchartStep("start", NEW_ID) }, "A job has one start."],
  ["an add from a step the job hasn't", { op: "add-step", step: newFlowchartStep("ai", NEW_ID), from: { step: "gone", wayOut: "next" } }, "The job has no step with that id."],
  ["an add from a way out the step hasn't", { op: "add-step", step: newFlowchartStep("ai", NEW_ID), from: { step: "find", wayOut: "failed" } }, "That step has no way out with that id."],
  ["an added step with an arrow into the start", { op: "add-step", step: { ...newFlowchartStep("counter", NEW_ID), waysOut: [{ id: "next", label: "", to: "start" }] } }, "An arrow can't go into the start."],
  ["an added step in a section the job hasn't", { op: "add-step", step: { ...newFlowchartStep("counter", NEW_ID), section: "gone" } }, "The job has no section with that id."],
  ["an added step that doesn't fit", { op: "add-step", step: { ...newFlowchartStep("ai", NEW_ID), title: " " } }, /^That step doesn't fit: title: .+\.$/],
  ["a change to a step the job hasn't", { op: "change-step", step: newFlowchartStep("ai", "gone") }, "The job has no step with that id."],
  ["a change of the start to another kind", { op: "change-step", step: newFlowchartStep("counter", "start") }, "The start stays the start."],
  ["a change of a step to a start", { op: "change-step", step: newFlowchartStep("start", "find") }, "The start stays the start."],
  [
    "a change whose own ways out share an id",
    { op: "change-step", step: { ...stepOf(job(), "ask"), waysOut: [{ id: "yes", label: "Yes", to: null }, { id: "yes", label: "Yes", to: null }] } },
    'That change doesn\'t fit "Review step": waysOut.1.id: each way out\'s id is used once.',
  ],
  [
    "an added step with a way out its kind hasn't",
    { op: "add-step", step: { ...newFlowchartStep("ai", NEW_ID), waysOut: [{ id: "then", label: "", to: "find" }] } },
    'That step doesn\'t fit: waysOut.0.id: an ai step has no way out "then"; its ways out are "next" and "failed".',
  ],
  [
    "a change of an if/else's ways out to ones it hasn't",
    { op: "change-step", step: { ...newFlowchartStep("if-else", "find"), waysOut: [{ id: "yes", label: "Yes", to: "ask" }] } },
    'That change doesn\'t fit "Find companies": waysOut.0.id: an if-else step has no way out "yes"; its ways out are "true" and "else".',
  ],
  [
    "a review step's answer with a fixed way out's id",
    { op: "change-step", step: { ...stepOf(job(), "ask"), waysOut: [{ id: "next", label: "Next week", to: null }] } },
    'That change doesn\'t fit "Review step": waysOut.0.id: "next" is a fixed way out\'s id; a review step\'s answers need another, and its last is "no-answer".',
  ],
  [
    "a switch's own way out with a fixed way out's id",
    { op: "add-step", step: { ...newFlowchartStep("switch", NEW_ID), waysOut: [{ id: "done", label: "done", to: null }] } },
    'That step doesn\'t fit: waysOut.0.id: "done" is a fixed way out\'s id; a switch step\'s own ways out need another, and its last is "otherwise".',
  ],
  ["a change with an arrow to a step the job hasn't", { op: "change-step", step: { ...stepOf(job(), "find"), waysOut: [{ id: "next", label: "", to: "gone" }] } }, 'That change doesn\'t fit "Find companies": waysOut.next.to: no step of the job has that id.'],
  ["removing the start", { op: "remove-step", step: "start" }, "The start can't be removed."],
  ["removing a step the job hasn't", { op: "remove-step", step: "gone" }, "The job has no step with that id."],
  ["joining into the start", { op: "join-way-out", step: "ask", wayOut: "skip", to: "start" }, "An arrow can't go into the start."],
  ["joining to a step the job hasn't", { op: "join-way-out", step: "ask", wayOut: "skip", to: "gone" }, "The job has no step with that id."],
  ["joining a way out the step hasn't", { op: "join-way-out", step: "ask", wayOut: "next", to: "learn" }, "That step has no way out with that id."],
  ["unjoining a step the job hasn't", { op: "unjoin-way-out", step: "gone", wayOut: "next" }, "The job has no step with that id."],
  ["a change to a variable the job hasn't", { op: "change-variable", variable: { id: "gone", name: "Gone", type: "text" } }, "The job has no variable with that id."],
  ["removing a variable the job hasn't", { op: "remove-variable", variable: "gone" }, "The job has no variable with that id."],
  ["renaming a section the job hasn't", { op: "rename-section", section: "gone", title: "Gone" }, "The job has no section with that id."],
  ["removing a section the job hasn't", { op: "remove-section", section: "gone" }, "The job has no section with that id."],
  ["a job with no name", { op: "change-job-settings", settings: { name: "  " } }, "The job needs a name."],
  ["a job's rules that don't fit", { op: "change-job-settings", settings: { rules: [""] } }, /^The job's rules don't fit: 0: .+\.$/],
  ["an operation not on the list", { op: "rename-job", name: "Outreach" }, /^That change doesn't fit: op: .+\.$/],
])("%s is refused in words", (_, operation, words) => {
  if (typeof words === "string") expect(says(operation)).toBe(words);
  else expect(says(operation)).toMatch(words);
});

test("an id already used by a variable or section is refused on a second add", () => {
  const variable = { id: NEW_ID, name: "Email", type: "text" as const };
  const withIt = applied({ op: "add-variable", variable }).job;
  expect(applyFlowchartJobOperation(withIt, { op: "add-variable", variable })).toEqual({ ok: false, says: "The job already has a variable with that id." });
  const withSection = applied({ op: "add-section", section: { id: NEW_ID, title: "Research" } }).job;
  expect(applyFlowchartJobOperation(withSection, { op: "add-section", section: { id: NEW_ID, title: "More" } })).toEqual({ ok: false, says: "The job already has a section with that id." });
  const withStep = applied({ op: "add-step", step: newFlowchartStep("ai", NEW_ID) }).job;
  expect(applyFlowchartJobOperation(withStep, { op: "add-step", step: newFlowchartStep("counter", NEW_ID) })).toEqual({ ok: false, says: "The job already has a step with that id." });
});

test("an add whose id isn't a lowercase UUID is refused", () => {
  expect(says({ op: "add-step", step: newFlowchartStep("ai", "write-the-email") })).toBe("That step doesn't fit: id: a lowercase UUID.");
  expect(says({ op: "add-variable", variable: { id: "template", name: "Template", type: "text" } })).toBe("That variable doesn't fit: id: a lowercase UUID.");
  expect(says({ op: "add-section", section: { id: "research", title: "Research" } })).toBe("That section doesn't fit: id: a lowercase UUID.");
});

test("a change that would make the job too long is refused", () => {
  const longStep = (id: string): AiStep => ({ ...(newFlowchartStep("ai", id) as AiStep), brief: "x".repeat(8_000) });
  const long = (n: number): FlowchartJob => ({ ...job(), steps: [...job().steps, ...Array.from({ length: n }, (_, i) => longStep(`long-${i}`))] });
  let n = 0;
  while (JSON.stringify(long(n + 1)).length <= MAX_FLOWCHART_JOB_LENGTH) n++;
  const nearlyFull = FlowchartJobSchema.parse(long(n));
  const result = applyFlowchartJobOperation(nearlyFull, { op: "add-step", step: longStep(NEW_ID) });
  expect(result).toEqual({ ok: false, says: "The job would be too long." });
});

test("the job given is never changed, and every job given back parses", () => {
  const { waysOut: _, ...review } = newFlowchartStep("review", "find");
  const operations: FlowchartJobOperation[] = [
    { op: "add-step", step: newFlowchartStep("set", NEW_ID), from: { step: "ask", wayOut: "skip" } },
    { op: "change-step", step: review },
    { op: "remove-step", step: "ask" },
    { op: "join-way-out", step: "learn", wayOut: "next", to: "ask" },
    { op: "unjoin-way-out", step: "start", wayOut: "next" },
    { op: "add-variable", variable: { id: NEW_ID, name: "Sent", type: "yes-or-no" } },
    { op: "change-variable", variable: { id: "email", name: "Email", type: "list" } },
    { op: "remove-variable", variable: "email" },
    { op: "add-section", section: { id: NEW_ID, title: "Research" } },
    { op: "rename-section", section: "drafts", title: "Emails" },
    { op: "remove-section", section: "drafts" },
    { op: "change-job-settings", settings: { rules: ["Never send on a Friday."] } },
  ];
  for (const operation of operations) {
    const given = deepFrozen(job());
    const result = applyFlowchartJobOperation(given, operation);
    expect(given).toEqual(job());
    if (!result.ok) throw new Error(`${operation.op}: ${result.says}`);
    expect(FlowchartJobSchema.parse(result.job)).toEqual(result.job);
  }
});
