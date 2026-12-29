// The colleague's side of the multiplayer sessions (isoplan-app#530) of this computer's Codex sessions:
// what each one's agent is told (colleague-agent.ts), put together with its notes and its offices. A
// session's part outlives its report and its MCP server, as its notes do.

import type { AgentSessions } from "../../data-layer/agent-events/sessions.js";
import type { DataLayerLine } from "../../lines.js";
import type { SessionsMultiplayer } from "../../multiplayer/in-sessions.js";
import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { Told } from "../../pipe/pipe.js";
import type { NoteToAdd } from "../agent-notes.js";
import { createColleagueAgent, type ColleagueAgent } from "./colleague-agent.js";

export interface ColleaguesInCodexOptions {
  sessions: Pick<AgentSessions, "notes">;
  multiplayer: Pick<SessionsMultiplayer, "shown" | "heardTaken">;
  note(session: string, note: NoteToAdd, had?: () => void): Promise<void>;
  dropNotes(session: string, isIt: (key: string) => boolean): Promise<void>;
  prompt(file: string): Promise<string>;
  log(text: string): void;
}

export interface ColleaguesInCodex {
  /** A line of the app's on its way to the session. */
  took(session: string, line: DataLayerLine): void;
  asked(session: string, request: MultiplayerRequest, told: Told): void;
}

export function createColleaguesInCodex(o: ColleaguesInCodexOptions): ColleaguesInCodex {
  const agents = new Map<string, ColleagueAgent>();
  const made = (session: string): ColleagueAgent => {
    const couldnt = (what: string) => (err: Error) => o.log(`a note about the multiplayer session of ${session} couldn't be ${what}: ${err.message}`);
    return createColleagueAgent({
      notes: {
        add: (note, had) => void o.note(session, note, had).catch(couldnt("kept")),
        drop: (isIt) => void o.dropNotes(session, isIt).catch(couldnt("taken back")),
        told: () => o.sessions.notes(session).told ?? [],
      },
      shown: (...about) => void o.multiplayer.shown(session, ...about),
      heard: (...about) => o.multiplayer.heardTaken(session, ...about),
      prompt: o.prompt,
      log: o.log,
    });
  };
  return {
    took(session, line) {
      let agent = agents.get(session);
      if (!agent) agents.set(session, (agent = made(session)));
      agent.took(line);
    },
    asked: (session, request, told) => agents.get(session)?.asked(request, told),
  };
}
