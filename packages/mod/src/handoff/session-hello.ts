// The hello a session's short links open with (connection.ts): the handover commands' and the ask's.
// It says which coding agent's session it is, by its source and in its id, so the office places what
// follows with the facts the session itself reports.

import os from "node:os";
import { PROTOCOL_VERSION, type HelloMessage, type Project } from "@isoplan/protocol";
import { sessionId, type Source } from "@isoplan/protocol/session-id";

export interface WhoSaysHello {
  source: Source;
  /** The session's bare id. */
  session: string;
  account: HelloMessage["account"];
  /** What the session reports as at that office, or for a take, the project of the handoff's room. Never a repo the office doesn't take (#91). */
  project: Project;
  token?: string | undefined;
}

export const sessionHello = ({ source, session, account, project, token }: WhoSaysHello): HelloMessage => ({
  type: "hello",
  v: PROTOCOL_VERSION,
  source,
  account,
  machine: { name: os.hostname() },
  session: sessionId(source, session),
  project,
  ...(token ? { token } : {}),
});
