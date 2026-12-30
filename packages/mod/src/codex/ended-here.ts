// The multiplayer sessions this session's person ended here themselves (menus/colleague-menu.ts), from the
// moment they asked: they hear of the end from what they did, so the office's own word of it is no news to
// them (runner-link/multiplayer-lines.ts), and the footer never says that one goes on that they ended.

import { randomUUID } from "node:crypto";
import type { Shown } from "./thread/shown.js";

/** `held`: it goes to the office once that can be reached. */
export type EndedHere = "asked" | "held" | "ended";

const endings = new WeakMap<Shown, Map<string, EndedHere>>();

export const endedHere = (shown: Shown, id: string): EndedHere | null => endings.get(shown)?.get(id) ?? null;

/** The key an end goes out with: the same each time it is asked for, so that it is one end however often it is sent. */
const keys = new WeakMap<Shown, Map<string, string>>();
export function endKey(shown: Shown, id: string): string {
  const all = keys.get(shown) ?? new Map<string, string>();
  keys.set(shown, all);
  if (!all.has(id)) all.set(id, randomUUID());
  return all.get(id)!;
}

/** Null: it goes on, as the office didn't take the end. */
export function setEndedHere(shown: Shown, id: string, stands: EndedHere | null): void {
  const all = endings.get(shown) ?? new Map<string, EndedHere>();
  endings.set(shown, all);
  if (stands) all.set(id, stands);
  else all.delete(id);
}
