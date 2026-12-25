// Putting an item in a JSON file that a person and other programs write too, changing one and taking one
// out: only its own text comes and goes, so order, spacing, line ends and the way a number or a letter
// is written stay as they are (JSON.stringify would write the whole file anew).
//
// It takes a file only as JSON.parse does, and as Codex does: no comments, no byte order mark.

export type JsonNode = JsonObject | JsonArray | JsonScalar;

interface At {
  start: number;
  end: number;
}
export interface JsonObject extends At {
  kind: "object";
  /** `start` is its name's, and `end` its value's. */
  members: (At & { name: string; value: JsonNode })[];
}
export interface JsonArray extends At {
  kind: "array";
  items: JsonNode[];
}
export interface JsonScalar extends At {
  kind: "scalar";
}

/** The file's value, with each part's place in it. Throws when it isn't JSON. */
export function readJson(text: string): JsonNode {
  JSON.parse(text);
  // From here on it is known to be JSON, so nothing is checked again.
  let at = 0;
  const skip = () => {
    while (/[\s,:]/.test(text[at] ?? "")) at++;
  };
  const string = () => {
    const match = /"(?:[^"\\]|\\.)*"/y;
    match.lastIndex = at;
    match.exec(text);
    at = match.lastIndex;
  };
  const value = (): JsonNode => {
    skip();
    const start = at;
    if (text[at] === "{") {
      const members: JsonObject["members"] = [];
      for (at++; (skip(), text[at] !== "}"); ) {
        const from = at;
        string();
        const name = JSON.parse(text.slice(from, at)) as string;
        const of = value();
        members.push({ name, start: from, end: of.end, value: of });
      }
      return { kind: "object", start, end: ++at, members };
    }
    if (text[at] === "[") {
      const items: JsonNode[] = [];
      for (at++; (skip(), text[at] !== "]"); ) items.push(value());
      return { kind: "array", start, end: ++at, items };
    }
    if (text[at] === '"') string();
    else while (/[^\s,\]}]/.test(text[at] ?? " ")) at++;
    return { kind: "scalar", start, end: at };
  };
  return value();
}

export const valueOf = (text: string, node: JsonNode): unknown => JSON.parse(text.slice(node.start, node.end)) as unknown;

/** The value of an object's member; undefined when it has none, or `node` isn't one. */
export const memberOf = (node: JsonNode | undefined, name: string): JsonNode | undefined => (node?.kind === "object" ? node.members.find((m) => m.name === name)?.value : undefined);

const lineEndOf = (text: string) => (text.includes("\r\n") ? "\r\n" : "\n");
// How far in the line of `at` is.
const indentAt = (text: string, at: number) => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1))![0];
// How much further in this file goes with each level: null for one written on a single line.
function stepOf(text: string): string | null {
  const first = /[{[]\r?\n([ \t]*)/.exec(text);
  return first ? first[1]!.slice(indentAt(text, first.index).length) || "  " : text.trim() ? null : "  ";
}

// Between two things on one line: nothing in a file written with no spaces at all.
const gapOf = (text: string) => (/[,:]\s/.test(text) ? " " : "");

/** `value` as this file writes one, on lines as far in as `indent` after its first. */
const written = (text: string, value: unknown, indent: string): string => {
  const step = stepOf(text);
  return step === null ? JSON.stringify(value) : JSON.stringify(value, null, step).replaceAll("\n", lineEndOf(text) + indent);
};

// Puts `more` last in `box`, whose last part is `last`.
function putLast(text: string, box: At, last: At | undefined, more: (indent: string) => string): string {
  const nl = lineEndOf(text);
  if (last) {
    const indent = indentAt(text, last.start);
    // On a line of its own where the last one is.
    const gap = /\n[ \t]*$/.test(text.slice(box.start, last.start)) ? nl + indent : gapOf(text);
    return `${text.slice(0, last.end)},${gap}${more(indent)}${text.slice(last.end)}`;
  }
  const step = stepOf(text);
  const outer = indentAt(text, box.start);
  const inside = step === null ? more("") : nl + outer + step + more(outer + step) + nl + outer;
  return text.slice(0, box.start + 1) + inside + text.slice(box.end - 1);
}

export const addItem = (text: string, array: JsonArray, value: unknown): string => putLast(text, array, array.items.at(-1), (indent) => written(text, value, indent));

export const addMember = (text: string, object: JsonObject, name: string, value: unknown): string =>
  putLast(text, object, object.members.at(-1), (indent) => `${JSON.stringify(name)}:${stepOf(text) === null ? gapOf(text) : " "}${written(text, value, indent)}`);

export const replaceNode = (text: string, node: JsonNode, value: unknown): string => text.slice(0, node.start) + written(text, value, indentAt(text, node.start)) + text.slice(node.end);

// Takes `parts[i]` out of `box`, with the comma it had.
function takeOut(text: string, box: At, parts: readonly At[], i: number): string {
  const [from, to] = parts.length === 1 ? [box.start + 1, box.end - 1] : i === parts.length - 1 ? [parts[i - 1]!.end, parts[i]!.end] : [parts[i]!.start, parts[i + 1]!.start];
  return text.slice(0, from) + text.slice(to);
}

export const takeOutItem = (text: string, array: JsonArray, i: number): string => takeOut(text, array, array.items, i);
export const takeOutMember = (text: string, object: JsonObject, name: string): string =>
  takeOut(
    text,
    object,
    object.members,
    object.members.findIndex((m) => m.name === name),
  );
