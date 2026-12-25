// One true or false setting out of a TOML file, for Codex's config.toml. It reads as much of the
// language as finding a setting takes (tables, dotted and quoted keys, inline tables, and strings and
// lists to pass over), so no parser has to go into the wake hook's bundle, which starts at each prompt.

/** The setting at `wanted`, each part of its key by itself; null when the text doesn't say, or can't be read as TOML. */
export function tomlFlag(text: string, wanted: readonly string[]): boolean | null {
  let at = 0;
  let found: boolean | null = null;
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
  const key = (): string[] => {
    const parts: string[] = [];
    do {
      const part = need(/[ \t]*(?:[\w-]+|"(?:[^"\\\n]|\\.)*"|'[^'\n]*')[ \t]*/y).trim();
      parts.push(part.startsWith('"') ? (JSON.parse(part) as string) : part.startsWith("'") ? part.slice(1, -1) : part);
    } while (eat(/\./y));
    return parts;
  };
  // Passes over a value; `path` is where it is, null inside a list.
  const value = (path: string[] | null): void => {
    eat(/[ \t]*/y);
    if (eat(/"""(?:[^\\]|\\[^])*?"""|'''[^]*?'''|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/y)) return;
    if (eat(/\{/y)) {
      while ((eat(BLANK), !eat(/\}/y))) {
        const name = key();
        need(/=/y);
        value(path && [...path, ...name]);
        eat(BLANK);
        eat(/,/y);
      }
    } else if (eat(/\[/y)) {
      while ((eat(BLANK), !eat(/\]/y))) {
        value(null);
        eat(BLANK);
        eat(/,/y);
      }
    } else {
      const word = need(/[^\s,\]}#"'{[]+/y);
      if (path?.length === wanted.length && path.every((part, i) => part === wanted[i])) found = word === "true" ? true : word === "false" ? false : null;
    }
  };
  try {
    let table: string[] | null = [];
    eat(/\uFEFF/y);
    while ((eat(BLANK), at < text.length)) {
      if (eat(/\[\[/y)) {
        // One of a list of tables, which holds no setting of its own name.
        key();
        need(/\]\]/y);
        table = null;
      } else if (eat(/\[/y)) {
        table = key();
        need(/\]/y);
      } else {
        const name = key();
        need(/=/y);
        value(table && [...table, ...name]);
      }
      eat(/[^\n]*/y);
    }
  } catch {
    return null;
  }
  return found;
}

// White space, line ends and comments.
const BLANK = /(?:\s|#[^\n]*)*/y;
