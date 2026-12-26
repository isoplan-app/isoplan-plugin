// The multiplayer sessions this session's person ended here, or whose invitation they took back
// (isoplan-app#530), from the moment they asked. Two things then tell of the end, in either order: the answer to
// whoever asked (multiplayer-command.ts), and the office's next state (multiplayer-register.ts). Its person
// reads one of them. Meanwhile, and after it, nothing more of the owner's conversation goes to a colleague's agent
// (multiplayer-heard.ts); should the office refuse the end, all of it goes on. And once they were told that it
// ended, or ends, nothing here says that it goes on, whatever the office last said of it.

import type { MultiplayerFact } from "@isoplan/protocol";
import type { Host } from "./host.js";
import { endedLine } from "./multiplayer-notes.js";
import { open, type Known } from "./multiplayer-state.js";

/** `asked`: whoever asked says what came of it, `office` being what the office said meanwhile. `held`: it goes once the office can be reached, and only the office's word says that it ended. */
type Ending = { stands: "asked"; office?: MultiplayerFact } | { stands: "held" } | { stands: "ended" };

const endings = new Map<string, Ending>();
let onAsked: (id: string) => void = () => {};

/** What else is done the moment one is asked for. */
export function whenEndAsked(then: (id: string) => void): void {
  onAsked = then;
}

/** Its person asked here to end `id`. `endAnswered` follows. */
export function endAsked(id: string): void {
  endings.set(id, { stands: "asked" });
  onAsked(id);
}

/** What came of asking; gives what the office said of its end meanwhile, which nobody was told yet. */
export function endAnswered(id: string, came: "ended" | "held" | "failed"): MultiplayerFact | undefined {
  const ending = endings.get(id);
  const office = ending?.stands === "asked" ? ending.office : undefined;
  if (came === "failed" && !office) endings.delete(id);
  else endings.set(id, { stands: came === "held" && !office ? "held" : "ended" });
  return office;
}

/** The office refused the end of `id` once it could be reached: it goes on. */
export const heldEndRefused = (id: string): void => void endings.delete(id);

/** Whether its person asked here to end it, and the office hasn't refused that. */
export const isEndedHere = (id: string): boolean => endings.has(id);

/** What its person was told of the end they asked for here: that it `ended`, or that it does once the office can be reached (`held`). */
export function toldOfEnd(id: string): "held" | "ended" | undefined {
  const stands = endings.get(id)?.stands;
  return stands === "asked" ? undefined : stands;
}

/** The ones that haven't ended, without those that ended here, whose state may still be on its way from the office. */
export const goingOn = (): Known[] => open().filter((s) => toldOfEnd(s.id) !== "ended");

/** The office says that it ended: its person is told, unless whoever asked for it here does that. */
export function sayEnded($: Host, fact: MultiplayerFact): void {
  const ending = endings.get(fact.id);
  if (ending?.stands === "asked") ending.office = fact;
  else if (ending?.stands !== "ended") $.ui.log(endedLine(fact));
}

export function endingsForgotten(): void {
  endings.clear();
}
