// Draws a session's footer from what is known of it (thread/shown.ts and Codex's own snapshot): Isoplan's
// part, the most needed first (flow.ts), then the items of Codex's own footer, in whose place this one is.
// It only puts the pieces in their order; each has a file, and an open menu one of its own (list-page.ts).

import type { HooksState, ShownList } from "../thread/shown.js";
import { isLead, type Thread } from "../thread/thread.js";
import { codexItems, type FolderInGit } from "./codex-items.js";
import { conflictPieces } from "./conflict-line.js";
import { doingNow, doingPieces } from "./doing-line.js";
import { BLUE, flow, theirs, type Piece, type Size } from "./flow.js";
import { elsewherePieces, heldUpPieces, rejectedPieces, takePieces } from "./handover-line.js";
import { invitationPieces } from "./invitation-line.js";
import { drawList } from "./list-page.js";
import { multiplayerPieces } from "./multiplayer-line.js";
import { ownerPieces } from "./owner-line.js";
import { inTheWay, officePieces, pairingPieces, versionPieces } from "./office-line.js";
import type { UiTree } from "./ui-tree.js";

export interface DrawOptions {
  /** The narrowest window it should read on (flow.ts). */
  size: Size;
  /** What git says of a folder, as far as it is known now. */
  folderInGit: FolderInGit;
}

/** How the session stands with Isoplan is in its blue, as in Claude Code; what came in from someone is not. */
const inBlue = (pieces: Piece[]) => pieces.map((piece): Piece => ({ ...piece, color: BLUE }));

/** Isoplan's part while no menu is open; empty outside every office, where it shows nothing of itself. */
function isoplanPieces(thread: Thread): Piece[] {
  const { shown } = thread;
  const doing = doingPieces(shown);
  if (doing) return doing;
  // What a conflict asks of the person is said first, whatever else came in the same moment.
  const conflictsLeft = [...shown.conflictsLeft.values()].map(({ text, shorter }): Piece => ({ text: theirs(text, Infinity), shorter: theirs(shorter, Infinity), isMust: true }));
  const said: Piece[] = [...conflictsLeft, ...(shown.said === null ? [] : [{ text: theirs(shown.said, Infinity), isMust: true }])];
  const blocked = inTheWay(thread);
  if (blocked) return [...said, ...inBlue([blocked, ...versionPieces(shown, { alone: true })])];
  // What the person has to act on goes before a notice of what is done.
  const toActOn = [...said, ...multiplayerPieces(thread), ...ownerPieces(thread), ...inBlue(pairingPieces(shown)), ...invitationPieces(thread), ...takePieces(thread), ...heldUpPieces(thread), ...elsewherePieces(thread), ...rejectedPieces(shown)];
  const pieces = [...toActOn, ...(shown.conflict ? conflictPieces(shown.conflict, { alone: !toActOn.length }) : [])];
  const offices = officePieces(thread, { alone: !pieces.length });
  if (!pieces.length && !offices.length) return [];
  return [...pieces, ...inBlue([...offices, ...versionPieces(shown)])];
}

// It opened with what the person typed, so the hook that brings that runs, though another may not.
const RUNS = new Set<HooksState>(["approved", "partly-approved", "turned-off"]);
const canPick = (list: ShownList | null, { shown }: Thread): list is ShownList => list !== null && RUNS.has(shown.hooks);

export const drawFooter =
  ({ size, folderInGit }: DrawOptions) =>
  (thread: Thread): UiTree => {
    const items = codexItems(thread, folderInGit);
    // A subagent's own thread, on the screen for a look at it, is reported with its lead's session.
    const isLeads = isLead(thread);
    // Open, a menu takes what is typed, so it is shown whatever else there is.
    if (isLeads && doingNow(thread.shown) === null && canPick(thread.shown.list, thread)) return drawList(thread.shown.list, items, size);
    const { tree, shown } = flow(isLeads ? isoplanPieces(thread) : [], items, size);
    for (const piece of shown) if ("rejection" in piece) (piece as ReturnType<typeof rejectedPieces>[number]).rejection.isSeen = true;
    return tree;
  };
