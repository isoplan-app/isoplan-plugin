// What a session's hooks module asks the runner to do about a multiplayer session (isoplan-app#530):
// it runs `node dist/multiplayer.js --session <id> --cwd <folder>` (main.ts) with a MultiplayerRequest
// as JSON on stdin, which goes to the runner over its pipe (src/pipe) as a PipeMultiplayer. The script
// prints what the agent, or for a request of the person's own the band, is told, and exits 0, 2 when it
// wasn't done, 3 for an outcome, an invitation or an end the runner holds, which nobody else is told of
// before the office can be reached, or 4 for an outcome of a message that has one already.
//
// A request that only the session's person may make, inviting someone, ending it, or answering an
// invitation, is taken only with `personKey`: the key the runner gave the registered hooks module in its
// `settings-key` line and never prints or writes. It keeps an agent's ordinary scripts out; like the
// settings menu's, it doesn't hold against a program of the same user's that poses as a hooks module.

import type { MultiplayerChoice, MultiplayerGiveOutcomeMessage, MultiplayerPlace, MultiplayerPointKind } from "@isoplan/protocol";

/**
 * `key`: the tool call's id, so one sent again is the same. An invitation names every office that sent
 * this session a `multiplayer-state`, in `servers`: it goes to the first that has the person. Each other
 * request names in `server` the office its multiplayer session is in.
 */
export type MultiplayerRequest =
  | { do: "invite"; servers: string[]; key: string; personKey: string; person: string; view?: string; title: string; summary: string; brief: string }
  | ({ server: string } & MultiplayerRequestToItsOffice);

type MultiplayerRequestToItsOffice =
  | { do: "write-brief"; key: string; multiplayer: string; title: string; summary: string; brief: string }
  | { do: "send-point"; key: string; multiplayer: string; kind: MultiplayerPointKind; text: string; reason?: string; about?: string }
  | { do: "give-outcome"; key: string; point: string; outcome: MultiplayerGiveOutcomeMessage["outcome"]; words: string; proof?: string; choices?: MultiplayerChoice[]; choice?: string; ownerSaid?: string }
  // The agent was shown the point at this revision: nothing is printed.
  | { do: "point-shown"; point: string; revision: number }
  | { do: "end"; key: string; personKey: string; multiplayer: string }
  // `here`: an accept that joins in the very session that asks, which its office opens no other for.
  // `again`: the app asked before stopped with no answer, so its office may have taken it.
  | { do: "answer-invitation"; personKey: string; multiplayer: string; answer: "accept" | "decline"; place?: MultiplayerPlace; here?: true; again?: true }
  // Its person gave up on an accept of theirs that joins in this session, which the office may have taken.
  | { do: "stop-joining"; personKey: string; multiplayer: string };

/** A MultiplayerRequest on the runner's pipe, from the hooks module of `session`. */
export interface PipeMultiplayer {
  type: "multiplayer";
  v: 1;
  token: string;
  session: string;
  cwd: string;
  request: MultiplayerRequest;
}

/** One as it is carried out: also one that the runner makes itself, for a session of a coding agent it keeps the notes of. */
export type AskedInSession = Pick<PipeMultiplayer, "session" | "cwd" | "request"> & Partial<PipeMultiplayer>;
