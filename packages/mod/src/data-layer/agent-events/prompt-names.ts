// Whether a session's name is what the person typed, or the start of it. Codex names a session by its
// first prompt until it has written a title: by what is left of the prompt read as Markdown, on one
// line, cut off after 60 characters (`fallback_thread_title` in its source). So the two are compared by
// their letters and digits alone, which leaves out every mark, and what Markdown can leave out of a
// text besides, such as a link's address, a list's numbers or a tag, may be in the name or not.
//
// This doesn't read Markdown quite as Codex does. Where the two could differ it takes the name for the
// prompt: then the session goes by its branch, and nothing typed leaves the computer (ADR 0004).

/** The start of a prompt, to compare names with. Never sent. */
export interface PromptStart {
  /** Its letters and digits, in order; `maybe` are those a name made from it can be without. */
  parts: { text: string; maybe?: true }[];
  /** There is more of it than `parts`. */
  more: boolean;
}

/** How many characters of a prompt are read, as many as Codex reads, and how many letters and digits are compared. */
const READ = 2000;
const COMPARED = 200;

// An editor's context comes before this in a prompt, and Codex shows what comes after.
const REQUEST = "## My request for Codex:";

// At the start of a line, after the marks of the quotes and lists it is in.
const LINE = String.raw`(?<=^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])(?=[ \t])[ \t>]*)*)`;
const END = String.raw`(?![\s\S])`;
const either = (...ways: string[]) => new RegExp(ways.join("|"), "gimu");

// HTML from the start of a line goes whole: up to its own end, or the first empty line.
const HTML = either(
  String.raw`${LINE}<!--[\s\S]*?(?:-->[^\n]*|${END})`,
  String.raw`${LINE}<(?:script|pre|style|textarea)\b[\s\S]*?(?:<\/(?:script|pre|style|textarea)>[^\n]*|${END})`,
  String.raw`${LINE}<[/?!a-z][\s\S]*?(?=\n[ \t>]*\n|${END})`,
);

const BRACKETS = String.raw`\((?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*\)`;
const TITLE = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))`;
const ADDRESS = String.raw`\(\s*(?:<[^<>\n]*>|(?:\\.|[^\s()\\]|${BRACKETS})*)(?:\s+${TITLE})?\s*\)`;
const LEFT_OUT = either(
  // A tag, or a comment.
  String.raw`<!--[\s\S]*?-->`,
  String.raw`<\?[\s\S]*?\?>`,
  String.raw`<![a-z][^>]*>`,
  String.raw`<!\[CDATA\[[\s\S]*?\]\]>`,
  String.raw`<\/?[a-z](?:"[^"]*"|'[^']*'|[^<>"'])*>`,
  // The language of a code block.
  String.raw`(?:\x60{3,}[^\x60\n]*|~{3,}[^\n]*)$`,
  // A list's number.
  String.raw`${LINE}\d{1,9}[.)](?=\s|$)`,
  // A link's address with its title; or the name of one, and where that is said: [text][name], [name]: address "title".
  String.raw`(?<=\])${ADDRESS}`,
  String.raw`(?<=\])\[(?:\\.|[^\[\]\\])*\]`,
  String.raw`${LINE}\[(?:\\.|[^\[\]\\])+\]:\s*(?:<[^<>\n]*>|${ADDRESS}|\S)*`,
  String.raw`(?<=\]:\s*\S+\s+)${TITLE}[ \t]*$`,
  // A mark written as HTML has it.
  String.raw`&(?:amp|lt|gt|quot|apos|nbsp|#39);`,
);
// Anything else HTML has a name for may be a letter, and which isn't known here: nothing after it is compared.
const LETTER = /&(?!(?:amp|lt|gt|quot|apos|nbsp|#39);)#?[a-z\d]{2,31};/i;

const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The starts of `prompt` that Codex may name a session by: of all of it, and of what was asked after an editor's context. None when it holds no letter or digit. */
export function promptStarts(prompt: string): PromptStart[] {
  const asked = prompt.lastIndexOf(REQUEST);
  const texts = asked < 0 ? [prompt] : [prompt, prompt.slice(asked + REQUEST.length)];
  return texts.map(startOf).filter(({ parts, more }) => parts.length > 0 || more);
}

function startOf(prompt: string): PromptStart {
  const text = prompt.trim();
  const parts: PromptStart["parts"] = [];
  let stopped = false;
  const add = (piece: string, maybe: boolean) => {
    // Line by line, as what HTML leaves out can end with the list it is in.
    for (const line of piece.split("\n")) {
      if (stopped) return;
      const letter = line.search(LETTER);
      stopped = letter >= 0;
      const said = letters(stopped ? line.slice(0, letter) : line).slice(0, COMPARED);
      if (said) parts.push(maybe ? { text: said, maybe } : { text: said });
    }
  };
  const read = (text: string, maybe: boolean) => {
    let from = 0;
    for (const { 0: found, index } of text.matchAll(LEFT_OUT)) {
      add(text.slice(from, index), maybe);
      add(found[0]!, true);
      // It may hold more of the same, and Codex may read the first of it as no mark at all.
      read(found.slice(1), true);
      from = index + found.length;
    }
    add(text.slice(from), maybe);
  };
  const whole = text.slice(0, READ);
  let from = 0;
  for (const { 0: html, index } of whole.matchAll(HTML)) {
    read(whole.slice(from, index), false);
    read(html, true);
    from = index + html.length;
  }
  read(whole.slice(from), false);
  let compared = 0;
  const enough = parts.findIndex((p) => (compared += p.maybe ? 0 : p.text.length) >= COMPARED) + 1;
  return enough ? { parts: parts.slice(0, enough), more: true } : { parts, more: stopped || text.length > READ };
}

/** Whether `name` is the prompt `start` is of, or begins it. One without a letter or digit says nothing, so it is taken for it. */
export function isNameFrom(name: string, { parts, more }: PromptStart): boolean {
  const said = letters(name).slice(0, COMPARED);
  // How much of the name each way of reading the prompt so far has come to.
  let read = new Set([0]);
  for (const { text, maybe } of parts) {
    const on = new Set(maybe ? read : []);
    for (const from of read) {
      const rest = said.slice(from);
      if (text.startsWith(rest)) return true;
      if (rest.startsWith(text)) on.add(from + text.length);
    }
    read = on;
  }
  return more && read.size > 0;
}
