// A TOML file as text with every setting's place in it, for Codex's config.toml: what reads a setting
// there (toml-flag.ts) and what puts one in or takes it out (toml-edit.ts) go by these places, so nothing
// else in the person's file moves. It reads as much of the language as that takes, TOML 1.1's inline
// tables over several lines included, and no parser has to go into the wake hook's bundle, which starts
// at each prompt. Dates, numbers and the like are only passed over: their text is their value.

/** One value: `text` for a string, `isTrue` for true or false, `keys` for an inline table. */
export interface TomlValue {
  start: number;
  end: number;
  text?: string;
  isTrue?: boolean;
  keys?: TomlKey[];
}

export interface TomlKey {
  /** Each part of its dotted name by itself. */
  name: string[];
  start: number;
  value: TomlValue;
}

export interface TomlTable {
  /** Its name in brackets; none for what is above the first one. */
  name: string[];
  /** One of a list of tables (`[[name]]`). */
  isListed: boolean;
  /** From its bracket to the end of its last key, or of its own line. */
  start: number;
  end: number;
  keys: TomlKey[];
}

// White space, line ends and comments.
const BLANK = /(?:\s|#[^\n]*)*/y;
const NAME = /[ \t]*(?:[\w-]+|"(?:[^"\\\n]|\\.)*"|'[^'\n]*')[ \t]*/y;
const LONG_STRING = /"""(?:[^\\]|\\[^])*?"{3,5}(?!")|'''[^]*?'{3,5}(?!')/y;
const STRING = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/y;
const DATE_AND_TIME = /\d{4}-\d\d-\d\d \d\d:[\d:.Z+-]+/y;
const WORD = /[^\s,\]}#"'{[=]+/y;
const REST_OF_LINE = /[ \t]*(?:#[^\n]*)?(?=\r?\n|$)/y;

const ESCAPES: Record<string, string> = { b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" };
const unescape = (text: string) =>
  text.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|(.))/g, (as, u?: string, U?: string, x?: string, c?: string) => (c === undefined ? String.fromCodePoint(parseInt((u ?? U ?? x)!, 16)) : (ESCAPES[c] ?? as)));
const unquote = (text: string) => (text.startsWith('"') ? unescape(text.slice(1, -1)) : text.startsWith("'") ? text.slice(1, -1) : text);

/** The file's tables in their order, first what is above all of them. Throws where the text can't be read as TOML. */
export function readToml(text: string): TomlTable[] {
  let at = 0;
  // Takes what `pattern` (sticky) matches next; null when it doesn't.
  const eat = (pattern: RegExp): string | null => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match && match[0];
  };
  const need = (pattern: RegExp): string => {
    const taken = eat(pattern);
    if (taken === null) throw new Error(`not TOML at ${at}`);
    return taken;
  };
  const name = (): string[] => {
    const parts: string[] = [];
    do parts.push(unquote(need(NAME).trim()));
    while (eat(/\./y));
    return parts;
  };
  const key = (): TomlKey => {
    const start = at;
    const parts = name();
    need(/=[ \t]*/y);
    return { name: parts, start, value: value() };
  };
  const value = (): TomlValue => {
    const start = at;
    if (eat(LONG_STRING) !== null) return { start, end: at };
    const string = eat(STRING);
    if (string !== null) return { start, end: at, text: unquote(string) };
    if (eat(/\{/y)) {
      const keys: TomlKey[] = [];
      while ((eat(BLANK), !eat(/\}/y))) {
        keys.push(key());
        eat(BLANK);
        if (!eat(/,/y)) need(/(?=\})/y);
      }
      return { start, end: at, keys };
    }
    if (eat(/\[/y)) {
      while ((eat(BLANK), !eat(/\]/y))) {
        value();
        eat(BLANK);
        if (!eat(/,/y)) need(/(?=\])/y);
      }
      return { start, end: at };
    }
    const word = eat(DATE_AND_TIME) ?? need(WORD);
    return { start, end: at, ...(/^(?:true|false)$/.test(word) && { isTrue: word === "true" }) };
  };

  eat(/\uFEFF/y);
  let table: TomlTable = { name: [], isListed: false, start: at, end: at, keys: [] };
  const tables = [table];
  while ((eat(BLANK), at < text.length)) {
    const start = at;
    if (eat(/\[/y)) {
      const isListed = eat(/\[/y) !== null;
      const parts = name();
      need(isListed ? /\]\]/y : /\]/y);
      tables.push((table = { name: parts, isListed, start, end: at, keys: [] }));
    } else {
      table.keys.push(key());
      table.end = at;
    }
    need(REST_OF_LINE);
  }
  return tables;
}

/** A setting by its whole name, wherever it is written: under its table, with dots, or in an inline table. */
export interface TomlSetting {
  name: string[];
  key: TomlKey;
  /** The table it is under, and the inline tables it is in, the outermost first. */
  table: TomlTable;
  within: TomlKey[];
}

/** Every setting, an inline table before what is in it. What is in a list of tables has no name of its own, and is left out. */
export function settingsIn(tables: readonly TomlTable[]): TomlSetting[] {
  const settings: TomlSetting[] = [];
  const add = (table: TomlTable, at: string[], keys: TomlKey[], within: TomlKey[]) => {
    for (const key of keys) {
      const name = [...at, ...key.name];
      settings.push({ name, key, table, within });
      if (key.value.keys) add(table, name, key.value.keys, [...within, key]);
    }
  };
  const listed = tables.filter((t) => t.isListed).map((t) => t.name);
  for (const table of tables) if (!listed.some((name) => isUnder(table.name, name))) add(table, table.name, table.keys, []);
  return settings;
}

/** Whether `name` is `of` or something in it. */
export const isUnder = (name: readonly string[], of: readonly string[]): boolean => of.every((part, i) => name[i] === part);
