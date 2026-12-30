// `agent_event`: the tool each of Codex's hooks calls (hook-entries.ts), and through which all that
// happens in a session reaches Isoplan. A prompt of the person's is offered to Isoplan's own steps first
// (prompt/chain.ts); what goes on to the model, and everything else, is told to Isoplan's app.
//
// - It is the person's own prompt only when it was typed in the session's own thread. A prompt in a
//   subagent's thread is its lead's model talking to it, and goes straight on.
// - It never fails: Codex would show the person a failed hook, for each thing the agent does.
// - A stopped call gets no answer (mcp/server.ts), but a prompt that had already reached the model is told
//   to the app all the same.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import type { AgentAnswer } from "../../pipe/pipe.js";
import type { OriginOf } from "../interface/origin.js";
import type { Tool, ToolCall } from "../mcp/tools.js";
import { runSteps } from "../prompt/chain.js";
import type { PromptStep, Used } from "../prompt/step.js";
import { typedBy } from "../prompt/typed-by.js";
import { footerCaughtUp } from "../thread/footer-caught-up.js";
import { personHasRead, rejectionsRead } from "../thread/shown.js";
import { isFresh, type Thread, type Threads } from "../thread/thread.js";
import { hookAnswer, NOTHING, refusedCall, usedUp } from "./hook-answer.js";
import { HOOK_TOOL } from "./hook-entries.js";
import { readEvent } from "./read-event.js";
import type { ReadsOnly } from "./reads-only.js";
import { AGENT_GOES_ON_TEXT, AGENT_STOPPED_TEXT, endOfTurn, isAddedToTurn, turnSeen } from "./running-turn.js";
import { withOrigin } from "./with-origin.js";
import { writesToItself } from "./writes-to-itself.js";

export interface AgentEventToolOptions {
  threads: Threads;
  steps: readonly PromptStep[];
  /** A hook of the thread's came, with the session it is of and, on some, the session's folder: its link is made if it has none (runner-link/link.ts). */
  seen(thread: Thread): void;
  /** The person typed a prompt in a session that Codex reads no footer of Isoplan's in (window/window-open.ts). */
  typedIn?(thread: Thread): void;
  /** Whose copy a session is that began as one (with-origin.ts); without it, none is said to be. */
  originOf?: OriginOf;
  /** Why a colleague's session may not make a call (reads-only.ts); without it, every call is made. */
  readsOnly?: ReadsOnly;
  tell(thread: Thread, event: AgentEvent): Promise<AgentAnswer>;
  /** Lines that waited for the person (`Thread.toSay`) are in the conversation now. */
  said?(thread: Thread, lines: string[]): void;
  log(text: string): void;
  now?: () => number;
}

/** The events whose `cwd` is the session's folder; a tool call's is the folder it runs in. */
const SAYS_FOLDER = new Set<string>(["SessionStart", "UserPromptSubmit", "Stop"]);
/** Those a line for the person that a tool left (`Thread.toSay`) goes with: the tool's own, or the next where that one never came. */
const SHOWS_LINE = new Set<string>(["PostToolUse", "Stop", "UserPromptSubmit"]);

export function agentEventTool({ threads, steps, seen, typedIn, originOf = async () => null, readsOnly = async () => null, tell: tellApp, said, log, now = Date.now }: AgentEventToolOptions): Tool {
  const addOrigin = withOrigin(originOf);
  /** Tells the app, and answers with what it says and the lines that wait for the person. */
  async function tell(thread: Thread, event: AgentEvent): Promise<AgentAnswer> {
    const answer = await tellApp(thread, await addOrigin(event));
    if (!thread.toSay.length || !SHOWS_LINE.has(event.event)) return answer;
    const lines = thread.toSay.splice(0);
    said?.(thread, lines);
    // It stays in the conversation, so the footer lets go of it.
    if (thread.shown.said !== null && lines.includes(thread.shown.said)) thread.shown.said = null;
    return { ...answer, notice: [...lines, answer.notice].filter(Boolean).join("\n") };
  }

  async function answer(args: Record<string, unknown>, call: ToolCall): Promise<string> {
    const event = readEvent(args, call.thread, now());
    if (!event) return NOTHING;
    const thread = threads.of(event.thread);
    thread.session = event.session;
    const isLeads = event.thread === event.session;
    const { cwd } = event.data;
    if (isLeads && SAYS_FOLDER.has(event.event) && typeof cwd === "string" && cwd) thread.folder = cwd;
    // Esc on a prompt that Isoplan has, in a session nothing was asked of yet: the app would take it for the end of a turn, and none began.
    if (event.event === "Interrupt" && isLeads && isFresh(thread)) return NOTHING;
    seen(thread);
    if (event.event !== "UserPromptSubmit" || !isLeads) {
      if (isLeads) turnSeen(thread, event);
      const why = event.event === "PreToolUse" ? (writesToItself(event) ?? (await readsOnly(thread, event))) : null;
      // The app, which would take it for a change of a file, isn't told.
      if (why !== null) return refusedCall(why);
      return hookAnswer(event.event, await tell(thread, event));
    }

    thread.promptAt = event.at;
    personHasRead(thread.shown);
    const { prompt: text, transcript_path: transcript, turn_id: turn } = event.data;
    let by: ReturnType<typeof typedBy> | null = null;
    const typed = () => (by ??= typedBy(transcript, turn, { thread: event.thread, text }));
    if (typedIn && thread.readAt === null) void typed().then((who) => who === "person" && typedIn(thread));
    let hasGoneBack = false as boolean;
    const tellNow = async () => {
      thread.isPrompted = true;
      turnSeen(thread, event);
      const { context } = await tellApp(thread, await addOrigin(event));
      if (context) thread.owed.push(context);
      if (!hasGoneBack && !call.signal.aborted) return;
      const { prompt: _, ...data } = event.data;
      turnSeen(thread, { ...event, event: "Interrupt", data });
      await tellApp(thread, { ...event, event: "Interrupt", data });
    };
    const used: Used | null = await runSteps(steps, { text, thread, folder: thread.folder ?? cwd, signal: call.signal, forms: call.forms, isAddedToTurn: isAddedToTurn(thread, event), typedBy: typed, tellApp: tellNow }, log);
    hasGoneBack = used?.to === "person";
    if (used?.to === "person") {
      await footerCaughtUp(thread, call.signal);
      if (used.agentGoesOn && isAddedToTurn(thread, event)) return hookAnswer(event.event, { notice: used.say, context: AGENT_GOES_ON_TEXT });
      const end = endOfTurn(thread, event);
      if (!end) return usedUp(used.say);
      await tell(thread, end);
      return usedUp(`${used.say}\n${AGENT_STOPPED_TEXT}`);
    }
    rejectionsRead(thread.shown);
    thread.isPrompted = true;
    turnSeen(thread, event);
    // Shown with the prompt, before what the app says.
    if (used?.to === "on") thread.toSay.push(used.say);
    if (used?.to === "model") return hookAnswer(event.event, { context: used.context, ...(used.say && { notice: used.say }) });
    return hookAnswer(event.event, await tell(thread, event));
  }
  return {
    name: HOOK_TOOL,
    title: "Isoplan",
    description: "Called by Codex's own hooks, never by you.",
    inputSchema: { type: "object", additionalProperties: true },
    isCodexsOwn: true,
    isReadOnly: true,
    run: async (args, call) => ({
      text: await answer(args, call).catch((err: unknown) => {
        log(`a hook failed: ${String((err as Error)?.stack ?? err)}`);
        return NOTHING;
      }),
    }),
  };
}
