// The get, set and remove steps (isoplan-app#452, CONTEXT.md: Storage), as the protocol gives their
// meaning (flowchart-steps-storage.ts), each asking its employee's storage on the office through
// employee-storage-client.ts:
// - A key is its parts joined, each a fixed text or a variable's value as text, a yes or no as `yes`
//   or `no`. A part from a variable no step has set on this path, or from a list, fails the step in
//   words, as does a key that comes out empty or longer than MAX_STORAGE_KEY_LENGTH.
// - A get gives the value kept, which must fit `givesTheValue`'s type, and whether one was kept
//   (`givesWhetherFound`). With nothing kept the variable takes its type's empty value: "", 0, no or
//   an empty list; a one-of is left as it is.
// - A set keeps its value, for `keptForDays` when given; `how: "add"` adds a number to the one kept,
//   as one act on the office. A remove removes what is kept.
// - In a trial run a get reads for real, after what the trial run kept itself; a set, add or remove
//   only keeps what it would have done for the trial run (an add from the value it reads), and its
//   record line says `onlyShown`, taking in what it would have sent: the key, and a set's or add's
//   value and days kept.
// - Whatever the office refuses, or no answer in time, fails the step in words; it takes its `failed`
//   way out if it has one.

import { MAX_STORAGE_KEY_LENGTH, WAY_OUT, type EmployeeStorageAnswerMessage, type FlowchartJob, type FlowchartValue, type FlowchartVariable, type GetStep, type RemoveStep, type RunRecordValue, type SetStep, type StorageKeyPart, whyAValueDoesNotFit } from "@isoplan/protocol";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import type { StepContext, StepHandler, StepHandlers } from "./flowchart-step-handlers.js";
import { valueAsText } from "./flowchart-step-logic.js";
import type { FlowchartValues } from "./flowchart-run-state.js";

const nameOf = (job: FlowchartJob, variable: string) => `"${job.variables.find((v) => v.id === variable)?.name ?? variable}"`;
const notSet = (c: StepContext, variable: string): { failed: string } => ({ failed: `"${c.step.title}" can't use ${nameOf(c.job, variable)}: no step has set it on this path.` });

/** A variable's empty value, by its type; undefined for a one-of, which is left as it is. */
const EMPTY: Record<FlowchartVariable["type"], FlowchartValue | undefined> = { text: "", number: 0, "yes-or-no": false, list: [], "one-of": undefined };

/** Step `c`'s key, its parts joined, or why it can't be made. */
function keyOf(c: StepContext<GetStep | SetStep | RemoveStep>): string | { failed: string } {
  let key = "";
  for (const part of c.step.key as StorageKeyPart[]) {
    if ("text" in part) {
      key += part.text;
      continue;
    }
    const value = c.variables[part.variable];
    if (value === undefined) return notSet(c, part.variable);
    if (Array.isArray(value)) return { failed: `"${c.step.title}" can't make its key from ${nameOf(c.job, part.variable)}, which is a list.` };
    key += valueAsText(value);
  }
  if (key === "") return { failed: `"${c.step.title}" has no key.` };
  if (key.length > MAX_STORAGE_KEY_LENGTH) return { failed: `"${c.step.title}"'s key is longer than ${MAX_STORAGE_KEY_LENGTH.toLocaleString("en")} characters.` };
  return key;
}

/** Why the office refused step `c`, in words. */
export function refusedInWords(c: StepContext, key: string, refused: NonNullable<EmployeeStorageAnswerMessage["refused"]>): string {
  switch (refused) {
    case "full":
      return `The employee's storage is full, so "${c.step.title}" couldn't keep its value. Its owner is told on the floor.`;
    case "not-a-number":
      return `"${c.step.title}" can't add to what is kept under "${key}": it isn't a number.`;
    case "changed-meanwhile":
      return `What is kept under "${key}" changed while "${c.step.title}" worked.`;
    case "employee-gone":
      return "The office no longer has this employee.";
    case "not-this-computer":
      return "The office says this employee doesn't run on this computer.";
  }
}

