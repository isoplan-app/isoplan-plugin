// What report-session.ts needs of a session of another coding agent, whose hooks tell the runner of it
// (agent-events, isoplan-app#489). It is reported as one with a hooks module is, without what only
// Claude Code's has: its plugin's state and updates, answers and messages from the floor, titles
// written by its model, and what is read off its transcript.

import type { Source } from "@isoplan/protocol/session-id";
import type { ReadInput, SourceRead } from "./claude-code.js";

export interface HookFedSource {
  source: Exclude<Source, "claude-code">;
  /** The session's facts, in place of createClaudeCode's. */
  read(input: ReadInput): Promise<SourceRead>;
  /** Whether the office at `server` takes this agent's sessions; null while it hasn't said (runner/sources-offices-take.ts). Until it has, nothing at all is sent to it. */
  officeTakes(server: string): boolean | null;
  /** The office that hasn't said can't be reached (runner/sources-offices-take.ts). */
  isOfficeAway(server: string): boolean;
  /** Whether the person can read what Isoplan shows in the session. */
  isOnScreen(): boolean;
}
