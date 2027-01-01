// The messages of a conflict between two agents that a session's app takes and sends (isoplan-app#490;
// the protocol's conflict-between-agents.ts says who sends which, and when), and one office as a session
// talks to it.

import type { ConflictBetween, ConflictChangedMessage, ConflictCheckedMessage, ConflictCheckMessage, ConflictCheckPassedOnMessage, ConflictCompareMessage, ConflictMessage, ConflictOutcomeAnswerMessage, ConflictOutcomeMessage, ConflictToldMessage, ConflictToldShownMessage } from "@isoplan/protocol";

/** A conflict note that opens a conflict with the other side, its file filled in as its agent knows it. */
export type ConflictOpened = ConflictMessage & { between: ConflictBetween };
export type ConflictsTaken = ConflictOpened | ConflictCheckPassedOnMessage | ConflictCheckedMessage | ConflictCompareMessage | ConflictOutcomeAnswerMessage | ConflictToldMessage;
export type ConflictsSent = ConflictCheckMessage | ConflictCheckedMessage | ConflictOutcomeMessage | ConflictToldShownMessage | ConflictChangedMessage;

const TAKEN: readonly string[] = ["conflict-check", "conflict-checked", "conflict-compare", "conflict-outcome-answer", "conflict-told"] satisfies Exclude<ConflictsTaken["type"], "conflict">[];
export const isConflictsMessage = (message: { type: string; between?: unknown }): message is ConflictsTaken => TAKEN.includes(message.type) || (message.type === "conflict" && message.between !== undefined);

/** Sends one on the present connection; false when it can't go now. */
export type SendToOffice = (message: ConflictsSent) => boolean;
