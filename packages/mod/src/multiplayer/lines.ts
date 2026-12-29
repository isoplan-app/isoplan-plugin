// What the runner sends a session's hooks module about multiplayer sessions (isoplan-app#530), beside
// the office's own `multiplayer-state` and `multiplayer-point`, each passed on with the office it came
// from (`server`). DataLayerLine (src/lines.ts) carries them.

import type { MultiplayerFact, MultiplayerInvitationsMessage, MultiplayerPointMessage, MultiplayerSaid, MultiplayerStateMessage } from "@isoplan/protocol";

/**
 * This session was opened as a colleague's in a multiplayer session, so it isn't to change the code,
 * now or after that ends. The runner knows it from its own record (colleague-sessions.ts), and sends this
 * first to every hooks module that registers for the session, before any office answers, so the rule
 * never waits on one.
 */
export interface MultiplayerColleagueSessionLine {
  type: "multiplayer-colleague-session";
  /** The name of the person whose work it looks at. */
  owner: string;
}

/** The office's `multiplayer-state`, with its office and that office's label, as on its status line. */
export type MultiplayerStateLine = MultiplayerStateMessage & { server: string; label?: string };

/** The office's `multiplayer-point`, with its office. */
export type MultiplayerPointLine = MultiplayerPointMessage & { server: string };

/**
 * What the owner and their agent said, for the colleague's session, oldest first: held until the
 * session's next prompt or tool result, which the hooks module puts them in as context for the agent, and
 * never shown to it by a turn of their own. Once that went in, it writes a MultiplayerHeardTaken to `file`.
 * The runner keeps what isn't taken, and sends it again to a hooks module that connects, so one may
 * come twice: each is told apart by its `id`. `missed`: some before these never came.
 */
export interface MultiplayerHeardLine {
  type: "multiplayer-heard";
  server: string;
  multiplayer: string;
  said: MultiplayerSaid[];
  missed?: true;
  file: string;
}

/** `until`: the id of the last message that went into the agent's context. */
export interface MultiplayerHeardTaken {
  until: string;
}

/**
 * The quiet check of what was heard (watch.ts) found something the colleague should know now: `text`
 * says what, in a sentence or two. The hooks module wakes its agent with it, to tell the colleague.
 */
export interface MultiplayerTellLine {
  type: "multiplayer-tell";
  server: string;
  multiplayer: string;
  /** One for each finding, so one sent again is known. */
  id: string;
  text: string;
}

/**
 * The invitations waiting for this session's person from one office, the whole list each time, for the
 * band above the prompt: sent to every session with a hooks module. `repo` is the repo's own name;
 * `here`, for a session that can only be joined in itself, whether its folder is in that repo.
 */
export interface MultiplayerInvitationsLine {
  type: "multiplayer-invitations";
  server: string;
  waiting: (MultiplayerInvitationsMessage["waiting"][number] & { repo: string; here?: boolean })[];
  /** They can be joined in a session its person has open (join-from-session.ts): without it, a session that can only be joined in offers none. */
  joinsFromSession?: true;
}

/**
 * An outcome that waited here while the office couldn't be reached: the office has it now, which it
 * tells the colleague's session alone. So nobody is reminded of the message any more. `text`: what the
 * agent is still to do, when the message is its person's to decide.
 */
export interface MultiplayerOutcomeTakenLine {
  type: "multiplayer-outcome-taken";
  point: string;
  text?: string;
}

/**
 * This session took the place of another in its window, or began as a fork of it, and that one is in a
 * multiplayer session, which goes on there. Sent once to a session of a coding agent whose own process
 * doesn't know which session came before it (runner/multiplayer/left-behind.ts).
 */
export interface MultiplayerLeftBehindLine {
  type: "multiplayer-left-behind";
  /** How the multiplayer session of the one that was left stands. */
  role: MultiplayerFact["role"];
  /** `held`: an invitation that waits on this computer until the office can be reached, for `other` as its person typed them. */
  state: MultiplayerFact["state"] | "held";
  other: string;
}

const TYPES = new Set<string>(["multiplayer-colleague-session", "multiplayer-state", "multiplayer-point", "multiplayer-heard", "multiplayer-tell", "multiplayer-invitations", "multiplayer-outcome-taken", "multiplayer-left-behind"] satisfies MultiplayerLine["type"][]);
export const isMultiplayerLine = (line: { type: string }): line is MultiplayerLine => TYPES.has(line.type);

export type MultiplayerLine = MultiplayerColleagueSessionLine | MultiplayerStateLine | MultiplayerPointLine | MultiplayerHeardLine | MultiplayerTellLine | MultiplayerInvitationsLine | MultiplayerOutcomeTakenLine | MultiplayerLeftBehindLine;
