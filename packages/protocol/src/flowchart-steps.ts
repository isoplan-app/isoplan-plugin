import { z } from "zod";
import { WAY_OUT } from "./flowchart-ids.js";
import { FlowchartWayOutSchema, MAX_WAYS_OUT, type FlowchartWayOut } from "./flowchart-step-parts.js";
import { AiStepSchema, ToolStepSchema } from "./flowchart-steps-ai-and-tool.js";
import { CounterStepSchema, ForEachStepSchema, IfElseStepSchema, StartStepSchema, SwitchStepSchema } from "./flowchart-steps-logic.js";
import { FeedbackStepSchema, ReviewStepSchema } from "./flowchart-steps-review-and-feedback.js";
import { GetStepSchema, RemoveStepSchema, SetStepSchema } from "./flowchart-steps-storage.js";

// A step of a flowchart job, of any kind (CONTEXT.md: Step), and the ways out each kind has:
// - start and counter: `next`, with no label;
// - ai, tool, feedback, get, set and remove: `next`, then `failed` "if it fails" or not. Having it is
//   the setting, and `givesWhyItFailed` is allowed only with it;
// - if-else: `true` "true", `else` "else";
// - for-each: `each` "each one", `done` "when done";
// - switch: its own (ids none of WAY_OUT's), then `otherwise` "otherwise";
// - review: its own answers (ids none of WAY_OUT's), then `no-answer` "no answer in time", always.
// FlowchartStepSchema holds every parsed step to these, so whoever walks a job can rely on them.

export const FLOWCHART_STEP_KINDS = ["start", "ai", "tool", "review", "if-else", "switch", "for-each", "counter", "feedback", "get", "set", "remove"] as const;

const KINDS_THAT_CAN_FAIL: ReadonlySet<string> = new Set(["ai", "tool", "feedback", "get", "set", "remove"]);
const FIXED_WAY_OUT_IDS: ReadonlySet<string> = new Set(Object.values(WAY_OUT));
type FixedWayOutId = (typeof WAY_OUT)[keyof typeof WAY_OUT];
const FIXED_LABEL: Record<FixedWayOutId, string> = {
  next: "",
  failed: "if it fails",
  true: "true",
  else: "else",
  each: "each one",
  done: "when done",
  otherwise: "otherwise",
  "no-answer": "no answer in time",
};

const optionalWaysOut = { waysOut: z.array(FlowchartWayOutSchema).max(MAX_WAYS_OUT).optional() };

/** A step as an operation carries it: the twelve kinds with `waysOut` optional and no ways-out rule, so an agent can send a step without writing its kind's ways out. */
export const FlowchartStepInputSchema = z.discriminatedUnion("kind", [
  StartStepSchema.extend(optionalWaysOut),
  AiStepSchema.extend(optionalWaysOut),
  ToolStepSchema.extend(optionalWaysOut),
  ReviewStepSchema.extend(optionalWaysOut),
  IfElseStepSchema.extend(optionalWaysOut),
  SwitchStepSchema.extend(optionalWaysOut),
  ForEachStepSchema.extend(optionalWaysOut),
  CounterStepSchema.extend(optionalWaysOut),
  FeedbackStepSchema.extend(optionalWaysOut),
  GetStepSchema.extend(optionalWaysOut),
  SetStepSchema.extend(optionalWaysOut),
  RemoveStepSchema.extend(optionalWaysOut),
]);

const sameAs = (waysOut: readonly FlowchartWayOut[], ids: readonly FixedWayOutId[]) =>
  waysOut.length === ids.length && ids.every((id, i) => waysOut[i]?.id === id && waysOut[i]?.label === FIXED_LABEL[id]);

/** Whether `waysOut` are some of a switch's or review step's own, then `last`. */
const ownThen = (waysOut: readonly FlowchartWayOut[], last: FixedWayOutId) =>
  sameAs(waysOut.slice(-1), [last]) && waysOut.slice(0, -1).every((wayOut) => !FIXED_WAY_OUT_IDS.has(wayOut.id));

type StepToCheck = z.infer<typeof FlowchartStepInputSchema> & { waysOut: FlowchartWayOut[] };

