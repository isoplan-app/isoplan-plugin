// A multiplayer session (isoplan-app#530) that the person joins with their own keys, in the session they
// have open, inside their prompt's hook: the model's turn starts with the brief, which the person never
// sees, and they read one line. Not joined, their prompt is used up and they read why.
//
// - Once the app was asked, the join stands, whatever becomes of the prompt: with Esc, or an office that is
//   slow, it goes on by itself, and the footer says once it has joined. The brief then goes to the agent
//   with the person's next message.
// - What they type while it is on its way waits for it too, so nothing is ever asked of a session that
//   turns into a colleague's in the middle of it. They can stop it, and the settings open meanwhile.
// - The app is told of the prompt before the brief is made, which may ask a remote: the owner sees at once
//   that their colleague is there. By then the app has the session on record as a colleague's, and tells
//   no other office of it.

import type { MultiplayerStart } from "@isoplan/protocol";
import { createRunGit } from "../../handoff/git.js";
import { onALine } from "../../multiplayer/colleague-start.js";
import { GOES_ON_PROMPT, textsThatFit, THE_REST_PROMPT } from "../../texts-that-fit.js";
import { theirs } from "../footer/flow.js";
import type { InOffice } from "../multiplayer/open-here.js";
import { STOP_JOINING_TEXT } from "../multiplayer/words.js";
import { PROMPT_CONTEXT_MAX_BYTES } from "../hook-tool/context-limit.js";
import { NOT_READY_TEXT } from "../menus/text.js";
import type { CodexParts } from "../parts.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import { aboutSession } from "../runner-link/about-session.js";
import { briefForLater } from "../take/after-esc.js";
import type { WaitingInvitation } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { askToJoin, type Asking, type Joined } from "./ask-to-join.js";
import { COLLEAGUE_PROMPT, joinedBrief } from "./joined-brief.js";

const LATER_PROMPT = "prompts/joined-after-esc.md";

const joinedText = ({ owner, title }: Pick<MultiplayerStart, "owner" | "title">) => `Joined ${owner}${title ? ` · ${title}` : ""}.`;
const fromNowOnText = (owner: string) => `Your agent now hears what ${owner} and their agent write to each other, and is told not to change the code here.`;
/** First, where a narrow footer cuts the rest. */
const BEGIN_TEXT = "Type anything to begin.";
const slowText = (from: string) => `${from}'s office hasn't answered yet. Isoplan goes on trying, and says here once you have joined. ${STOP_JOINING_TEXT}. To work on something else meanwhile, open a new Codex session.`;
const hadTurnsText = ({ from, repo }: WaitingInvitation) => `This session was asked something already. To join ${theirs(from, Infinity)}, open a new Codex session in ${theirs(repo, Infinity)}.`;

/** One that is on its way, or done with nobody there to give it to. */
interface Joining {
  /** Whose invitation it is. */
  from: string;
  folder: string;
  server: string;
  asking: Asking;
  joined: Promise<Joined>;
  /** Once it is known. */
  result: Joined | null;
  /** The prompt that waits for it now. */
  prompt: Prompt | null;
  /** What to tell the person, once the brief waits for the agent; null until it is known with no prompt there. */
  later: Promise<string> | null;
}

type Prompt = Pick<PersonsPrompt, "thread" | "folder" | "signal" | "tellApp">;

const all = new WeakMap<Thread, Joining>();

/** Whether a join of this session's is on its way. */
export const isJoining = (thread: Thread): boolean => all.has(thread);

/** How the one that is on its way stands, for its person; null with none. */
export function howJoiningStands(thread: Thread): string | null {
  const joining = all.get(thread);
  return joining ? slowText(joining.from) : null;
}

/** The person gives it up: what they are told, or what they joined when it came through just then. */
export async function stopJoining(thread: Thread): Promise<string | InOffice | null> {
  const joining = all.get(thread);
  if (!joining) return null;
  joining.asking.stop();
  const result = await joining.joined;
  await joining.later;
  thread.shown.said = null;
  return "why" in result ? result.why : { id: result.start.id, server: joining.server, role: "colleague", other: result.start.owner, state: "live", listening: true };
}

export async function joinForPerson(parts: CodexParts, prompt: Prompt, invitation: WaitingInvitation): Promise<Used> {
  const { thread, folder } = prompt;
  const from = theirs(invitation.from, Infinity);
  // Picked in a menu that was open before one was on its way.
  if (all.has(thread)) return { to: "person", say: howJoiningStands(thread)! };
  thread.shown.joining = { from, isSlow: false };
  const about = await aboutSession(parts.askApp, thread.session);
  const why = !about || thread.settingsKey === null ? NOT_READY_TEXT : !about.isNew ? hadTurnsText(invitation) : null;
  if (why !== null || prompt.signal.aborted) {
    thread.shown.joining = null;
    return { to: "person", say: why ?? "" };
  }
  const { codexJoinGiveUpMinutes } = await parts.config();
  const asking = askToJoin(parts, thread, about!.folder ?? folder, invitation, codexJoinGiveUpMinutes * 60_000);
  const joining: Joining = { from, folder: about!.folder ?? folder, server: invitation.server, asking, joined: asking.joined, result: null, prompt: null, later: null };
  all.set(thread, joining);
  void joining.joined.then((result) => {
    joining.result = result;
    if (!joining.prompt) joining.later = later(parts, prompt, joining, result);
  });
  return (await waitFor(parts, prompt, joining))!;
}

