// Putting one setting in a TOML file that a person and other programs write too, and taking it out:
// only its own text comes and goes, so comments, order, spacing and line ends stay as they are. A table
// may be written in several ways, and a second `[tui]` beside any of them makes Codex refuse to start,
// so the setting goes where the table is written already. Every edit is read back before anyone writes
// it: each other setting must still be there with the same text for its value, or it throws.

import { isUnder, readToml, settingsIn, type TomlSetting, type TomlTable } from "./toml-text.js";

/** The setting at `name` and what is in it, in every way it may be written; none when there is none, or can't be read. */
export function settingsAt(text: string, name: readonly string[]): TomlSetting[] {
  return settingsIn(readToml(text)).filter((setting) => isUnder(setting.name, name));
}

export interface Added {
  text: string;
  /** The table was in no form there yet, so it was made too. */
  isTableNew: boolean;
}

const lineEndOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");
/** Where the line `at` is on ends, before its line end. */
const endOfLine = (text: string, at: number) => {
  const next = text.indexOf("\n", at);
  if (next < 0) return text.length;
  return text[next - 1] === "\r" && next > at ? next - 1 : next;
};
const startOfLine = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const cut = (text: string, start: number, end: number) => text.slice(0, start) + text.slice(end);

/**
 * Puts `key = value` (as TOML text) in `table`, a table of the file's top level, where it has no such
 * setting. Throws when the file can't be read, or `table` isn't one.
 */
export function addSetting(text: string, table: string, key: string, value: string): Added {
  const tables = readToml(text);
  const settings = settingsIn(tables);
  if (tables.some((t) => t.isListed && t.name[0] === table && t.name.length === 1)) throw new Error(`${table} is a list of tables`);
  const nl = lineEndOf(text);
  const added = (at: number, more: string, isTableNew = false): Added => {
    const edited = text.slice(0, at) + more + text.slice(at);
    checkOthers(text, edited, [table, key]);
    return { text: edited, isTableNew };
  };
  // On a line of its own below what is at start..end, as far in as that is.
  const below = (start: number, end: number, line: string) => added(endOfLine(text, end), nl + /^[ \t]*/.exec(text.slice(startOfLine(text, start)))![0] + line);

  const own = tables.find((t) => t.name.length === 1 && t.name[0] === table);
  if (own) return below(own.keys.at(-1)?.start ?? own.start, own.end, `${key} = ${value}`);

  // Written with no heading of its own, it can be given none.
  const above = settings.filter((s) => s.table === tables[0] && !s.within.length && s.name[0] === table);
  const whole = above.find((s) => s.name.length === 1);
  if (whole) {
    const inline = whole.key.value;
    if (!inline.keys) throw new Error(`${table} isn't a table`);
    const after = text[inline.start + 1] === " " ? "" : " ";
    return added(inline.start + 1, ` ${key} = ${value}${inline.keys.length ? `,${after}` : after}`);
  }
  const dotted = above.at(-1)?.key;
  if (dotted) return below(dotted.start, dotted.value.end, `${table}.${key} = ${value}`);

  const before = !text || text === "\uFEFF" ? "" : text.endsWith("\n") ? nl : nl + nl;
  return added(text.length, `${before}[${table}]${nl}${key} = ${value}${nl}`, true);
}

/** Takes out the setting at `name`, however it is written; with `emptyTable`, also the heading of a table of that name that is left with nothing in it. */
export function takeOutSetting(text: string, name: readonly string[], { emptyTable }: { emptyTable?: string } = {}): string {
  let edited = text;
  for (;;) {
    // The last first, one at a time, since each moves what is after it.
    const tables = readToml(edited);
    const setting = settingsIn(tables)
      .filter((s) => isUnder(s.name, name) && !s.within.some((_, i) => isUnder(inlineName(s, i), name)))
      .at(-1);
    const heading = tables.filter((t) => t.name.length && !t.isListed && isUnder(t.name, name) && !t.keys.length).at(-1);
    if (setting) edited = setting.within.length ? cutFromInline(edited, setting) : cutLine(edited, setting.key.start, setting.key.value.end);
    else if (heading) edited = cutLine(edited, heading.start, heading.end);
    else break;
  }
  if (emptyTable) {
    const heading = readToml(edited).find((t) => t.name.length === 1 && t.name[0] === emptyTable && !t.isListed && !t.keys.length);
    if (heading) edited = cutLine(edited, heading.start, heading.end, true);
  }
  checkOthers(text, edited, name);
  return edited;
}

// The whole name of the inline table `i` deep that `setting` is in.
const inlineName = ({ table, within }: TomlSetting, i: number) => [...table.name, ...within.slice(0, i + 1).flatMap((key) => key.name)];

// Takes out the lines of start..end, with the line end before them, as addSetting put them in; `blankToo`, also a blank line above.
function cutLine(text: string, start: number, end: number, blankToo = false): string {
  const from = startOfLine(text, start);
  const to = endOfLine(text, end);
  // The first line has none before it, so the one after it goes. A byte order mark stays.
  if (!from) return cut(text, text.startsWith("\uFEFF") ? 1 : 0, to + /^(?:\r?\n)?/.exec(text.slice(to))![0].length);
  return cut(text, from - (blankToo ? /(?:\r?\n){1,2}$/ : /\r?\n$/).exec(text.slice(0, from))![0].length, to);
}

function cutFromInline(text: string, { key, within }: TomlSetting): string {
  const inline = within.at(-1)!.value;
  const keys = inline.keys!;
  const i = keys.indexOf(key);
  if (keys.length === 1) return cut(text, inline.start + 1, inline.end - 1);
  return i < keys.length - 1 ? cut(text, key.start, keys[i + 1]!.start) : cut(text, keys[i - 1]!.value.end, key.value.end);
}

/** Throws unless every setting that isn't in `name` is the same, with the same text, in both. */
function checkOthers(before: string, after: string, name: readonly string[]): void {
  const others = (text: string) => {
    const tables = readToml(text);
    const isOurs = (at: readonly string[]) => isUnder(at, name) || isUnder(name, at);
    const settings = settingsIn(tables).filter((s) => !isOurs(s.name)).map((s) => `${JSON.stringify(s.name)} = ${text.slice(s.key.value.start, s.key.value.end)}`);
    const listed = tables.filter((t: TomlTable) => t.isListed).map((t) => `${JSON.stringify(t.name)}: ${text.slice(t.start, t.end)}`);
    return [...settings, ...listed].join("\n");
  };
  if (others(before) !== others(after)) throw new Error("the edit would have changed another setting");
}
