// One answerer for every coding agent's sessions: each session is asked by its own agent's.

import type { Source } from "@isoplan/protocol/session-id";
import type { Answerer } from "./answerer.js";
import { namedSession } from "./reported-session.js";

export function answererBySource(answerers: Record<Source, Answerer>): Answerer {
  const of = (session: string): Answerer | null => {
    const named = namedSession(session);
    return named && answerers[named.source];
  };
  return {
    lead: async (session) => (await of(session)?.lead(session)) ?? null,
    ask: async (session, lead, ask) => (await of(session)?.ask(session, lead, ask)) ?? { ok: false, kind: "not-set-up", detail: `${session} is no session of a coding agent known here`, usage: null },
    close() {
      for (const answerer of Object.values(answerers)) answerer.close();
    },
  };
}