/** Null when a step's ways out are its kind's, else what they must be. */
function whatItsWaysOutMustBe(step: StepToCheck): string | null {
  const { waysOut } = step;
  switch (step.kind) {
    case "start":
    case "counter":
      return sameAs(waysOut, [WAY_OUT.next]) ? null : "one way out: next, with no label";
    case "if-else":
      return sameAs(waysOut, [WAY_OUT.true, WAY_OUT.else]) ? null : 'true, "true", then else, "else"';
    case "for-each":
      return sameAs(waysOut, [WAY_OUT.each, WAY_OUT.done]) ? null : 'each, "each one", then done, "when done"';
    case "switch":
      return ownThen(waysOut, WAY_OUT.otherwise) ? null : 'its own, none with a fixed way out\'s id, then otherwise, "otherwise"';
    case "review":
      return ownThen(waysOut, WAY_OUT.noAnswer) ? null : 'its answers, none with a fixed way out\'s id, then no-answer, "no answer in time"';
    default:
      return sameAs(waysOut, [WAY_OUT.next]) || sameAs(waysOut, [WAY_OUT.next, WAY_OUT.failed]) ? null : 'next, with no label, then failed, "if it fails", or nothing more';
  }
}

function waysOutOfItsKind(step: StepToCheck, context: z.RefinementCtx) {
  const seen = new Set<string>();
  step.waysOut.forEach((wayOut, i) => {
    if (seen.has(wayOut.id)) context.addIssue({ code: "custom", path: ["waysOut", i, "id"], message: "each way out's id is used once" });
    seen.add(wayOut.id);
  });
  const mustBe = whatItsWaysOutMustBe(step);
  if (mustBe !== null) context.addIssue({ code: "custom", path: ["waysOut"], message: `a ${step.kind} step's ways out: ${mustBe}` });
  if ("givesWhyItFailed" in step && step.givesWhyItFailed !== undefined && !seen.has(WAY_OUT.failed)) {
    context.addIssue({ code: "custom", path: ["givesWhyItFailed"], message: "only a step with a way out for failing gives why it failed" });
  }
}

/** A step of a job, of one of the twelve kinds, with its kind's ways out. */
export const FlowchartStepSchema = z
  .discriminatedUnion("kind", [
    StartStepSchema,
    AiStepSchema,
    ToolStepSchema,
    ReviewStepSchema,
    IfElseStepSchema,
    SwitchStepSchema,
    ForEachStepSchema,
    CounterStepSchema,
    FeedbackStepSchema,
    GetStepSchema,
    SetStepSchema,
    RemoveStepSchema,
  ])
  .superRefine(waysOutOfItsKind);

export type FlowchartStepKind = (typeof FLOWCHART_STEP_KINDS)[number];
export type FlowchartStepInput = z.infer<typeof FlowchartStepInputSchema>;
export type FlowchartStep = z.infer<typeof FlowchartStepSchema>;

/**
 * The step with the ways out its kind and fields call for:
 * - a fixed way out that is missing is added with no arrow;
 * - one the kind doesn't have is dropped, and `givesWhyItFailed` with `failed`;
 * - fixed labels and the order are reset;
 * - a switch's or a review step's own ways out, and every `to`, are kept by id.
 * Pure. The result may still fail FlowchartStepSchema only on a switch's or review step's own ways out.
 */
export function withTheWaysOutOfItsKind(step: FlowchartStepInput): FlowchartStep {
  const given = step.waysOut ?? [];
  const fixed = (id: FixedWayOutId): FlowchartWayOut => ({ id, label: FIXED_LABEL[id], to: given.find((wayOut) => wayOut.id === id)?.to ?? null });
  const own = () => given.filter((wayOut) => !FIXED_WAY_OUT_IDS.has(wayOut.id)).map((wayOut) => ({ ...wayOut }));
  switch (step.kind) {
    case "start":
    case "counter":
      return { ...step, waysOut: [fixed(WAY_OUT.next)] };
    case "if-else":
      return { ...step, waysOut: [fixed(WAY_OUT.true), fixed(WAY_OUT.else)] };
    case "for-each":
      return { ...step, waysOut: [fixed(WAY_OUT.each), fixed(WAY_OUT.done)] };
    case "switch":
      return { ...step, waysOut: [...own(), fixed(WAY_OUT.otherwise)] };
    case "review":
      return { ...step, waysOut: [...own(), fixed(WAY_OUT.noAnswer)] };
    default: {
      if (given.some((wayOut) => wayOut.id === WAY_OUT.failed)) return { ...step, waysOut: [fixed(WAY_OUT.next), fixed(WAY_OUT.failed)] };
      const withoutFailing = { ...step, waysOut: [fixed(WAY_OUT.next)] };
      delete withoutFailing.givesWhyItFailed;
      return withoutFailing;
    }
  }
}

