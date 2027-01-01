// The office's part in a handover, as its server does it: it takes one of this computer's sessions and
// says who has it now, lists Kim's for the person here, gives it for its take code, and passes a question
// on to Kim's session, which answers.

import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import type { Message, Office, OfficeOptions } from "./office.js";

export const CODE = "K4P9-2QXA";
/** The code it waits under once a take of it failed. */
export const NEXT_CODE = "M3TR-7VWB";
/** The code of a handover made here. */
export const GIVEN_CODE = "WXYZ-2345";
const ID = "h7k2";

export interface KimsHandover {
  title: string;
  brief: string;
  /** Each repo by its path in the session's folder, with its remote and the commit Kim pushed to the handover's branch. */
  repos: { path: string; remote: string; branch: string; commit: string }[];
}

export interface HandoverOffice {
  options: OfficeOptions;
  /** Kim hands `handover` over to the person here: it waits for them. */
  wait(office: Office, handover: KimsHandover): void;
  /** What happens as the office hears a message of a type; it replies once that is done. */
  on: Record<string, () => Promise<unknown> | void>;
}

/** The branch a handover's work is on. */
export const HANDOVER_BRANCH = `isoplan/handoff/${ID}`;

export function handoverOffice(answer = "For the audit."): HandoverOffice {
  let waiting: KimsHandover | null = null;
  let code = CODE;
  let office: Office | null = null;
  const on: HandoverOffice["on"] = {};
  const project = "github.com/team/app";
  const tell = (took: object[] = []) =>
    office?.sayToApp({ type: "handovers", v, waiting: waiting ? [{ id: ID, from: "Kim", code, project, linkSecret: "s".repeat(32), task: false, title: waiting.title, repos: waiting.repos.map(({ path, remote }) => ({ path, remote })) }] : [], given: [], took, rejected: [] });
  const reply: Record<string, (message: Message) => Message | undefined> = {
    "hand-over-check": ({ handoff }) => ({ type: "hand-over-ready", handoff, to: { id: "claude:acc-2", name: "Kim" } }),
    "hand-over": ({ handoff }) => ({ type: "handed-over", handoff: (handoff as { id: string }).id, to: { id: "claude:acc-2", name: "Kim" }, code: GIVEN_CODE }),
    // Without its title, which goes only with the handovers that wait.
    take: (message) => (waiting && message.code === code ? { type: "handoff", handoff: { id: ID, brief: waiting.brief, repos: waiting.repos } } : { type: "error", code: "no-such-handoff", message: "no handoff waits under that code" }),
    "ask-room": ({ question, key }) => ({ type: "asked", question: "q1", text: question, state: "answered", answer, owner: "Kim", ...(key ? { key } : {}) }),
  };
  let session: unknown;
  const answered = (type: string, message: Message) => {
    if (type === "hello") session = message.session;
    if (type === "taken" && (message.failures as { repo?: string }[]).some(({ repo }) => !repo)) {
      // Nothing was checked out: it waits again, under a new code.
      code = NEXT_CODE;
      tell();
    } else if (type === "taken") {
      // It waits no more, and the session that took it may ask Kim's.
      waiting = null;
      tell([{ id: ID, session, room: "r1", owner: { id: "claude:acc-2", name: "Kim" }, granted: true }]);
    }
    return reply[type]?.(message);
  };
  const heard = (type: string) => (message: Message) => {
    const first = on[type]?.();
    if (!first) return answered(type, message);
    void first.then(() => {
      const later = answered(type, message);
      // The newest link is the one that asked.
      if (later) office?.say({ v, ...later } as Message);
    });
    return undefined;
  };
  return {
    on,
    options: {
      replies: Object.fromEntries(["hello", "taken", ...Object.keys(reply)].map((type) => [type, heard(type)])),
      answer({ path }) {
        if (path.endsWith("/repos")) return { body: { version: "v1", repos: [project, "github.com/team/api"] } };
        if (!path.endsWith("/handoff-room")) return undefined;
        return waiting ? { body: { project, repos: waiting.repos.map(({ path: at, remote }) => ({ path: at, remote })) } } : { status: 404, body: { error: "that take code is wrong" } };
      },
    },
    wait(here, handover) {
      waiting = handover;
      office = here;
      tell();
    },
  };
}
