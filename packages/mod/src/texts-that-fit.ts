// Texts for an agent that go into it with answers of a limited size, such as a hook's: as many as fit go
// together, in order, and the others wait for the next answer. One that no answer has room for goes in
// parts, each saying that there is more or that it goes on from the one before, so nothing is cut out of it.

export interface TextToFit {
  text: string;
  /** What is said of this kind of text, once before those next to each other that have the same: whose words they are, say. */
  heading?: string;
}

/** What the agent is told at the end of a part, and before the next one. */
export const GOES_ON_PROMPT = "prompts/note-goes-on.md";
export const THE_REST_PROMPT = "prompts/note-the-rest.md";
/** The two, as they are read. */
export interface PartWords {
  goesOn: string;
  rest: string;
}

export interface TextsThatFit {
  /** What goes with this answer. */
  context: string;
  /** How many of the texts are in it whole, the first ones. */
  whole: number;
  /** What is still to come of the first text, of which only a part is in it; null when it has none in part. */
  rest: string | null;
}

const BETWEEN = "\n\n";
const bytes = (text: string) => Buffer.byteLength(text);

/** As much of `texts` as goes in `maxBytes` of UTF-8. */
export function textsThatFit(texts: readonly TextToFit[], maxBytes: number, words: PartWords): TextsThatFit {
  let context = "";
  for (const [i, { text, heading }] of texts.entries()) {
    const before = heading === undefined || (i > 0 && heading === texts[i - 1]!.heading) ? "" : heading + BETWEEN;
    const longer = `${context}${i ? BETWEEN : ""}${before}${text}`;
    if (bytes(longer) <= maxBytes) context = longer;
    else if (i) return { context, whole: i, rest: null };
    else {
      const after = BETWEEN + words.goesOn;
      const [part, rest] = cut(text, maxBytes - bytes(before + after));
      return { context: before + part + after, whole: 0, rest: words.rest + BETWEEN + rest };
    }
  }
  return { context, whole: texts.length, rest: null };
}

/** `text` in two, the first at most `maxBytes` long: between two lines or words where there are any in its second half, and never inside a character. */
function cut(text: string, maxBytes: number): [string, string] {
  const all = Buffer.from(text);
  let end = Math.max(0, maxBytes);
  // A byte that goes on with a character starts with the bits 10.
  while (end > 0 && (all[end]! & 0xc0) === 0x80) end--;
  const start = all.subarray(0, end).toString("utf8") || [...text][0]!;
  for (const between of ["\n", " "]) {
    const at = start.lastIndexOf(between);
    if (at > start.length / 2) return [text.slice(0, at), text.slice(at + 1)];
  }
  return [start, text.slice(start.length)];
}
