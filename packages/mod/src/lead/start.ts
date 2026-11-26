// Starting a session for a task (isoplan-app#253, protocol 0.16.0), as the lead's start_session tool
// does it, on the session's short link (handoff/connection.ts): a new task is created first
// (`task-create`), then `task-start` asks the office to have this machine's Isoplan app start a
// session for it. Each goes under the tool call's id, so the server answers a message sent again for
// the same call as it stands, never making a second task or start; a new call, even with the same
// input, is a new task. The server decides whether this session may start sessions. A start that
// waits is answered again on the session's own link once it goes (hooks/register.ts).

import { MAX_TASK_DEPS, MAX_TASK_SPEC_LENGTH, PROTOCOL_VERSION, type OfficeServerMessage, type TaskAnswerMessage, type TaskRefusedMessage } from "@isoplan/protocol";
import type { SideLink } from "../handoff/connection.js";
import type { Told } from "../pipe/pipe.js";
import { TokenExpired } from "../ask/ask.js";
import { refusedText, startedText, unreachableText, waitingText } from "./text.js";

// How long the server has to answer a create, and a start, which waits for the Isoplan app to start the session.
const CREATE_MS = 20000;
const START_MS = 90000;

export interface SessionStart {
  /** The tool call's id. */
  key: string;
  /** A new task's spec; or `task`, one of this session's tasks to start another attempt at. */
  spec?: string;
  task?: string;
  deps: string[];
}

/** Why a call can't be sent as it is, or null. */
export function checkStart(a: SessionStart): string | null {
  if (!a.task && !a.spec?.trim()) return "Give the task as `task`, written so it stands on its own, or an existing task's id as `task_id`.";
  if ((a.spec?.trim().length ?? 0) > MAX_TASK_SPEC_LENGTH) return `That task is too long: keep it under ${MAX_TASK_SPEC_LENGTH} characters, and put the detail in the repo where the session can read it.`;
  if (a.deps.length > MAX_TASK_DEPS) return `A task can depend on at most ${MAX_TASK_DEPS} others.`;
  return null;
}

const answerTo = (key: string) => (m: OfficeServerMessage): m is TaskAnswerMessage | TaskRefusedMessage => (m.type === "task" || m.type === "task-refused") && m.key === key;

/** What the agent is told of a start: the session started, the start waits, or why not (`failed`). */
export async function startSession(link: SideLink, a: SessionStart): Promise<Told> {
  let task = a.task ?? null;
  if (!task) {
    const key = `${a.key.slice(0, 90)}:create`;
    link.send({ type: "task-create", v: PROTOCOL_VERSION, key, spec: a.spec!.trim(), deps: a.deps });
    const created = await link.next(answerTo(key), CREATE_MS);
    if (created.type === "error") return errorText(created);
    if (created.type === "task-refused") return { text: refusedText({ task: null, instead: created.instead }), failed: true };
    task = created.task.id;
  }
  link.send({ type: "task-start", v: PROTOCOL_VERSION, key: a.key, task });
  const started = await link.next(answerTo(a.key), START_MS);
  if (started.type === "error") return errorText(started);
  if (started.type === "task-refused") return { text: refusedText({ task, instead: started.instead }), failed: true };
  if (started.start?.state === "waiting") return { text: waitingText({ task, running: started.start.running, cap: started.start.cap }) };
  if (started.start?.state === "started") return { text: startedText({ session: started.start.session, task, attempt: started.task.attempt }) };
  return { text: unreachableText("the office server answered from before sessions for tasks"), failed: true };
}

function errorText(m: Extract<OfficeServerMessage, { type: "error" }>): Told {
  if (m.code === "token-expired") throw new TokenExpired(m.message);
  return { text: unreachableText(m.message || m.code), failed: true };
}
