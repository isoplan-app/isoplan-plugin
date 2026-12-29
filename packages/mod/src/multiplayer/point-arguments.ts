// What a colleague's agent gave multiplayer_send_point, read for the office's own limits, as tool-arguments.ts
// does for the others: what is wrong with it is in words for the agent, to put right.

import type { MultiplayerPointKind } from "@isoplan/protocol";
import type { MultiplayerRequest } from "./request.js";
import { LIMITS, said, wrong } from "./tool-arguments.js";

const KINDS: readonly string[] = ["heads-up", "blocker", "different-approach", "question"] satisfies MultiplayerPointKind[];

type SendPoint = Extract<MultiplayerRequest, { do: "send-point" }>;

/** The message as it goes to the office, but for which office, which session and which call. */
export function pointIn(e: Readonly<Record<string, unknown>>): { problem: string } | { request: Omit<SendPoint, "do" | "server" | "key" | "multiplayer"> } {
  if (!KINDS.includes(e.kind as string)) return { problem: `Give one of these as \`kind\`: ${KINDS.join(", ")}.` };
  const kind = e.kind as MultiplayerPointKind;
  const problem = wrong(e, { text: { most: LIMITS.words, required: true }, reason: { most: LIMITS.words, required: kind === "blocker" || kind === "different-approach" } });
  if (problem) return { problem };
  const [about, reason] = [said(e.about), said(e.reason)];
  if (about !== undefined && !/^mpp-[0-9a-f]+$/.test(about)) return { problem: "Nothing was sent. `about` is the id of a message of yours that was turned down: mpp- and letters. Leave it out for a new one." };
  return { request: { kind, text: said(e.text)!, ...(reason && { reason }), ...(about && { about }) } };
}
