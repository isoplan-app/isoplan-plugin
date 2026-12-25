// The order in which a person's prompt is offered to Isoplan's parts, before it goes to the model:
//
// 1. an open list's: the number of a choice, or the code that confirms a change (menus/open-list.ts);
// 2. a waiting handover's `1`, `2` or `3` (take/waiting-handover.ts);
// 3. a command, `$isoplan:…` (commands.ts).
//
// The list goes first since it is what the person is looking at. A prompt no step takes goes on to the
// model, and only then is Isoplan's app told of it: told of one that was used up here, it would show a
// turn that has begun and never ends.
//
// Only what the person typed gets here: what a lead's model tells a subagent also comes as a prompt, and
// must never pick from a menu, confirm a change or take a handover (hook-tool/agent-event-tool.ts).

import type { PersonsPrompt, PromptStep, Used } from "./step.js";

/** Offers `prompt` to each step in turn: what the first that took it made of it, or null when none did. A step that fails has taken it. */
export async function runSteps(steps: readonly PromptStep[], prompt: PersonsPrompt, log: (text: string) => void): Promise<Used | null> {
  for (const step of steps) {
    try {
      const used = await step(prompt);
      if (used) return used;
    } catch (err) {
      log(`a prompt for Isoplan failed: ${String((err as Error)?.stack ?? err)}`);
      return { to: "person", say: "Isoplan couldn't do that just now. Try again in a moment." };
    }
  }
  return null;
}
