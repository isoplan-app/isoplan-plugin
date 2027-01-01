// Taking a handover while the person waits on a key they pressed, or on Accept, inside the hook that
// their Enter runs (isoplan-app#490): the take is done there, and answered with one line for them and
// the brief for their agent, whose turn then starts with it. No message is queued and no command is
// typed, so nothing written for the agent is on their screen (ADR 0017).
//
// It ends in time for them (runner.json takeByKeySeconds): what is slow, asking a remote, is cut
// short (git-until.ts), and the code isn't used once the time is up or they gave up (Esc). A take
// already past that point is finished, or put back by the office to wait under a new code, never left
// between the two. So one they gave up on may still come back taken: its folder is on the handoff's
// branch, and whoever called this gives the agent the brief with the person's next message.

import fs from "node:fs/promises";
import path from "node:path";
import { HAD_TURNS } from "../runner/take-in-session.js";
import { gitUntil } from "./git-until.js";
import { settingsOf, type HandoverCall } from "./handover-call.js";
import { stop, Stop } from "./stop.js";
import { takeHere, type TakenHere } from "./take-here.js";
import { takenText } from "./taken-text.js";

export interface TakeByKeyAsked {
  code: string;
  /** The office it waits in, by its server's address; without one each is asked. */
  office?: string | null;
  /** Who handed it over, by name; null for a handover the person made to themselves. The handoff itself doesn't say. */
  from: string | null;
  /** What it is called, where that is known: an office gives a title with the handovers that wait, and not with the one taken. */
  title?: string | null;
  /** Whether an office says the handover waits for this person (runner/session-sharing.ts isWaiting). */
  waiting: boolean;
  /**
   * Whether the session has had a turn, null when that isn't known, which counts as yes: the take
   * would land in other work. False when the person typed the take command itself, which they may in
   * any session.
   */
  hadTurns: boolean | null;
  /** Aborts when the person gives up on it. */
  signal?: AbortSignal;
}

export type TakenByKey =
  /** The line the person reads, and what their agent is told, the brief with it. */
  | { taken: true; line: string; brief: string; handoff: string }
  /** Why it wasn't, for the person. */
  | { taken: false; line: string };

const GONE = "This handover isn't waiting for you any more.";
const LATE = "The handover wasn't taken: checking it took too long, so it still waits for you. Try again.";
const GIVEN_UP = "The handover wasn't taken: it still waits for you.";
// The agent's words for it ask it to pass this on; here the person reads it themselves.
const PAIR_FIRST = "This computer needs pairing with the office first: Isoplan shows a link to pair it, under the prompt or with your next one. Open it, approve it in the browser, then take the handover again.";

/** One line, with nothing in it that a terminal would act on. */
const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim();

function lineOf({ handoff, shared, dir, failures }: TakenHere, { from, title = handoff.title }: Pick<TakeByKeyAsked, "from" | "title">): string {
  const whose = from === null ? "your own handover" : `${plain(from) || "someone"}'s handover`;
  const said = [`${handoff.task ? "Started the new task in" : "Took over"} ${whose}`];
  if (title) said.push(plain(title));
  if (shared !== null) said.push(`another session works in this folder, so the work is in ${dir}`);
  if (failures.length) said.push(`couldn't check out ${failures.map((f) => f.repo).join(", ")}`);
  return said.join(" · ");
}

export async function takeByKey(call: HandoverCall, asked: TakeByKeyAsked): Promise<TakenByKey> {
  const { signal } = asked;
  try {
    if (!asked.waiting) stop(GONE);
    if (asked.hadTurns !== false) stop(HAD_TURNS);
    const deadline = Date.now() + (await settingsOf(call)).takeByKeySeconds * 1000;
    const waited: HandoverCall = { ...call, run: gitUntil(call.run, deadline, signal), words: { ...call.words, handoverNotPaired: PAIR_FIRST } };
    const beforeCodeIsUsed = () => {
      if (signal?.aborted) stop(GIVEN_UP);
      if (Date.now() >= deadline) stop(LATE);
    };
    // Read before the code is used: an update of the plugin may take its folder away meanwhile, and nothing after the take may lose the brief.
    const opening = (await fs.readFile(path.join(call.modDir, "prompts", "taken-by-key.md"), "utf8")).trim();
    const taken = await takeHere(waited, { code: asked.code, office: asked.office ?? null, beforeCodeIsUsed });
    return { taken: true, line: lineOf(taken, asked), brief: await takenText(call, taken, opening), handoff: taken.handoff.id };
  } catch (err) {
    return { taken: false, line: err instanceof Stop ? err.message : `The handover couldn't be taken: ${(err as Error)?.message ?? String(err)}` };
  }
}