/** Asks storage for `c`'s step: the answer, or why the step fails. */
async function asked(storage: EmployeeStorageClient, c: StepContext, key: string, ask: Parameters<EmployeeStorageClient["ask"]>[1]): Promise<EmployeeStorageAnswerMessage | { failed: string }> {
  const a = await storage.ask(c, ask);
  if ("failed" in a) return a;
  return a.refused !== undefined ? { failed: refusedInWords(c, key, a.refused) } : a;
}

/** What is kept under `key` for step `c`: in a trial run what it kept itself first, else the office's. */
async function read(storage: EmployeeStorageClient, c: StepContext, key: string): Promise<{ found: boolean; value?: FlowchartValue } | { failed: string }> {
  const kept = c.trial ? await storage.keptInTrial(c, key) : undefined;
  if (kept) return "value" in kept ? { found: true, value: kept.value } : { found: false };
  const a = await asked(storage, c, key, { op: "get", key });
  if ("failed" in a) return a;
  return { found: a.found === true, ...(a.value !== undefined && { value: a.value }) };
}

export function storageStepHandlers(storage: EmployeeStorageClient): Pick<StepHandlers, "get" | "set" | "remove"> {
  const get: StepHandler<GetStep> = async (c) => {
    const key = keyOf(c);
    if (typeof key !== "string") return key;
    const r = await read(storage, c, key);
    if ("failed" in r) return r;
    const sets: FlowchartValues = {};
    const gives = c.step.givesTheValue;
    const variable = gives === undefined ? undefined : c.job.variables.find((v) => v.id === gives);
    if (gives !== undefined && variable) {
      if (r.found) {
        const why = whyAValueDoesNotFit(variable, r.value);
        if (why) return { failed: `What is kept under "${key}" can't go in ${nameOf(c.job, gives)}: ${why}` };
        sets[gives] = r.value!;
      } else if (EMPTY[variable.type] !== undefined) sets[gives] = EMPTY[variable.type]!;
    }
    if (c.step.givesWhetherFound !== undefined) sets[c.step.givesWhetherFound] = r.found;
    return { wayOut: WAY_OUT.next, sets };
  };

  const set: StepHandler<SetStep> = async (c) => {
    const { step } = c;
    const key = keyOf(c);
    if (typeof key !== "string") return key;
    if (step.value === undefined) return { failed: `"${step.title}" has no value to keep.` };
    const value = "fixed" in step.value ? step.value.fixed : c.variables[step.value.variable];
    if (value === undefined) return notSet(c, (step.value as { variable: string }).variable);
    const adds = step.how === "add";
    if (adds && typeof value !== "number") return { failed: `"${step.title}" adds ${"fixed" in step.value ? `"${valueAsText(value as Exclude<FlowchartValue, string[]>)}"` : nameOf(c.job, step.value.variable)}, which isn't a number.` };
    if (c.trial) {
      let kept = value;
      if (adds) {
        const r = await read(storage, c, key);
        if ("failed" in r) return r;
        if (r.found && typeof r.value !== "number") return { failed: refusedInWords(c, key, "not-a-number") };
        kept = ((r.value as number | undefined) ?? 0) + (value as number);
      }
      await storage.keepInTrial(c, key, { value: kept });
      const tookIn: RunRecordValue[] = [{ name: "Key", value: key }, { name: "Value", value }, ...(step.keptForDays !== undefined ? [{ name: "Kept for days", value: step.keptForDays }] : [])];
      return { wayOut: WAY_OUT.next, tookIn, onlyShown: true };
    }
    const a = await asked(storage, c, key, { op: adds ? "add" : "set", key, value, ...(step.keptForDays !== undefined && { keptForDays: step.keptForDays }) });
    return "failed" in a ? a : { wayOut: WAY_OUT.next };
  };

  const remove: StepHandler<RemoveStep> = async (c) => {
    const key = keyOf(c);
    if (typeof key !== "string") return key;
    if (c.trial) {
      await storage.keepInTrial(c, key, { removed: true });
      return { wayOut: WAY_OUT.next, tookIn: [{ name: "Key", value: key }], onlyShown: true };
    }
    const a = await asked(storage, c, key, { op: "remove", key });
    return "failed" in a ? a : { wayOut: WAY_OUT.next };
  };

  return { get, set, remove };
}