/** What the person typed while a join is on its way: it goes on with the brief once there is one, and as it was when there is none after all. */
export async function typedWhileJoining(parts: CodexParts, prompt: Prompt): Promise<Used | null> {
  const joining = all.get(prompt.thread);
  if (!joining) return null;
  if (joining.later) {
    // It came through just before: the brief goes with this prompt, as all that waits for the agent does.
    const say = await joining.later;
    prompt.thread.shown.said = null;
    return { to: "on", say };
  }
  const used = await waitFor(parts, prompt, joining);
  return used.to === "person" && joining.result && "why" in joining.result ? { to: "on", say: used.say } : used;
}

async function waitFor(parts: CodexParts, prompt: Prompt, joining: Joining): Promise<Used> {
  joining.prompt = prompt;
  const { codexJoinWaitSeconds } = await parts.config();
  const result = await Promise.race([joining.joined, over(prompt.signal, codexJoinWaitSeconds * 1000)]);
  if (joining.prompt === prompt) joining.prompt = null;
  if (result) return joined(parts, prompt, joining, result);
  // Known in the very moment that the prompt was given up on.
  if (joining.result) joining.later = later(parts, prompt, joining, joining.result);
  if (prompt.thread.shown.joining) prompt.thread.shown.joining.isSlow = true;
  return { to: "person", say: slowText(joining.from) };
}

/** Null once `signal` is aborted, or after `ms`. */
const over = (signal: AbortSignal, ms: number) =>
  new Promise<null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms).unref();
    const stop = () => (clearTimeout(timer), resolve(null));
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
  });

/** It is known what came of it, with `prompt` still there. */
async function joined(parts: CodexParts, prompt: Prompt, joining: Joining, result: Joined): Promise<Used> {
  const { thread, signal } = prompt;
  if ("why" in result) {
    done(thread);
    return { to: "person", say: result.why };
  }
  const { brief, say, sayLater } = await begun(parts, prompt, joining, result.start);
  if (signal.aborted) {
    briefForLater(parts, thread, brief, LATER_PROMPT);
    thread.shown.said = sayLater;
    return { to: "person", say };
  }
  // Whole but for a brief that is nearly all letters of three bytes: what is over goes with what the agent does next.
  const { context, rest } = textsThatFit([{ text: brief }], PROMPT_CONTEXT_MAX_BYTES, { goesOn: parts.plugin.text(GOES_ON_PROMPT).trim(), rest: parts.plugin.text(THE_REST_PROMPT).trim() });
  if (rest !== null) thread.owed.unshift(rest);
  return { to: "model", context, say };
}

/** The same with nobody there: the person pressed Esc, or was told that the office is slow. `prompt`: the one it was asked with. */
async function later(parts: CodexParts, prompt: Prompt, joining: Joining, result: Joined): Promise<string> {
  const { thread } = prompt;
  if ("why" in result) {
    done(thread);
    thread.shown.said = result.why;
    return result.why;
  }
  const { brief, say, sayLater } = await begun(parts, prompt, joining, result.start);
  briefForLater(parts, thread, brief, LATER_PROMPT);
  thread.shown.said = sayLater;
  return say;
}

/** The session is a colleague's from here on. `sayLater`: with nobody there, so in the footer. */
async function begun(parts: CodexParts, { thread, tellApp }: Prompt, { folder }: Joining, start: MultiplayerStart): Promise<{ brief: string; say: string; sayLater: string }> {
  const { shown } = thread;
  try {
    // The app says it on the session's link too, a moment later or before.
    shown.colleagueOf = onALine(start.owner) || "someone";
    thread.isPrompted = true;
    await tellApp?.();
    const { codexJoinWaitSeconds } = await parts.config();
    const brief = await joinedBrief({ template: parts.plugin.text(COLLEAGUE_PROMPT), run: createRunGit(), checksMs: codexJoinWaitSeconds * 1000 }, start, folder);
    const joinedNow = joinedText({ owner: shown.colleagueOf, title: theirs(start.title, Infinity) });
    const fromNowOn = fromNowOnText(shown.colleagueOf);
    return { brief, say: `${joinedNow} ${fromNowOn}`, sayLater: `${joinedNow} ${BEGIN_TEXT} ${fromNowOn}` };
  } finally {
    done(thread);
  }
}

function done(thread: Thread): void {
  all.delete(thread);
  thread.shown.joining = null;
}
