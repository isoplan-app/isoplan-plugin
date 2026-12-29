// Whether the owner said what their agent says they did (isoplan-app#530). An owner who tells their agent
// in Claude Code what they want on a colleague's message has it recorded as their choice, so the words
// given for it must be theirs: in something they typed in this session, or picked or wrote in the
// agent's question dialog. The agent's own words, its questions included, never count.
//
// They count as whole words only: "no" isn't in "now". One or two words are in most messages by chance
// ("ok, run the tests"), so those must be the whole of what they typed, or of an answer in the dialog.

import type { Spoken } from "./conversation.js";

/** How long before `at` the owner may have said it: the office's clock, which may be the one that dates the message, can differ from this one. */
const BEFORE_MS = 60 * 1000;

/** The most words that must be the whole of what was said. */
const SHORT = 2;

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
// What stands around words doesn't change them: "No." is "no".
const bare = (text: string) => plain(text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const isPartOfWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}\p{M}]/u.test(char);

/** `words`, said by the owner since the message of `at`: letter case and how much white space don't count. */
export function ownerSaid(said: readonly Spoken[], words: string, at: string): boolean {
  // Only signs, such as a thumbs-up, are matched as they are.
  const wanted = bare(words) || plain(words);
  if (!wanted) return false;
  const isShort = wanted.split(" ").length <= SHORT;
  const since = Date.parse(at) - BEFORE_MS;
  return said.some((s) => {
    if (s.from !== "owner" || s.isUnproven || Date.parse(s.at) < since) return false;
    // In the dialog, what was picked and what was written beside it are each an answer, a line of their own.
    const whole = s.own === undefined ? [s.text] : [s.own, ...s.own.split("\n")];
    return whole.some((text) => (bare(text) || plain(text)) === wanted) || (!isShort && holds(plain(s.own ?? s.text), wanted));
  });
}

/** `wanted` is in `text` with no letter or digit right before or after it. */
function holds(text: string, wanted: string): boolean {
  for (let i = text.indexOf(wanted); i >= 0; i = text.indexOf(wanted, i + 1)) {
    if (!isPartOfWord([...text.slice(0, i)].at(-1)) && !isPartOfWord([...text.slice(i + wanted.length)][0])) return true;
  }
  return false;
}
