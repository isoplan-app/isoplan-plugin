// A builder-made employee's runs asking its storage on its office (isoplan-app#452, CONTEXT.md:
// Storage; protocol `employee-storage-request`, answered `employee-storage-answer`), and what a trial
// run keeps of its own set, add and remove steps.
// - A request names the employee and run of the step that asks, as the run's folder says (`employeeOfRun`),
//   and a trial run's get by key says `trial`; one by `learnedBy`, for what a step learned, is for
//   real in a trial run too. It is parsed with its protocol schema first: one that doesn't fit, such
//   as one past the largest message, fails the step in words and nothing is sent.
// - Its key and value are checked against the secret patterns, and what a step learned against the
//   secret and personal-data patterns (`check`): on a match nothing is sent and the step fails in
//   words, the pattern named in this computer's runner log. While the patterns can't be read nothing
//   is sent.
// - It goes through the office's link only while that link carries the family (builder-employee-link.ts),
//   sent again every SEND_AGAIN_MS while the link doesn't take it, and is waited for up to runner.json's
//   `employees.storageWaitSeconds` from when it was asked. With no answer by then the step fails.
//   Nothing is queued: a request not taken by then is never sent.
// - A trial run's set, add and remove never reach the office: what they would have kept is kept in
//   the trial run's folder, storage.json, and a later get in the same trial run reads that first.

