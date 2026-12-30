// What is being done now, in the footer. Joining a multiplayer session (join/) may take as long as its
// office does, so it gives way to a menu that is opened meanwhile, and to what that does.

import { STOP_JOINING_TEXT } from "../multiplayer/words.js";
import type { Shown } from "../thread/shown.js";
import { theirs, type Piece } from "./flow.js";

export const joiningText = (from: string) => `Joining ${from}…`;

/** Null while nothing is, or an open menu has the footer. */
export const doingNow = ({ doing, joining, list }: Pick<Shown, "doing" | "joining" | "list">): string | null => doing ?? (joining && !list ? joiningText(joining.from) : null);

export function doingPieces(shown: Shown): Piece[] | null {
  const now = doingNow(shown);
  if (now === null) return null;
  return [{ text: theirs(now, Infinity), isMust: true }, ...(shown.doing === null && shown.joining?.isSlow ? [{ text: STOP_JOINING_TEXT }] : [])];
}
