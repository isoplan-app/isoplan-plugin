// What a person types after /isoplan:multiplayer (isoplan-app#530), as people type it: a name with what a
// sentence puts around it, then what they want a view on, which the colleague reads in quotation marks as
// theirs. So only what joins the two goes: a full stop that begins a file's name stays, a hyphen that begins an
// option's, and quotation marks around a word of it.

const CLOSING: Record<string, string> = { '"': '"', "'": "'", "“": "”", "‘": "’" };
const OPENING_MARKS = /^["'“”‘’@]+/;

// Where the quotation mark `text` opens with is closed, a mark inside a word being an apostrophe; -1 when it isn't, or there is none.
function closedAt(text: string): number {
  const closing = CLOSING[text.charAt(0)];
  if (!closing) return -1;
  for (let at = text.indexOf(closing, 1); at > 0; at = text.indexOf(closing, at + 1)) if (!/^[\p{L}\p{N}]/u.test(text.slice(at + 1))) return at;
  return -1;
}
// Without quotation marks around the whole of it, or one that is never closed.
function unquoted(text: string): string {
  const closed = closedAt(text);
  if (closed > 0 && closed === text.length - 1) return text.slice(1, -1).trim();
  return closed < 0 ? text.replace(/^["'“”‘’]+/, "") : text;
}

const oneSpaced = (s: string) => s.trim().replace(/\s+/g, " ");
/** A person's name or email without what a sentence puts around it: `@Sam`, `Sam's`, `Sam?`. */
const nameIn = (person: string) => oneSpaced(person).replace(OPENING_MARKS, "").replace(/["'“”‘’,.:;!?…]+$/, "").replace(/['’]s$/i, "");

// What may stand right after a name: a full stop inside an address or a name goes on with it, and so does a hyphen.
const NAME_ENDS = /^["'“”‘’]*(?:[\s,:;–—…([{]|[.!?]+["'“”‘’]*(?:\s|$)|$)/;
// The marks at the name itself, then what stands between it and what they want a view on.
const AT_THE_NAME = /^["'“”‘’]*(?:[.!?]+["'“”‘’]*(?=\s|$))?/;
const BETWEEN = /^(?:[\s,:;–—…]+|(?:-+|[.!?]+)(?=\s|$))+/;

/**
 * Who the person named as they began, and what they typed after it, as what they want a view on; undefined when
 * `person` isn't how they began. People type a sentence: `Sam's view on refunds`, `ask Sam`, `Sam? is it right`.
 */
export function namedFirst(typed: string, person: string): { person: string; view?: string } | undefined {
  const name = nameIn(person);
  if (!name) return undefined;
  const all = unquoted(oneSpaced(typed)).replace(OPENING_MARKS, "");
  // As it stands first: it may be their name.
  for (const from of [all, all.replace(/^(?:with|to|ask|invite)\s+/i, "").replace(OPENING_MARKS, "")]) {
    if (!from.toLowerCase().startsWith(name.toLowerCase())) continue;
    const rest = from.slice(name.length).replace(/^['’]s(?!\w)/i, "");
    if (!NAME_ENDS.test(rest)) continue;
    const view = unquoted(rest.replace(AT_THE_NAME, "").replace(BETWEEN, "").trim());
    return { person: name, ...(view && { view }) };
  }
  return undefined;
}
