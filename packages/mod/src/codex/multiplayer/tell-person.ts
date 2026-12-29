// Tells a session's person something that came with nothing they typed: in the footer at once, and in the
// conversation with the next hook that shows a line (hook-tool/agent-event-tool.ts), where it stays, and
// where someone with a footer of their own reads it. Once it is there, the footer lets go of it.

import type { Thread } from "../thread/thread.js";

type Told = Pick<Thread, "shown" | "toSay">;

/** The lines about each multiplayer session, by its id. */
const about = new WeakMap<Told["toSay"], Map<string, Set<string>>>();

/** `multiplayer`: the one it is about, where that may end before they have read it. */
export function tellPerson({ shown, toSay }: Told, text: string, multiplayer?: string): void {
  shown.said = text;
  if (!toSay.includes(text)) toSay.push(text);
  if (multiplayer === undefined) return;
  if (!about.has(toSay)) about.set(toSay, new Map());
  const lines = about.get(toSay)!;
  lines.set(multiplayer, new Set([...(lines.get(multiplayer) ?? []), text]));
}

/** Whether what the footer tells them now is of this one. */
export const isToldOf = ({ shown, toSay }: Told, multiplayer: string): boolean => shown.said !== null && !!about.get(toSay)?.get(multiplayer)?.has(shown.said);

/** Its person has just ended this one: what else there was to say of it is over with it. */
export function tellNoMoreOf({ shown, toSay }: Told, multiplayer: string): void {
  const lines = about.get(toSay)?.get(multiplayer);
  if (!lines) return;
  if (shown.said !== null && lines.has(shown.said)) shown.said = null;
  toSay.splice(0, toSay.length, ...toSay.filter((text) => !lines.has(text)));
}
