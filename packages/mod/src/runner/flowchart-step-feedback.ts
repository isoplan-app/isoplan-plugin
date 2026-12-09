// The feedback step (isoplan-app#452, CONTEXT.md: Feedback step), and what an AI step learned: kept
// in its employee's storage on the office under that step's id (protocol `employee-storage-request`
// by `learnedBy`), a space no key of a get, set or remove step reaches.
// - An AI step reads what it learned with one get before its fork (flowchart-step-ai.ts). A failed
//   read fails the step, as any storage step's does.
// - A feedback step reads what each AI step in `improves` learned, with its revision, then forks its
//   employee's newest generation on runner.json's `employees.stepModels.feedback`, with no tools,
//   told the correction, the values of what was corrected and what each step learned so far
//   (prompts/employee-feedback-step.md). Through give_outputs it gives back each step's rules and
//   examples as a whole, by the step's id: each checked against the protocol's schema and
//   runner.json's `employees.whatAStepLearnedMaxCharacters` (rules and examples together), and given
//   again while it has `outputAttempts`.
// - Each is set with the revision it read; the storage client checks it against the secret and
//   personal-data patterns first. One refused `changed-meanwhile`, changed on the floor meanwhile, is
//   read again and the correction worked in once more, up to the step's tries; what was set stays.
// - A correction that is empty teaches nothing: the step carries on by `next` with no fork.
// - In a trial run it works for real: it is the one thing a trial run changes in storage.

import { WAY_OUT, WhatAStepLearnedSchema, type AiStep, type FeedbackStep, type WhatAStepLearned } from "@isoplan/protocol";
import { feedbackStepPrompt, giveOutputsAgainPrompt } from "./builder-employee-prompts.js";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import { forkAStep, type StepForkDeps } from "./flowchart-step-fork.js";
import type { StepContext, StepHandler, StepResult } from "./flowchart-step-handlers.js";
import type { StepOutputs } from "./flowchart-step-outputs.js";
import { refusedInWords } from "./flowchart-step-storage.js";

const NOTHING_LEARNED: WhatAStepLearned = { rules: [], examples: [] };

/** What AI step `step` (titled `title`) learned, with its revision, read for step `c`; or why `c` fails. */
export async function whatAStepLearned(storage: EmployeeStorageClient, c: StepContext, step: { id: string; title: string }): Promise<{ learned: WhatAStepLearned; revision: number } | { failed: string }> {
  const a = await storage.ask(c, { op: "get", learnedBy: step.id });
  if ("failed" in a) return a;
  if (a.refused !== undefined) return { failed: refusedInWords(c, `what "${step.title}" learned`, a.refused) };
  return { learned: a.learned ?? NOTHING_LEARNED, revision: a.revision ?? 0 };
}

const charactersOf = (l: WhatAStepLearned) => [...l.rules, ...l.examples].reduce((n, x) => n + x.length, 0);

/** give_outputs' handler for a feedback step's fork: what each of `steps` learned, by its id. */
function learnedOutputs(steps: readonly AiStep[], attempts: number, maxCharacters: number): StepOutputs & { learned(): Record<string, WhatAStepLearned> } {
  const learned: Record<string, WhatAStepLearned> = {};
  let given = false;
  let failed: string | null = null;
  let wrong = 0;
  return {
    async give(values) {
      if (given) return { text: "What each step learned is in already: reply with only the word: done.", isError: true };
      if (failed) return { text: "This step has failed already: stop now.", isError: true };
      const ids = new Set(steps.map((s) => s.id));
      const problems = Object.keys(values).filter((id) => !ids.has(id)).map((id) => `"${id}" isn't the id of a step this one improves.`);
      const read: Record<string, WhatAStepLearned> = {};
      for (const s of steps) {
        const parsed = WhatAStepLearnedSchema.safeParse(values[s.id]);
        if (!parsed.success) {
          const issue = parsed.error.issues[0]!;
          problems.push(values[s.id] === undefined ? `What "${s.title}" learned, by its id ${s.id}, is missing.` : `What "${s.title}" learned doesn't fit: ${[...issue.path.map(String), issue.message].join(": ")}.`);
        } else if (charactersOf(parsed.data) > maxCharacters) problems.push(`What "${s.title}" learned is ${charactersOf(parsed.data).toLocaleString("en")} characters: make it at most ${maxCharacters.toLocaleString("en")}.`);
        else read[s.id] = parsed.data;
      }
      if (!problems.length) {
        given = true;
        Object.assign(learned, read);
        return { text: "What each step learned is in. Reply with only the word: done." };
      }
      wrong++;
      if (wrong >= attempts) {
        failed = `What it gave back didn't fit, ${wrong} times: ${problems.join(" ")}`;
        return { text: `${problems.join(" ")} That was the last attempt, so this step has failed: stop now.`, isError: true };
      }
      return { text: `${problems.join(" ")} Give all of them again with give_outputs.`, isError: true };
    },
    given: () => (given ? {} : null),
    failed: () => failed,
    learned: () => learned,
  };
}

