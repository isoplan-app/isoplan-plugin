// How many columns a text takes on a terminal, for a menu laid out in rows of a given width: a wide
// letter or an emoji takes two, a mark that sits on the letter before it none.

// Most of a menu: every character is one column, so it isn't taken apart.
const PLAIN = /^[\x20-\x7e]*$/;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
/** What a person sees as one character each. */
export const charactersOf = (text: string) => (PLAIN.test(text) ? [...text] : [...graphemes.segment(text)].map((s) => s.segment));

// The East Asian wide and full-width blocks, and the emoji terminals draw in two columns.
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\ufe0f/u;
const NOTHING = /^[\p{M}\p{Cf}]+$/u;

export const textWidth = (text: string) => (PLAIN.test(text) ? text.length : widthOf(charactersOf(text)));

const widthOf = (characters: string[]) => characters.reduce((sum, c) => sum + (NOTHING.test(c) ? 0 : WIDE.test(c) ? 2 : 1), 0);

/** The longest start of `text` that takes at most `width` columns. */
export function startOf(text: string, width: number): string {
  let start = "";
  let used = 0;
  for (const c of charactersOf(text)) {
    used += textWidth(c);
    if (used > width) break;
    start += c;
  }
  return start;
}

/** `text`, or as much of it as `width` columns hold with an ellipsis at its end. */
export const cutTo = (text: string, width: number) => (textWidth(text) <= width ? text : startOf(text, Math.max(0, width - 1)).trimEnd() + "…");
