// Draws a session's footer from what is known of it (thread/shown.ts and Codex's own snapshot): Isoplan's
// part, the most needed first (flow.ts), then the items of Codex's own footer, in whose place this one is.
// It only puts the pieces in their order; each has a file.

import type { HooksState, ShownList } from "../thread/shown.js";
import { isLead, type Thread } from "../thread/thread.js";
import { codexItems, type FolderInGit } from "./codex-items.js";
import { conflictPieces } from "./conflict-line.js";
import { flow, theirs, type Piece, type Size } from "./flow.js";
import { elsewherePieces, heldUpPieces, rejectedPieces, takePieces } from "./handover-line.js";
import { listPieces } from "./list-page.js";
import { introducePiece, inTheWay, officePieces, pairingPieces, updatedPiece } from "./office-line.js";
import type { UiTree } from "./ui-tree.js";

export interface DrawOptions {
  /** The room Isoplan leaves itself. */
  size: Size;
  /** What git says of a folder, as far as it is known now. */
  folderInGit: FolderInGit;
}

/** Isoplan's part; empty outside every office, where it shows nothing of itself. */
function isoplanPieces(thread: Thread, size: Size): Piece[] {
  const { shown } = thread;
  if (shown.doing !== null) return [{ text: theirs(shown.doing, Infinity), isMust: true }];
  // Open, it takes what is typed, so it is shown whatever else there is.
  if (canPick(shown.list, thread)) return listPieces(shown.list, size);
  const said: Piece[] = shown.said === null ? [] : [{ text: theirs(shown.said, Infinity), isMust: true }];
  const blocked = inTheWay(thread);
  if (blocked) return [...said, blocked];
  // What the person has to act on goes before a notice of what is done.
  const pieces = [
    ...said,
    ...pairingPieces(shown),
    ...takePieces(thread),
    ...heldUpPieces(thread),
    ...elsewherePieces(thread),
    ...rejectedPieces(shown),
    ...(shown.conflict ? conflictPieces(shown.conflict) : []),
  ];
  const offices = officePieces(thread, { alone: !pieces.length });
  if (!pieces.length && !offices.length) return [];
  const isUp = shown.app === "up";
  // What to try is said on this computer once, so whole; but never beside anything the person has to see to.
  return [...pieces, ...offices, ...(isUp && shown.hasNewerPlugin ? [updatedPiece()] : []), ...(isUp && shown.isFirst && !pieces.length ? [introducePiece()] : [])];
}

// It opened with what the person typed, so the hook that brings that runs, though another may not.
const RUNS = new Set<HooksState>(["approved", "partly-approved", "turned-off"]);
const canPick = (list: ShownList | null, { shown }: Thread): list is ShownList => list !== null && RUNS.has(shown.hooks);

export const drawFooter =
  ({ size, folderInGit }: DrawOptions) =>
  (thread: Thread): UiTree => {
    // A subagent's own thread, on the screen for a look at it, is reported with its lead's session.
    const { element, shown } = flow(isLead(thread) ? isoplanPieces(thread, size) : [], size);
    for (const piece of shown) if ("rejection" in piece) (piece as ReturnType<typeof rejectedPieces>[number]).rejection.isSeen = true;
    return { type: "row", props: { gap: 2, rowGap: 0, wrap: "wrap" }, children: [...(element ? [element] : []), ...codexItems(thread, folderInGit)] };
  };
