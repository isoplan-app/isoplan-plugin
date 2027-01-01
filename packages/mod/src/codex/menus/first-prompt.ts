// What a person who has a footer of their own is shown as they send a prompt, since they can't see what
// Isoplan's footer would say:
//
// - before a session's first prompt goes to the model, the invitation and the handover that wait for them
//   there, as menus (offer-waiting.ts): Codex tells Isoplan nothing of such a session any sooner, but where
//   its background server is asked (popup/waiting-popup.ts), and one answered there isn't asked again.
//   Closed, their prompt goes on as they typed it; joined or taken, it goes on with the brief.
//   Where Codex shows no menus, a line says what to type (multiplayer-news.ts has an invitation's), and their prompt isn't held up.
// - a handover of theirs that was rejected, as a line beside any prompt, once.
//
// What else they have to know comes with instead-of-footer.ts.

import { rejectionWords, type WaitingHandover } from "../../band/handover-rows.js";
import { CODEX_WORDS } from "../../agent-words.js";
import { takeableHandovers } from "../footer/offered-handover.js";
import type { CodexParts } from "../parts.js";
import { commandIn, numberIn } from "../prompt/for-isoplan.js";
import type { PersonsPrompt, PromptStep, Used } from "../prompt/step.js";
import { isFresh, type Thread } from "../thread/thread.js";
import { notAsked } from "./already-asked.js";
import { hasNoFooter } from "./instead-of-footer.js";
import { allNoticesCame } from "./notices-came.js";
import { offerWaiting } from "./offer-waiting.js";

/** The command is early in it, so its code isn't broken over two rows, which nobody could copy. */
const waitsText = (w: WaitingHandover): string => [`Handover from ${w.from} waiting: type ${CODEX_WORDS.takeCommand(w.code)} to take it here`, w.title, w.repo].filter(Boolean).join(" · ");

export const firstPromptStep =
  (parts: CodexParts): PromptStep =>
  async (prompt) => {
    const { thread, text } = prompt;
    // What was typed for Isoplan is its own answer. A footer that was read is Isoplan's.
    if (commandIn(text) || numberIn(text) !== null || !(await hasNoFooter(parts, prompt))) return null;
    const used = isFresh(thread) ? await offerWhatWaits(parts, prompt) : null;
    if (used && used.to !== "on") return used;
    const said = [...(used ? [used.say] : []), ...rejections(thread)];
    return said.length ? { to: "on", say: said.join("\n") } : null;
  };

async function offerWhatWaits(parts: CodexParts, prompt: PersonsPrompt): Promise<Used | null> {
  const { thread, signal } = prompt;
  const { codexFirstPromptWaitSeconds } = await parts.config();
  await allNoticesCame(thread, codexFirstPromptWaitSeconds * 1000, signal);
  const { used, kept } = await offerWaiting(parts, prompt);
  if (used) return used;
  const [unseen] = notAsked(thread, takeableHandovers(thread));
  const said = [...(unseen ? [waitsText(unseen)] : []), ...kept];
  return said.length ? { to: "on", say: said.join("\n") } : null;
}

function rejections({ shown }: Thread): string[] {
  const said = shown.rejected.map(rejectionWords);
  shown.rejected = [];
  return said;
}