/** The fixed ways out each kind can have. A switch and a review step also have their own. */
const FIXED_WAYS_OUT_OF: Record<FlowchartStepKind, readonly FixedWayOutId[]> = {
  start: [WAY_OUT.next],
  counter: [WAY_OUT.next],
  "if-else": [WAY_OUT.true, WAY_OUT.else],
  "for-each": [WAY_OUT.each, WAY_OUT.done],
  switch: [WAY_OUT.otherwise],
  review: [WAY_OUT.noAnswer],
  ai: [WAY_OUT.next, WAY_OUT.failed],
  tool: [WAY_OUT.next, WAY_OUT.failed],
  feedback: [WAY_OUT.next, WAY_OUT.failed],
  get: [WAY_OUT.next, WAY_OUT.failed],
  set: [WAY_OUT.next, WAY_OUT.failed],
  remove: [WAY_OUT.next, WAY_OUT.failed],
};

const inWords = (ids: readonly string[]) => ids.map((id) => `"${id}"`).join(ids.length === 2 ? " and " : ", ");

/**
 * Null when every way out `step` is sent with is one its kind can have, else which isn't and why, as
 * `waysOut.<i>.id: <why>`. withTheWaysOutOfItsKind drops such a way out, so whoever takes a step from
 * an agent refuses it with this first, and the agent learns the ids its kind takes.
 */
export function wayOutItsKindCannotHave(step: FlowchartStepInput): string | null {
  const fixed = FIXED_WAYS_OUT_OF[step.kind];
  const hasOwn = step.kind === "switch" || step.kind === "review";
  const a = /^[aeiou]/.test(step.kind) ? "an" : "a";
  for (const [i, wayOut] of (step.waysOut ?? []).entries()) {
    if ((fixed as readonly string[]).includes(wayOut.id)) continue;
    if (!hasOwn) return `waysOut.${i}.id: ${a} ${step.kind} step has no way out "${wayOut.id}"; its ways out are ${inWords(fixed)}`;
    if (FIXED_WAY_OUT_IDS.has(wayOut.id)) {
      const own = step.kind === "review" ? "answers" : "own ways out";
      return `waysOut.${i}.id: "${wayOut.id}" is a fixed way out's id; ${a} ${step.kind} step's ${own} need another, and its last is "${fixed[0]}"`;
    }
  }
  return null;
}

/** The title a step of each kind is first placed with. */
const FIRST_TITLE: Record<FlowchartStepKind, string> = {
  start: "Start",
  ai: "AI step",
  tool: "Tool step",
  review: "Review step",
  "if-else": "If/else",
  switch: "Switch",
  "for-each": "For each",
  counter: "Counter",
  feedback: "Feedback step",
  get: "Get",
  set: "Set",
  remove: "Remove",
};

/**
 * A step as a person first places it: its kind's ways out with no arrows, nothing filled in, a title
 * in words by kind ("AI step", "If/else", ...). A review step gets `approve` "Approve", `reject`
 * "Reject, with a correction" (in `correctionOn`), `skip` "Skip" and `no-answer`, `as: "draft"`, and
 * its computer's time.
 */
export function newFlowchartStep(kind: FlowchartStepKind, id: string): FlowchartStep {
  const title = FIRST_TITLE[kind];
  switch (kind) {
    case "start":
    case "switch":
    case "for-each":
    case "counter":
      return withTheWaysOutOfItsKind({ id, title, kind });
    case "ai":
      return withTheWaysOutOfItsKind({ id, title, kind, brief: "", inputs: [], outputs: [], tools: [], experts: [], rules: [], examples: [] });
    case "tool":
      return withTheWaysOutOfItsKind({ id, title, kind, inputs: [], outputs: [] });
    case "review": {
      const answer = (answerId: string, label: string): FlowchartWayOut => ({ id: answerId, label, to: null });
      const waysOut = [answer("approve", "Approve"), answer("reject", "Reject, with a correction"), answer("skip", "Skip")];
      return withTheWaysOutOfItsKind({ id, title, kind, waysOut, as: "draft", shows: [], canChange: [], correctionOn: ["reject"] });
    }
    case "if-else":
      return withTheWaysOutOfItsKind({ id, title, kind, test: "is" });
    case "feedback":
      return withTheWaysOutOfItsKind({ id, title, kind, whatWasCorrected: [], improves: [] });
    case "get":
    case "remove":
      return withTheWaysOutOfItsKind({ id, title, kind, key: [] });
    case "set":
      return withTheWaysOutOfItsKind({ id, title, kind, key: [], how: "replace" });
  }
}
