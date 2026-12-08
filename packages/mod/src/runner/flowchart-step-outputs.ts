// What an AI or tool step gives back through Isoplan's give_outputs tool (isoplan-app#450): each of
// its outputs by its variable's name, checked with the protocol's whyAValueDoesNotFit. One that
// doesn't fit, is missing, or isn't one of its outputs is answered as an error naming each, and the
// step gives them all again; after `attempts` such answers the step fails. Once they fit they are in,
// and a second call is refused.

import { whyAValueDoesNotFit, type FlowchartJob, type FlowchartValue } from "@isoplan/protocol";
import type { FlowchartValues } from "./flowchart-run-state.js";

export interface StepOutputs {
  /** give_outputs' handler for this step's process. */
  give(outputs: Record<string, unknown>): Promise<{ text: string; isError?: boolean }>;
  /** Its outputs by variable id, once they fit. */
  given(): FlowchartValues | null;
  /** Why it failed to give them, after its last attempt. */
  failed(): string | null;
}

export function stepOutputs(job: FlowchartJob, outputs: readonly string[], attempts: number): StepOutputs {
  const variables = outputs.flatMap((id) => job.variables.filter((v) => v.id === id));
  let given: FlowchartValues | null = null;
  let failed: string | null = null;
  let wrong = 0;
  return {
    async give(values) {
      if (given) return { text: "Your outputs are in already: reply with only the word: done.", isError: true };
      if (failed) return { text: "This step has failed already: stop now.", isError: true };
      const named = new Set(variables.map((v) => v.name));
      const problems = [
        ...Object.keys(values).filter((name) => !named.has(name)).map((name) => `"${name}" isn't one of this step's outputs.`),
        ...variables.flatMap((v) => {
          const why = values[v.name] === undefined ? `"${v.name}" is missing.` : whyAValueDoesNotFit(v, values[v.name]);
          return why ? [why] : [];
        }),
      ];
      if (!problems.length) {
        given = Object.fromEntries(variables.map((v) => [v.id, values[v.name] as FlowchartValue]));
        return { text: "Your outputs are in. Reply with only the word: done." };
      }
      wrong++;
      if (wrong >= attempts) {
        failed = `Its outputs didn't fit, ${wrong} times: ${problems.join(" ")}`;
        return { text: `${problems.join(" ")} That was the last attempt, so this step has failed: stop now.`, isError: true };
      }
      return { text: `${problems.join(" ")} Give all of them again with give_outputs.`, isError: true };
    },
    given: () => given,
    failed: () => failed,
  };
}
