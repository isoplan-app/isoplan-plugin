// What Isoplan's footer would say that a person has to do something about, for one who has a footer of
// their own: a line with the answer to their prompt, whatever the prompt was for, once in a session.
//
// - the link to pair this computer with an office;
// - that Codex, or Isoplan on this computer, needs updating;
// - that the office of a handover waiting for them there needs updating;
// - that a newer version of the plugin is here.
// - that someone invites them to a multiplayer session, and that theirs ended (multiplayer-news.ts).
//
// A handover that waits, or was rejected, comes with first-prompt.ts.

import { CODEX_WORDS } from "../../agent-words.js";
import { updatedText } from "../../band/status-text.js";
import { heldUpPieces } from "../footer/handover-line.js";
import { needsUpdating, pairingPieces } from "../footer/office-line.js";
import type { CodexParts } from "../parts.js";
import type { PersonsPrompt, PromptStep, Used } from "../prompt/step.js";
import type { Thread } from "../thread/thread.js";
import { multiplayerNews } from "./multiplayer-news.js";
import { hasIsoplansFooter } from "./own-footer.js";

const said = new WeakMap<Thread, Set<string>>();

function unsaid({ thread, text }: PersonsPrompt): string[] {
  const { shown } = thread;
  const all = [...multiplayerNews({ thread, text }), needsUpdating(shown), ...[...pairingPieces(shown), ...heldUpPieces(thread)].map(({ text }) => text), shown.hasNewerPlugin ? updatedText(CODEX_WORDS) : null];
  const before = said.get(thread) ?? new Set();
  said.set(thread, before);
  return all.filter((text): text is string => text !== null && !before.has(text)).map((text) => (before.add(text), text));
}

/** Whether this person sees nothing that Isoplan's footer would say. */
export const hasNoFooter = async ({ codexHome }: Pick<CodexParts, "codexHome">, { thread, typedBy }: PersonsPrompt): Promise<boolean> => thread.readAt === null && (await typedBy()) === "person" && !(await hasIsoplansFooter(codexHome));

/** `step`, with those lines beside what became of the prompt. */
export const withFootersNews =
  (parts: Pick<CodexParts, "codexHome">, step: PromptStep): PromptStep =>
  async (prompt) => {
    const used: Used | null = await step(prompt);
    // Codex shows nothing a stopped prompt answers.
    const news = !prompt.signal.aborted && (await hasNoFooter(parts, prompt)) ? unsaid(prompt) : [];
    if (!news.length) return used;
    return { ...(used ?? { to: "on" }), say: [used?.say, ...news].filter(Boolean).join("\n") } as Used;
  };
