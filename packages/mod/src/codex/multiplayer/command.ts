// `$isoplan:multiplayer` (isoplan-app#530), as /isoplan:multiplayer in Claude Code (hooks/multiplayer-command.ts).
// With a person's name it lets the session's agent invite that one person, and goes on to the model with its
// skill's text (codex/skill-texts/multiplayer.md), which asks for the brief. With `end`, or with nothing after
// it, it is answered here, with no turn: `end` alone ends one, since that can't be undone, and the bare
// command says how it stands, or how to begin.
//
// Codex adds a skill's text to the prompt that begins a turn alone. Typed while the agent works, the command
// joins the turn that runs, so its text is added here.
//
// Only what its person typed does any of it (ADR 0020). An agent can send its own session a prompt; and where
// Codex doesn't say who did, nothing is done either.

import { CODEX_WORDS } from "../../agent-words.js";
import { howJoiningStands, stopJoining } from "../join/join-for-person.js";
import { endsOnceReachedLine, invitationWaitsLine } from "../../hooks/multiplayer-notes.js";
import { endedHere } from "../ended-here.js";
import type { CodexParts } from "../parts.js";
import { MULTIPLAYER_SKILL } from "../plugin-files.js";
import type { CommandDone } from "../prompt/commands.js";
import type { Used } from "../prompt/step.js";
import type { Thread } from "../thread/thread.js";
import { endOne } from "./end-one.js";
import { allowInvitation, heldInvitation } from "./invitation.js";
import { openHere, type InOffice } from "./open-here.js";
import { whyNot } from "./why-not.js";
import { alreadyWithText, colleaguesSessionText, HOW_TO_TEXT, howItStandsText, NOTHING_TO_END_TEXT, ONLY_THE_PERSON_TEXT, thenInviteText, WHO_TYPED_TEXT } from "./words.js";

/** An app that has just started has the session's offices back within this. */
const OFFICE_BACK_MS = 3000;

const TYPED_WHILE_YOU_WORK = `Isoplan: your person typed ${CODEX_WORDS.multiplayerCommand} while you work. This is what it asks of you, in their words. Do it now, then go on with what you were doing.`;

/** Whether what follows the command ends one. */
export const isEndOf = (args: string): boolean => /^end\.?$/i.test(args);

const answer = (say: string): Used => ({ to: "person", say });

export const multiplayerCommand =
  (parts: CodexParts): CommandDone =>
  async (prompt, args) => {
    const { thread } = prompt;
    const { shown } = thread;
    const now = openHere(shown);
    const stands = (s: InOffice) => (endedHere(shown, s.id) === "held" ? endsOnceReachedLine(s) : howItStandsText(s));
    const by = await prompt.typedBy();
    if (by === "program") return onlyThePerson(thread);
    const isEnd = isEndOf(args);
    const waits = heldInvitation(thread);
    if (by !== "person" && args) return answer(WHO_TYPED_TEXT);
    const joining = howJoiningStands(thread);
    if (joining !== null && !args) return answer(joining);
    if (joining !== null && isEnd) return answer(await stopText(parts, thread));
    if (isEnd && now.length) return answer(await endAll(parts, thread, now));
    if (waits !== null) return answer(invitationWaitsLine(waits));
    if (isEnd) return answer(NOTHING_TO_END_TEXT);
    if (shown.colleagueOf !== null && (args || !now.length)) return answer(colleaguesSessionText(shown.colleagueOf));
    if (!args) return answer(now.length ? now.map(stands).join("\n") : HOW_TO_TEXT);
    const [first] = now;
    if (first) return answer(endedHere(shown, first.id) === "held" ? thenInviteText(first) : alreadyWithText(first.other));
    // Before the session's first turn no office was told of it: its agent is on its way to one that can (tools/multiplayer-invite.ts).
    if (thread.isPrompted || shown.isConnected === false) {
      const why = await whyNot(thread, OFFICE_BACK_MS, prompt.signal);
      if (why !== null) return answer(why);
    }
    allowInvitation(thread, args);
    if (!prompt.isAddedToTurn) return null;
    await prompt.tellApp?.();
    return { to: "model", context: `${TYPED_WHILE_YOU_WORK}\n\n${skillsText(parts)}` };
  };

/** The skill's text without the lines that name it. */
const skillsText = ({ plugin }: CodexParts): string => plugin.text(MULTIPLAYER_SKILL).replace(/^---\r?\n[^]*?\r?\n---\r?\n/, "").trim();

/** The person reads that nothing was done, and the agent, which most likely sent it, that it never can. */
function onlyThePerson({ owed }: Thread): Used {
  const told = `Isoplan: nothing was done. ${ONLY_THE_PERSON_TEXT}`;
  if (!owed.includes(told)) owed.push(told);
  return answer(ONLY_THE_PERSON_TEXT);
}

/** The person gives up on joining one; joined in that very moment, it is ended. */
export async function stopText(parts: CodexParts, thread: Thread): Promise<string> {
  const stopped = await stopJoining(thread);
  return typeof stopped === "string" ? stopped : stopped ? endOne(parts, thread, stopped) : NOTHING_TO_END_TEXT;
}

async function endAll(parts: CodexParts, thread: Thread, sessions: readonly InOffice[]): Promise<string> {
  const said: string[] = [];
  for (const one of sessions) said.push(await endOne(parts, thread, one));
  return said.join("\n");
}
