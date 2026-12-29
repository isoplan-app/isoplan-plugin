// The owner's side of the multiplayer sessions (isoplan-app#530) of this computer's Codex sessions, put
// together: what each one's agent is told (owner-agent.ts), and what is said in it, which goes to the
// colleague (conversation-from-codex.ts, through multiplayer/in-sessions.ts). In Claude Code a session's
// own hooks module does the first and its transcript has the second; Codex has neither.
//
// A session's part outlives its report and its MCP server, as its notes do.

import type { MultiplayerFact } from "@isoplan/protocol";
import type { SessionReader } from "../../codex/interface/session-reader.js";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { leadWorking } from "../../data-layer/agent-events/session-facts.js";
import { leadOf } from "../../data-layer/agent-events/session-state.js";
import type { AgentSessions } from "../../data-layer/agent-events/sessions.js";
import { endedInFailure } from "../../data-layer/agent-events/turns.js";
import type { SessionConversation } from "../../data-layer/claude-code.js";
import type { Config } from "../../data-layer/config.js";
import type { DataLayerLine } from "../../lines.js";
import type { SessionsMultiplayer } from "../../multiplayer/in-sessions.js";
import type { MultiplayerRequest } from "../../multiplayer/request.js";
import type { Told } from "../../pipe/pipe.js";
import type { NoteToAdd } from "../agent-notes.js";
import { createCodexConversation, type CodexConversation, type CodexConversationOptions } from "./conversation-from-codex.js";
import { createOwnerAgent, type OwnerAgent } from "./owner-agent.js";

export interface OwnersInCodexOptions {
  sessions: Pick<AgentSessions, "state" | "notes">;
  multiplayer: Pick<SessionsMultiplayer, "shown" | "isEnding">;
  note(session: string, note: NoteToAdd, had?: () => void): Promise<void>;
  dropNotes(session: string, isIt: (key: string) => boolean): Promise<void>;
  /** Sends an office something as the session's agent. */
  request(session: string, request: MultiplayerRequest): Promise<Told>;
  newestTurns: SessionReader["newestTurns"];
  beganBy: CodexConversationOptions["beganBy"];
  prompt(file: string): Promise<string>;
  log(text: string): void;
}

export interface OwnersInCodex {
  /** A line of the app's on its way to the session. */
  took(session: string, line: DataLayerLine): void;
  /** What came of a request of the session's; nothing for one this has no part in, such as Claude Code's. */
  asked(session: string, request: MultiplayerRequest, told: Told): void;
  /** An event of the session's hooks, once it was taken in. */
  heard(event: AgentEvent): void;
  /** A pass of the session's report: what is said in it, while a colleague's agent reads that. */
  passed(session: string, times: Pick<Config, "stalledMinutes" | "failedCallSeconds">): SessionConversation | undefined;
  /** The multiplayer sessions a session is in, on either side, that haven't ended and aren't about to. */
  open(session: string): MultiplayerFact[];
  /** Whom the session's invitation is for that waits here until the office can be reached, as its person typed them; null when none does. */
  invitationWaiting(session: string): string | null;
}

interface Owner {
  agent: OwnerAgent;
  conversation: CodexConversation | null;
  transcript: string | null;
  failedCallSeconds: number;
  /** When each multiplayer session went live, on this computer's clock (relay.ts says why the earliest reckoning). */
  liveAt: Map<string, number>;
  /** An invitation that waits for the office, until that took or refused it. */
  waiting: { key: string; person: string } | null;
}

export function createOwnersInCodex(o: OwnersInCodexOptions): OwnersInCodex {
  const owners = new Map<string, Owner>();
  const of = (session: string): Owner => {
    let owner = owners.get(session);
    if (!owner) owners.set(session, (owner = made(session)));
    return owner;
  };

  function made(session: string): Owner {
    const couldnt = (what: string) => (err: Error) => o.log(`a note about the multiplayer session of ${session} couldn't be ${what}: ${err.message}`);
    const owner: Owner = {
      agent: createOwnerAgent({
        notes: {
          add: (note, had) => void o.note(session, note, had).catch(couldnt("kept")),
          drop: (isIt) => void o.dropNotes(session, isIt).catch(couldnt("taken back")),
          startsSoon: () => o.sessions.notes(session).waiting.some((note) => note.agent === session && note.line !== null && note.starts !== false),
        },
        turn() {
          const state = o.sessions.state(session);
          if (!state) return { id: null, open: false, failed: false, ended: [] };
          const lead = leadOf(state);
          return { ...lead.turn, failed: endedInFailure(lead, Date.now(), owner, state.ready) };
        },
        request: (request) => o.request(session, request),
        shown: (...about) => void o.multiplayer.shown(session, ...about),
        isEnding: (...about) => o.multiplayer.isEnding(session, ...about),
        prompt: o.prompt,
        log: o.log,
      }),
      conversation: null,
      transcript: null,
      failedCallSeconds: Infinity,
      liveAt: new Map(),
      waiting: null,
    };
    return owner;
  }

  /** From when what is said may go to a colleague, by any of `live`. */
  const from = ({ liveAt }: Owner, live: MultiplayerFact[]) => Math.min(...live.map(({ id, passOn }) => (passOn?.from ? Date.parse(passOn.from) : (liveAt.get(id) ?? Date.now()))));

  return {
    took(session, line) {
      const owner = of(session);
      if (line.type === "multiplayer-state") for (const { id, role, state, liveSeconds = 0 } of line.sessions) if (role === "owner" && state === "live") owner.liveAt.set(id, Math.min(owner.liveAt.get(id) ?? Infinity, Date.now() - liveSeconds * 1000));
      if (line.type === "multiplayer-state" ? line.sessions.some(({ role, state }) => role === "owner" && state !== "ended") : line.type === "held-ended" && line.what === "invitation" && line.key === owner.waiting?.key) owner.waiting = null;
      owner.agent.took(line);
    },
    open: (session) => owners.get(session)?.agent.open() ?? [],
    invitationWaiting: (session) => owners.get(session)?.waiting?.person ?? null,
    asked(session, request, told) {
      const owner = owners.get(session);
      if (!owner) return;
      if (request.do === "invite") owner.waiting = told.held ? { key: request.key, person: request.person } : null;
      owner.agent.asked(request, told);
    },
    heard(event) {
      if (event.thread !== event.session) return;
      const owner = of(event.session);
      owner.transcript = event.data.transcript_path ?? owner.transcript;
      owner.conversation?.heard(event);
      if (event.event === "UserPromptSubmit") owner.agent.prompted(event.data.turn_id, event.data.prompt);
    },
    passed(session, times) {
      const owner = owners.get(session);
      const state = o.sessions.state(session);
      if (!owner || !state) return undefined;
      owner.failedCallSeconds = times.failedCallSeconds;
      owner.agent.passed();
      const live = owner.agent.live();
      if (!live.length) {
        owner.conversation = null;
        return undefined;
      }
      owner.conversation ??= createCodexConversation({ session, transcript: () => owner.transcript, newestTurns: o.newestTurns, beganBy: o.beganBy, log: o.log });
      const lead = leadOf(state);
      return owner.conversation.read({ turnOpen: lead.turn.open && !endedInFailure(lead, Date.now(), times, state.ready), working: leadWorking(state, Date.now(), times) }, from(owner, live));
    },
  };
}
