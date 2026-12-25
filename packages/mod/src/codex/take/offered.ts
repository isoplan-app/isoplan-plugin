// The handover a session offers its person in the footer, and what each number typed for it does: one
// place for both, so the footer never shows a number that does something else. The numbers count only in
// a session nothing was asked of yet, in the handover's repo, where a bare number can't be an answer to
// the agent. What may be done with a handover is the handover menu's to say (band/handover-menu.ts),
// as in Claude Code.

import { createHandoverMenu, type HandoverMenuItem } from "../../band/handover-menu.js";
import type { WaitingHandover } from "../../band/handover-rows.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, type Thread } from "../thread/thread.js";

/** What `1`, `2` and `3` do, by the menu's names of its choices. Each keeps its number when another isn't offered. */
const NUMBERED = ["take", "later", "reject"] as const;

export interface OfferedChoice {
  number: number;
  value: (typeof NUMBERED)[number];
  label: string;
}

export interface OfferedHandover {
  handover: WaitingHandover;
  /** How many this session can take: it is the first of them. */
  of: number;
  choices: OfferedChoice[];
}

/** The menu as it stands for the thread's session. Each call makes its own, so nothing typed before is remembered in it. */
export const handoverMenuOf = (thread: Pick<Thread, "isPrompted" | "snapshot" | "shown">) => {
  const { shown } = thread;
  const menu = createHandoverMenu(() => ({ waiting: waitingHandovers(shown), fresh: isFresh(thread), rejected: [], remindChoices: shown.remindChoices, taking: new Set(), rejecting: new Set() }));
  menu.open();
  return menu;
};

/** Null when the session can take none now, or while one is being taken. */
export function offeredHandover(thread: Pick<Thread, "isPrompted" | "snapshot" | "shown">): OfferedHandover | null {
  if (thread.shown.doing !== null) return null;
  const now = handoverMenuOf(thread).shown();
  if (!now?.takes.length || !now.handover) return null;
  const items = new Map<string, HandoverMenuItem>(now.items.map((item) => [item.value, item]));
  return {
    handover: now.handover,
    of: now.takes.length,
    choices: NUMBERED.flatMap((value, i) => {
      const item = items.get(value);
      return item ? [{ number: i + 1, value, label: item.label }] : [];
    }),
  };
}
