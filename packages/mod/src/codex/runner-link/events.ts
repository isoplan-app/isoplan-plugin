// Each of Codex's hooks, told to Isoplan's app as an `agent-event`, and what the app has to say back.
//
// - One after another, in the order they came: the hooks of tool calls that run side by side come at once.
// - A hook holds the agent up while it runs, so none waits long: one the app can't be told now is kept
//   (untold.ts), and told once it can (the app starting again, as it does with each update, loses no
//   edit). What comes back for one told late, or too slowly for its hook, goes with the thread's next one,
//   or as much of it as Codex keeps whole (hook-tool/context-limit.ts), and the rest with those after it.
// - An app that hasn't the session (it has just started) is given the time to take it, once: the first
//   hook that finds it so waits for the session's link, and those after it don't until that is mended.
// - For an app that is there and doesn't answer (app-silence.ts) a hook waits once too, not each time.
//
// A Stop told late says it doesn't mind (`stop_hook_active`): its turn is over, so the app must not
// answer with something to go on with, and count it as told.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer, PipeAgentAnswer } from "../../pipe/pipe.js";
import { textsThatFit, type PartWords } from "../../texts-that-fit.js";
import { PROMPT_CONTEXT_MAX_BYTES, TOOL_CONTEXT_MAX_BYTES } from "../hook-tool/context-limit.js";
import type { Thread } from "../thread/thread.js";
import type { AppSilence } from "./app-silence.js";
import type { AskApp } from "./ask-app.js";
import { createUntold, type Untold } from "./untold.js";

export interface EventsOptions {
  askApp: AskApp;
  silence?: Pick<AppSilence, "isSilent">;
  /** The app has the event's session, or gets it within `ms`: false when it doesn't (link.ts). */
  connected(session: Thread, ms: number): Promise<boolean>;
  /** What the agent is told of a text that goes in parts. */
  parts: PartWords;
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
const APP_TAKES_SESSION_MS = 3000;
/** Tried this often for a session that isn't this process's own to connect: a subagent's lead's. */
const AGAIN_MS = 250;
/** For an app that has stopped answering: more than one needs that is well again. */
const SILENT_MS = 100;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** How much the agent can be told with this event, in bytes; only these can carry anything. */
const room = ({ event }: AgentEvent) => (event === "PostToolUse" ? TOOL_CONTEXT_MAX_BYTES : event === "UserPromptSubmit" ? PROMPT_CONTEXT_MAX_BYTES : 0);

/** The event as it is told once its hook has gone back. */
const toldLate = (event: AgentEvent): AgentEvent => (event.event === "Stop" || event.event === "SubagentStop" ? ({ ...event, data: { ...event.data, stop_hook_active: true } } as AgentEvent) : event);

export function createEvents({ askApp, silence, connected, parts, answerMs, retryMs, log }: EventsOptions): Events {
  const untold = createUntold({ log });
  let isTelling = false;
  let isWaitedFor = true; // an app that hasn't the session is given time, until it was and still hadn't
  let again: NodeJS.Timeout | null = null;
  let isStopped = false;

  const send = async ({ event, letGo }: Untold): Promise<AgentAnswer | "untold"> => {
    const said = await askApp<PipeAgentAnswer>({ type: "agent-event", ...(letGo ? event : toldLate(event)) }, "agent-answer", AbortSignal.timeout(2 * answerMs));
    // It has the event, and is too busy to say anything about it: not sent again, or those after it would never go.
    if (said === "called-off") return {};
    if (typeof said === "string" || said.answer.unregistered) return "untold";
    const { context, notice, hold } = said.answer;
    return { ...(context && { context }), ...(notice && { notice }), ...(hold && { hold }) };
  };

  // Once more for an app that is about to have the session.
  async function tellOne(item: Untold): Promise<AgentAnswer | "untold"> {
    const first = await send(item);
    if (first !== "untold" || !isWaitedFor || !item.letGo) return first;
    const { thread } = item;
    const until = Date.now() + APP_TAKES_SESSION_MS;
    let answer: AgentAnswer | "untold" = first;
    if (thread.session === thread.id) {
      if (await connected(thread, APP_TAKES_SESSION_MS)) answer = await send(item);
    } else
      while (answer === "untold" && Date.now() < until && !isStopped) {
        await pause(AGAIN_MS);
        answer = await send(item);
      }
    if (answer === "untold") isWaitedFor = false;
    return answer;
  }

  /** Tells all that wait, oldest first, those that come meanwhile too; once one can't be told, no hook waits for its turn. */
  async function tellAll(): Promise<void> {
    if (isTelling) return;
    isTelling = true;
    try {
      for (let item = untold.first(); item && !isStopped; item = untold.first()) {
        const answer = await tellOne(item).catch((err: unknown): AgentAnswer => (log(`a hook couldn't be told to Isoplan's app: ${String((err as Error)?.stack ?? err)}`), {}));
        if (answer === "untold") {
          for (const waiting of untold.all()) letGo(waiting, {});
          return tryAgain();
        }
        untold.take(item);
        isWaitedFor = true;
        // Its hook may have gone back without it.
        if (item.letGo) letGo(item, answer);
        else if (answer.context) item.thread.owed.push(answer.context);
      }
    } finally {
      isTelling = false;
    }
  }

  function letGo(item: Untold, answer: AgentAnswer): void {
    item.letGo?.(answer);
    item.letGo = null;
  }

  function tryAgain(): void {
    again ??= setTimeout(() => {
      again = null;
      if (!isStopped) void tellAll();
    }, retryMs).unref();
  }

  return {
    async tell(thread, event) {
      let item!: Untold;
      const answered = new Promise<AgentAnswer>((resolve) => (item = untold.add({ thread, event, letGo: resolve })));
      const holdMs = event.event === "Interrupt" ? INTERRUPT_MS : silence?.isSilent() ? SILENT_MS : answerMs;
      void tellAll();
      void pause(holdMs).then(() => letGo(item, {}));
      const answer = await answered;
      if (!room(event) || !thread.owed.length) return answer;
      const owed = [...thread.owed.splice(0), ...(answer.context ? [answer.context] : [])];
      const { context, whole, rest } = textsThatFit(owed.map((text) => ({ text })), room(event), parts);
      thread.owed.unshift(...(rest === null ? owed.slice(whole) : [rest, ...owed.slice(1)]));
      return { ...answer, context };
    },
    stop() {
      isStopped = true;
      if (again) clearTimeout(again);
    },
  };
}