import { randomUUID } from "node:crypto";
import path from "node:path";
import { EmployeeStorageRequestMessageSchema, PROTOCOL_VERSION, type EmployeeStorageAnswerMessage, type EmployeeStorageRequestMessage, type FlowchartValue } from "@isoplan/protocol";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import type { BuilderEmployeeFile } from "./builder-employee-file.js";
import { readJson, writeJson } from "./expert-state.js";
import type { StepContext } from "./flowchart-step-handlers.js";
import { UNREADABLE } from "./scan.js";
import type { CheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

/** How often a request the office's link didn't take is offered to it again, while its wait lasts. */
export const SEND_AGAIN_MS = 1000;

/** What a step asks of its employee's storage: a request's own fields. */
export type StorageAsk = Pick<EmployeeStorageRequestMessage, "op" | "key" | "value" | "keptForDays" | "learnedBy" | "learned" | "ifRevision">;

/** What a trial run keeps under a key: the value its set or add would have kept, or that its remove would have removed it. */
export type KeptInATrialRun = { value: FlowchartValue } | { removed: true };

/** The step that asks: its run, and its title for the words of a failure. */
export type AskingStep = Pick<StepContext, "key" | "run" | "trial"> & { step: { title: string } };

export interface EmployeeStorageClientOptions {
  /** <claudeDir>/isoplan/employees. */
  employeesDir: string;
  /** The office and the office's id for the employee of the run kept in `runDir`, or null. */
  employeeOfRun: (runDir: string) => Pick<BuilderEmployeeFile, "employee" | "server"> | null;
  storageWaitSeconds: () => Promise<number>;
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  scan: (text: string) => Promise<string | null>;
  /** The secret and personal-data check, for what a step learned. */
  check: (thing: { text: string; files: { path: string }[] }) => Promise<CheckBeforeItLeaves>;
  log: (text: string) => void;
}

export interface EmployeeStorageClient {
  /** Asks the storage of the employee whose run `c` is, and waits for its answer: the answer, refusals included, or why the step fails. */
  ask(c: AskingStep, ask: StorageAsk): Promise<EmployeeStorageAnswerMessage | { failed: string }>;
  /** Office `server` answered a request. */
  answered(server: string, m: EmployeeStorageAnswerMessage): void;
  /** What trial run `c` kept under `key`, or undefined when it kept nothing there. */
  keptInTrial(c: AskingStep, key: string): Promise<KeptInATrialRun | undefined>;
  /** Keeps `kept` under `key` for trial run `c` alone. */
  keepInTrial(c: AskingStep, key: string, kept: KeptInATrialRun): Promise<void>;
}

/** A trial run's storage.json. */
interface TrialStorageFile {
  version: 1;
  keys: Record<string, KeptInATrialRun>;
}

const runDirOf = (employeesDir: string, c: AskingStep) => path.join(employeesDir, c.key, c.trial ? "trial-runs" : "runs", c.run);

export function createEmployeeStorageClient(o: EmployeeStorageClientOptions): EmployeeStorageClient {
  const waiting = new Map<string, { server: string; answer: (a: EmployeeStorageAnswerMessage) => void }>();
  const trialChains = new Map<string, Promise<void>>();

  // The first pattern `m` matches, with whether it is one for personal data; UNREADABLE while the patterns can't be read; or null.
  const matchIn = async (m: EmployeeStorageRequestMessage): Promise<{ pattern: string; personal?: true } | typeof UNREADABLE | null> => {
    for (const text of [m.key ?? "", typeof m.value === "string" ? m.value : Array.isArray(m.value) ? m.value.join("\n") : ""]) {
      const hit = text ? await o.scan(text) : null;
      if (hit === UNREADABLE) return UNREADABLE;
      if (hit) return { pattern: hit };
    }
    if (!m.learned) return null;
    const r = await o.check({ text: [...m.learned.rules, ...m.learned.examples].join("\n"), files: [] });
    if ("unreadable" in r) return UNREADABLE;
    return "matched" in r ? { pattern: r.pattern, ...(r.matched === "personal-data" && { personal: true as const }) } : null;
  };

  async function ask(c: AskingStep, a: StorageAsk): Promise<EmployeeStorageAnswerMessage | { failed: string }> {
    const T = `"${c.step.title}"`;
    const here = o.employeeOfRun(runDirOf(o.employeesDir, c));
    if (!here) return { failed: "This employee is no longer on this computer, so its storage can't be reached." };
    const parsed = EmployeeStorageRequestMessageSchema.safeParse({ type: "employee-storage-request", v: PROTOCOL_VERSION, id: randomUUID(), employee: here.employee, run: c.run, ...(c.trial && a.op === "get" && a.key !== undefined && { trial: true }), ...a });
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return { failed: `What ${T} asks of the employee's storage doesn't fit in a message to the office (${[...issue.path.map(String), issue.message].join(": ")}), so nothing was sent.` };
    }
    const m = parsed.data;
    const matched = (hit: { pattern: string; personal?: true }) => {
      o.log(`builder-made employee ${c.key}: run ${c.run}: what "${c.step.title}" asks of its storage matched the ${hit.personal ? "personal-data" : "secret"} pattern ${hit.pattern}, so nothing was sent`);
      return { failed: hit.personal ? `What ${T} learned has personal data, so nothing was sent: the runner log on this computer says which pattern.` : `What ${T} would keep matched a secret pattern, so nothing was sent: the runner log on this computer says which.` };
    };
    const first = await matchIn(m);
    if (first !== null && first !== UNREADABLE) return matched(first);
    const seconds = await o.storageWaitSeconds();
    return new Promise((resolve) => {
      let sent = false;
      let unreadable = false;
      let offering = false;
      const done = (answer: EmployeeStorageAnswerMessage | { failed: string }) => {
        if (!waiting.delete(m.id)) return;
        clearTimeout(timer);
        clearInterval(again);
        resolve(answer);
      };
      // Checked again as it is offered, since the patterns may be read again meanwhile.
      const offer = async () => {
        if (sent || offering) return;
        offering = true;
        try {
          const hit = await matchIn(m);
          unreadable = hit === UNREADABLE;
          if (hit !== null && hit !== UNREADABLE) return done(matched(hit));
          if (!unreadable && waiting.has(m.id)) sent = o.send(here.server, m);
        } finally {
          offering = false;
        }
      };
      waiting.set(m.id, { server: here.server, answer: done });
      const timer = setTimeout(
        () =>
          done({
            failed: unreadable ? `The secret or personal-data patterns on this computer can't be read, so nothing ${T} asks of the employee's storage was sent.` : sent ? `The office didn't answer ${T} within ${seconds} seconds.` : `The office couldn't be reached within ${seconds} seconds, so nothing ${T} asks of the employee's storage was sent.`,
          }),
        seconds * 1000,
      );
      const again = setInterval(() => void offer(), SEND_AGAIN_MS);
      void offer();
    });
  }

  const trialFile = (c: AskingStep) => path.join(runDirOf(o.employeesDir, c), "storage.json");
  const readTrial = async (c: AskingStep) => (((await readJson(trialFile(c))) as TrialStorageFile | null)?.keys ?? {}) as Record<string, KeptInATrialRun>;

  return {
    ask,
    answered(server, m) {
      const w = waiting.get(m.id);
      if (!w) return o.log(`${server} answered a request to an employee's storage that nothing here waits for (${m.id})`);
      if (w.server !== server) return o.log(`${server} answered a request to an employee's storage that went to ${w.server}, so it is not taken`);
      w.answer(m);
    },
    async keptInTrial(c, key) {
      await trialChains.get(trialFile(c));
      return (await readTrial(c))[key];
    },
    keepInTrial(c, key, kept) {
      const file = trialFile(c);
      const next = (trialChains.get(file) ?? Promise.resolve()).then(async () => writeJson(file, { version: 1, keys: { ...(await readTrial(c)), [key]: kept } } satisfies TrialStorageFile));
      trialChains.set(file, next.catch(() => {}));
      return next;
    },
  };
}
