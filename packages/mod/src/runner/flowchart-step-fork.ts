// One AI, tool or feedback step of a run as a fork of its employee's newest generation
// (isoplan-app#450): the step's prompt as turn 1, allowed only its own tools (employee.ts `step`), its
// outputs given back through give_outputs (flowchart-step-outputs.ts; a feedback step's own,
// flowchart-step-feedback.ts). A turn that ends with none is asked again once
// (prompts/employee-flowchart-give-outputs-again.md).
// - It ends by the run's deadline, and at the run's token limits or its context limit (weighted as
//   caps.ts weighs, through `onUsage`): `limit`, which ends the run.
// - `<failed>why</failed>` in its reply, outputs that still don't fit after runner.json's
//   `employees.outputAttempts`, no outputs after it was asked again, or a process that failed: `failed`
//   in words, which the walker tries again while it has tries.
// - ask_expert answers only for the experts the step names. With experts switched off it names none, but a
//   step told of some may ask one all the same: it is told they are off, since a tool it may not use
//   would fail it.

import { WAY_OUT, type AiStep, type FeedbackStep, type ToolStep } from "@isoplan/protocol";
import { weighted } from "./caps.js";
import { giveOutputsAgainPrompt } from "./builder-employee-prompts.js";
import type { JobLimit } from "./employee-run.js";
import type { EmployeeSettings, EmployeeTrunk } from "./employee.js";
import type { StepContext, StepResult } from "./flowchart-step-handlers.js";
import { stepOutputs, type StepOutputs } from "./flowchart-step-outputs.js";

/** What an AI or tool step's fork needs of its employee. */
export interface StepForkDeps {
  /** Whether experts are switched on here; on when absent. */
  expertsEnabled?: boolean;
  trunk: Pick<EmployeeTrunk, "step">;
  /** employees/<key>: where its repos' read clones are. */
  dir: string;
  appDir: string;
  settings: () => Promise<EmployeeSettings>;
  /** A question to one of the job's experts, from run `run`, answered by `deadline`: its words. */
  ask: (run: string, expert: string, question: string, deadline: number) => Promise<string>;
  now: () => number;
}

export interface OneStepFork {
  prompt: string;
  tools: readonly string[];
  experts: readonly string[];
  /** Its job names experts that are switched off on this computer. */
  expertsOff?: boolean;
  runsCommandsAndWritesFiles: boolean;
  /** Absent: its generation's. */
  model?: string;
  /** What it gives back and the turn that asks for it again, when not its step's outputs: a feedback step's. */
  gives?: { outputs: StepOutputs; again: string };
}

const FAILED = /<failed>([\s\S]*?)<\/failed>/;

export async function forkAStep(d: StepForkDeps, c: StepContext<AiStep | ToolStep | FeedbackStep>, f: OneStepFork): Promise<StepResult> {
  const s = await d.settings();
  const { job, step } = c;
  const own = step.kind === "feedback" ? [] : step.outputs;
  const outputs = f.gives?.outputs ?? stepOutputs(job, own, s.employees.outputAttempts);
  const again = f.gives?.again ?? (await giveOutputsAgainPrompt(d.appDir, job, own));
  const givesNothing = !f.gives && own.length === 0;
  let askedAgain = false;
  let limit: JobLimit | null = null;
  const conversation = await d.trunk.step({
    prompt: f.prompt,
    next: (turn) => {
      if (outputs.given() || outputs.failed() || givesNothing || FAILED.test(turn.text) || askedAgain) return null;
      askedAgain = true;
      return again;
    },
    timeoutMs: Math.max(0, c.deadline - d.now()),
    handlers: {
      askExpert: async (expert, question) => (f.expertsOff ? `Experts are switched off on this computer, so ${expert} can't be asked. Carry on without it.` : f.experts.includes(expert) ? d.ask(c.run, expert, question, c.deadline) : `${expert} isn't one of this step's experts: ${f.experts.length ? f.experts.join(", ") : "it names none"}.`),
      leaveDraft: async () => "There is no leave_draft in a step.",
      giveOutputs: (values) => outputs.give(values),
    },
    onUsage: (sofar, context) => {
      limit = context >= s.employees.runContextTokens ? "context" : c.limitAt(weighted(sofar, s));
      return limit ? `it reached its limit, ${limit}` : null;
    },
    tools: f.tools,
    asks: f.experts.length > 0 || f.expertsOff === true,
    runsCommandsAndWritesFiles: f.runsCommandsAndWritesFiles,
    ...(f.model !== undefined && { model: f.model }),
  });
  if (!conversation) return { failed: "The employee has no grounded generation to run this step on yet." };
  const tokens = weighted(conversation.usage, s);
  if (limit) return { limit, tokens };
  if (!conversation.ok) {
    const failure = conversation.failure!;
    if (failure.kind === "timed-out") return { limit: c.limitAt(tokens) ?? "run-minutes", tokens };
    return { failed: `The Isoplan app couldn't run it: ${failure.detail}`, tokens };
  }
  const said = conversation.turns.map((t) => FAILED.exec(t.text)?.[1]?.trim()).find((why) => why !== undefined);
  if (said !== undefined) return { failed: said || "It said it couldn't do this step.", tokens };
  if (outputs.failed()) return { failed: outputs.failed()!, tokens };
  const given = outputs.given();
  if (given) return { wayOut: WAY_OUT.next, sets: given, tokens };
  if (givesNothing) return { wayOut: WAY_OUT.next, tokens };
  return { failed: "It ended without giving what it gives back, even when asked again.", tokens };
}
