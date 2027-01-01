// What Codex's hooks said that Isoplan's app hasn't been told yet, in the order it happened. It is kept
// for as long as the app is away, but only so much of it: a long day's work must not fill the memory of
// the process Codex runs. What is let go of first is what says the least about the work: the files an
// agent changed are told as a tool is called, and the rest of a call says nothing of them.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer } from "../../pipe/pipe.js";
import type { Thread } from "../thread/thread.js";
import { fitEvent } from "./fit-event.js";

export interface Untold {
  thread: Thread;
  event: AgentEvent;
  /** Lets its hook go back with this; null once it has. */
  letGo: ((answer: AgentAnswer) => void) | null;
}

/** The most kept: some 170 tool calls with all their hooks, or as many more as fit without what is let go of first. */
const MAX_UNTOLD = 500;

/** From the first to be let go of; every other event goes only once none of these is left. */
const LET_GO_FIRST: AgentEvent["event"][] = ["PostToolUse", "PostCompact", "PostModelRequest"];

export function createUntold({ log }: { log(text: string): void }) {
  const kept: Untold[] = [];
  let isSaid = false;
  const take = (item: Untold) => {
    const at = kept.indexOf(item);
    if (at >= 0) kept.splice(at, 1);
  };
  const oldestToLetGo = () => {
    for (const name of LET_GO_FIRST) {
      const item = kept.find((i) => i.event.event === name && !i.letGo);
      if (item) return item;
    }
    if (!isSaid) log(`Isoplan's app has been away for more than is kept for it: the oldest of what the agent did isn't reported`);
    isSaid = true;
    return kept[0]!;
  };
  return {
    /** The item as it is kept, which stands for it from then on. */
    add({ thread, event, letGo }: Untold): Untold {
      const item = { thread, event: fitEvent(event), letGo };
      kept.push(item);
      if (kept.length > MAX_UNTOLD) {
        const gone = oldestToLetGo();
        take(gone);
        gone.letGo?.({});
      }
      return item;
    },
    first: (): Untold | undefined => kept[0],
    take(item: Untold): void {
      take(item);
      if (!kept.length) isSaid = false;
    },
    all: (): readonly Untold[] => kept,
  };
}
