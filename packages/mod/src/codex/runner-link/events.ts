// Each of Codex's hooks, told to Isoplan's app as an `agent-event`, and what the app has to say back.
//
// - One after another, in the order they came: the hooks of tool calls that run side by side come at once.
// - A hook holds the agent up while it runs, so none waits long: one the app can't be told now is kept, and
//   told once it can (the app starting again, as it does with each update, loses no edit). What comes back
//   for one told late, or too slowly for its hook, goes with the thread's next one.
// - An app that hasn't the session (it has just started) is given the time to take it, once: the first
//   hook that finds it so waits for the session's link, and those after it don't until that is mended.
//
// A Stop told late says it doesn't mind (`stop_hook_active`): its turn is over, so the app must not
// answer with something to go on with, and count it as told.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer, PipeAgentAnswer } from "../../pipe/pipe.js";
import type { Thread } from "../thread/thread.js";
import type { AskApp } from "./ask-app.js";
import { fitEvent } from "./fit-event.js";

export interface EventsOptions {
  askApp: AskApp;
  /** The app has the event's session, or gets it within `ms`: false when it doesn't (link.ts). */
  connected(session: Thread, ms: number): Promise<boolean>;
  /** How long a hook is held for the app's answer. */
  answerMs: number;
  /** How long after one that couldn't be told those that wait are tried again. */
  retryMs: number;
  log(text: string): void;
}

export interface Events {
  /** Tells the app, and answers with what goes back into the agent. Never fails. */
  tell(thread: Thread, event: AgentEvent): Promise<AgentAnswer>;
  stop(): void;
}

/** Codex gives an Interrupt hook a second in all (hook-tool/hook-entries.ts); nothing comes back for it. */
const INTERRUPT_MS = 700;
/** For an app that has just started to take the session. */
const TAKES_MS = 3000;
/** Tried this often for a session that isn't this process's own to connect: a subagent's lead's. */
const AGAIN_MS = 250;
/** The most events kept for an app that can't be reached. */
const MAX_UNTOLD = 500;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** What the agent is told with this event besides the app's own answer; only these can carry anything. */
const carries = (event: AgentEvent) => event.event === "PostToolUse" || event.event === "UserPromptSubmit";

export function createEvents({ askApp, connected, answerMs, retryMs, log }: EventsOptions): Events {
  const untold: { thread: Thread; event: AgentEvent }[] = [];
  let line: Promise<unknown> = Promise.resolve();
  let isWaitedFor = true; // an app that hasn't the session is given time, until it was and still hadn't
  let again: NodeJS.Timeout | null = null;
  let isStopped = false;

  const send = async (event: AgentEvent): Promise<AgentAnswer | "untold"> => {
    const said = await askApp<PipeAgentAnswer>({ type: "agent-event", ...fitEvent(event) }, "agent-answer", AbortSignal.timeout(2 * answerMs));
    // It has the event, and is too busy to say anything about it: not sent again, or those after it would never go.
    if (said === "called-off") return {};
    if (typeof said === "string" || said.answer.unregistered) return "untold";
    const { context, notice, hold } = said.answer;
    return { ...(context && { context }), ...(notice && { notice }), ...(hold && { hold }) };
  };

  // Once more for an app that is about to have the session.
  async function told(thread: Thread, event: AgentEvent): Promise<AgentAnswer | "untold"> {
    const first = await send(event);
    if (first !== "untold" || !isWaitedFor) return first;
    const until = Date.now() + TAKES_MS;
    let answer: AgentAnswer | "untold" = first;
    if (thread.session === thread.id) {
      if (await connected(thread, TAKES_MS)) answer = await send(event);
    } else
      while (answer === "untold" && Date.now() < until && !isStopped) {
        await pause(AGAIN_MS);
        answer = await send(event);
      }
    if (answer === "untold") isWaitedFor = false;
    return answer;
  }

  /** Tells those that wait, oldest first: false when the app still can't be told. */
  async function catchUp(): Promise<boolean> {
    while (untold.length) {
      const { thread, event } = untold[0]!;
      const answer = await send(event.event === "Stop" || event.event === "SubagentStop" ? ({ ...event, data: { ...event.data, stop_hook_active: true } } as AgentEvent) : event);
      if (answer === "untold") return false;
      untold.shift();
      isWaitedFor = true;
      if (answer.context) thread.owed.push(answer.context);
    }
    return true;
  }

  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const done = line.then(work);
    line = done.catch((err: unknown) => log(`a hook couldn't be told to Isoplan's app: ${String((err as Error)?.stack ?? err)}`));
    return done;
  };

  function tryAgain(): void {
    again ??= setTimeout(() => {
      again = null;
      if (!isStopped) void inTurn(async () => (await catchUp()) || tryAgain()).catch(tryAgain);
    }, retryMs).unref();
  }

  function keep(thread: Thread, event: AgentEvent): void {
    untold.push({ thread, event: fitEvent(event) });
    if (untold.length > MAX_UNTOLD) untold.shift();
    tryAgain();
  }

  return {
    async tell(thread, event) {
      let isLate = false;
      const answered = inTurn(async (): Promise<AgentAnswer> => {
        const answer = (await catchUp()) ? await told(thread, event) : "untold";
        if (answer === "untold") {
          keep(thread, event);
          return {};
        }
        isWaitedFor = true;
        // Its hook has gone back without it.
        if (isLate && answer.context) thread.owed.push(answer.context);
        return answer;
      }).catch((): AgentAnswer => ({}));
      const answer = await Promise.race([answered, pause(event.event === "Interrupt" ? INTERRUPT_MS : answerMs).then((): AgentAnswer => ((isLate = true), {}))]);
      if (!carries(event) || !thread.owed.length) return answer;
      const owed = thread.owed.splice(0).map((o) => (typeof o === "string" ? o : (o.given(), o.text)));
      const context = [...owed, ...(answer.context ? [answer.context] : [])].join("\n\n");
      return { ...answer, context };
    },
    stop() {
      isStopped = true;
      if (again) clearTimeout(again);
    },
  };
}