export function feedbackStepHandler(d: StepForkDeps, storage: EmployeeStorageClient): StepHandler<FeedbackStep> {
  return async (c): Promise<StepResult> => {
    const { job, step, variables } = c;
    const T = `"${step.title}"`;
    const nameOf = (id: string) => `"${job.variables.find((v) => v.id === id)?.name ?? id}"`;
    if (step.correction === undefined) return { failed: `${T} needs the correction it learns from.` };
    const unset = [step.correction, ...step.whatWasCorrected].find((id) => variables[id] === undefined);
    if (unset !== undefined) return { failed: `${T} can't use ${nameOf(unset)}: no step has set it on this path.` };
    const correction = variables[step.correction];
    if (typeof correction !== "string") return { failed: `${T} learns from ${nameOf(step.correction)}, which isn't text.` };
    if (!correction.trim()) return { wayOut: WAY_OUT.next };
    const improves: AiStep[] = [];
    for (const id of step.improves) {
      const s = job.steps.find((x) => x.id === id);
      if (s?.kind !== "ai") return { failed: s ? `${T} improves "${s.title}", which isn't an AI step.` : `${T} improves a step the job no longer has.` };
      improves.push(s);
    }
    if (!improves.length) return { failed: `${T} needs the AI step it improves.` };

    const s = await d.settings();
    const tries = step.tries ?? s.employees.stepTries;
    const max = s.employees.whatAStepLearnedMaxCharacters;
    let pending = improves;
    let tokens = 0;
    for (let round = 1; ; round++) {
      const read: { step: AiStep; learned: WhatAStepLearned; revision: number }[] = [];
      for (const ai of pending) {
        const r = await whatAStepLearned(storage, c, ai);
        if ("failed" in r) return { ...r, tokens };
        read.push({ step: ai, ...r });
      }
      const outputs = learnedOutputs(pending, s.employees.outputAttempts, max);
      const r = await forkAStep(d, c, {
        prompt: await feedbackStepPrompt(d.appDir, job, step, variables, correction, read, max),
        tools: [],
        experts: [],
        runsCommandsAndWritesFiles: false,
        model: s.employees.stepModels.feedback,
        gives: { outputs, again: await giveOutputsAgainPrompt(d.appDir, job, [], pending.map((ai) => `${ai.id}: what "${ai.title}" learned, as {"rules": [...], "examples": [...]}`)) },
      });
      tokens += r.tokens ?? 0;
      if (!("wayOut" in r)) return { ...r, tokens };
      const changed: AiStep[] = [];
      for (const { step: ai, revision } of read) {
        const a = await storage.ask(c, { op: "set", learnedBy: ai.id, learned: outputs.learned()[ai.id]!, ifRevision: revision });
        if ("failed" in a) return { ...a, tokens };
        if (a.refused === "changed-meanwhile") changed.push(ai);
        else if (a.refused === "full") return { failed: `The employee's storage is full, so what "${ai.title}" learned couldn't be kept. Its owner is told on the floor.`, tokens };
        else if (a.refused !== undefined) return { failed: refusedInWords(c, `what "${ai.title}" learned`, a.refused), tokens };
      }
      if (!changed.length) return { wayOut: WAY_OUT.next, tokens };
      if (round >= tries) return { failed: `What ${changed.map((ai) => `"${ai.title}"`).join(" and ")} learned changed on the floor while ${T} worked, ${round} times.`, tokens };
      pending = changed;
    }
  };
}
