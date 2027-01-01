// Isoplan's entries in the text of Codex's hooks.json: put in, brought up to date, and taken out, with
// everything else in the file as it was.
//
// Codex keeps the person's approval of a hook by its place: which event, which group of that event, and
// which entry of the group. So Isoplan's group goes last in each event's list, one that has to change
// changes where it is, and one taken out with another tool's after it leaves an empty group in its
// place, or Codex would ask about the other tool's again. A group of Isoplan's is known by the MCP
// server its entry calls, since Codex refuses a file with a mark of our own in it.

import { addItem, addMember, memberOf, readJson, replaceNode, takeOutItem, takeOutMember, valueOf, type JsonArray, type JsonNode, type JsonObject } from "../../install/json-edit.js";
import { HOOK_ENTRIES, SERVER } from "../hook-tool/hook-entries.js";

/** The group of an event that has only Isoplan's entry in it. */
const ourGroup = (entry: object) => ({ hooks: [entry] });
const EMPTY = { hooks: [] };

// A file Codex can't read, or that isn't laid out as Codex reads it, is the person's to put right.
const refuse = (why: string): never => {
  throw new Error(why);
};

function eventsOf(text: string): { root: JsonObject; hooks: JsonObject | undefined; events: Map<string, JsonArray> } {
  const root = readJson(text);
  if (root.kind !== "object") return refuse("it isn't a JSON object");
  const once = (object: JsonObject) => new Set(object.members.map((m) => m.name)).size === object.members.length || refuse("a name is in it twice");
  once(root);
  const hooks = memberOf(root, "hooks");
  if (!hooks) return { root, hooks, events: new Map() };
  if (hooks.kind !== "object") return refuse('its "hooks" isn\'t an object');
  once(hooks);
  const events = new Map<string, JsonArray>();
  for (const { name, value } of hooks.members) events.set(name, value.kind === "array" ? value : refuse(`its "${name}" isn't a list`));
  return { root, hooks, events };
}

const entriesOf = (group: JsonNode): JsonNode[] => {
  const entries = memberOf(group, "hooks");
  return entries?.kind === "array" ? entries.items : [];
};
const isOurs = (text: string, entry: JsonNode): boolean => {
  const { type, server } = (valueOf(text, entry) ?? {}) as { type?: unknown; server?: unknown };
  return type === "mcp_tool" && server === SERVER;
};
const ourEntries = (text: string, group: JsonNode) => entriesOf(group).flatMap((entry, i) => (isOurs(text, entry) ? [i] : []));
const isSame = (text: string, node: JsonNode, value: unknown) => JSON.stringify(sorted(valueOf(text, node))) === JSON.stringify(sorted(value));
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : value;

// Takes Isoplan's out of group `at` of an event. Where someone put it by hand in a group of another
// tool's, the entries after it do move up: their approval is asked again, never given.
function takeOutOf(text: string, event: string, at: number): string {
  const list = eventsOf(text).events.get(event)!;
  const group = list.items[at]!;
  const ours = ourEntries(text, group);
  if (ours.length < entriesOf(group).length) return takeOutItem(text, memberOf(group, "hooks") as JsonArray, ours.at(-1)!);
  return at === list.items.length - 1 ? takeOutItem(text, list, at) : replaceNode(text, group, EMPTY);
}

// Takes out each entry of Isoplan's in `event`, the last first, but for group `keep`.
function clear(text: string, event: string, keep = -1): string {
  for (;;) {
    const groups = eventsOf(text).events.get(event)?.items ?? [];
    const at = groups.findLastIndex((group, i) => i !== keep && ourEntries(text, group).length > 0);
    if (at < 0) return text;
    text = takeOutOf(text, event, at);
  }
}

/** The file with Isoplan's entries in it, as they are to be: the same text when they are. Null stands for no file. Throws, saying why, for a file that can't be added to. */
export function withOurHooks(file: string | null): string {
  let text = file?.trim() ? file : '{\n  "hooks": {}\n}\n';
  const { root, hooks, events } = eventsOf(text);
  if (!hooks) text = addMember(text, root, "hooks", {});
  // Entries for an event that Isoplan no longer listens to.
  for (const event of events.keys()) if (!Object.hasOwn(HOOK_ENTRIES, event)) text = clear(text, event);

  for (const [event, entry] of Object.entries(HOOK_ENTRIES)) {
    const wanted = ourGroup(entry);
    const groups = () => eventsOf(text).events.get(event)?.items ?? [];
    const isAlone = (group: JsonNode) => entriesOf(group).length === 1 && ourEntries(text, group).length === 1;
    // An empty group, left by an earlier uninstall, takes it again, with the approval Codex still has for it there.
    const same = groups().findIndex((group) => isSame(text, group, wanted));
    const at = same >= 0 ? same : groups().findIndex(isAlone);
    const place = at >= 0 ? at : groups().findLastIndex((group) => isSame(text, group, EMPTY));
    if (place >= 0 && same < 0) text = replaceNode(text, groups()[place]!, wanted);
    text = clear(text, event, place);
    if (place >= 0) continue;
    const { hooks, events } = eventsOf(text);
    const list = events.get(event);
    text = list ? addItem(text, list, wanted) : addMember(text, hooks!, event, [wanted]);
  }
  return text;
}

/** The file with none of Isoplan's entries in it: the same text when it has none. Throws, saying why, for a file that can't be read. */
export function withoutOurHooks(text: string): string {
  for (const event of eventsOf(text).events.keys()) {
    const had = text;
    text = clear(text, event);
    if (text !== had && !eventsOf(text).events.get(event)!.items.length) text = takeOutMember(text, eventsOf(text).hooks!, event);
  }
  return text;
}

/** Where each of Isoplan's entries is, as Codex names the places: `stop:1:0`. None for a file that can't be read. */
export function ourPlaces(text: string): string[] {
  try {
    return [...eventsOf(text).events].flatMap(([event, list]) =>
      list.items.flatMap((group, i) => ourEntries(text, group).map((j) => `${event.replace(/(?<!^)[A-Z]/g, "_$&").toLowerCase()}:${i}:${j}`)),
    );
  } catch {
    return [];
  }
}

/** Whether nothing is left in a file that Isoplan made. */
export const isBare = (text: string): boolean => isSame(text, readJson(text), { hooks: {} });
