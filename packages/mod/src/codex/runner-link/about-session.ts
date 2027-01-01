// What Isoplan's app knows of a session that this process doesn't, for the tools its agent hands over and
// checks conflicts with.

import type { AboutAgentSession, PipeAgentAnswer } from "../../pipe/pipe.js";
import type { AskApp } from "./ask-app.js";

const answered = async (askApp: AskApp, message: { type: string; [field: string]: unknown }): Promise<PipeAgentAnswer | null> => {
  const said = await askApp<PipeAgentAnswer>({ source: "codex", ...message }, "agent-answer");
  return typeof said === "string" || said.answer.unregistered ? null : said.answer;
};

/** The session's folder, the files its lead changed, and which offices take it; null while the app can't be reached or hasn't the session. */
export const aboutSession = async (askApp: AskApp, session: string): Promise<AboutAgentSession | null> => (await answered(askApp, { type: "agent-session", session }))?.about ?? null;

/** The notes that wait for the agent `thread` of `session`, for a tool to give it: they count as told, so what comes back must reach the agent. Null when there are none. */
export const waitingNotes = async (askApp: AskApp, session: string, thread: string): Promise<string | null> => (await answered(askApp, { type: "agent-notes", session, thread }))?.context ?? null;
