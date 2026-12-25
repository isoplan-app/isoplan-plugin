// The handovers in the footer: the one this session can take, with the number to type for each thing to
// do with it, those that wait for a new session elsewhere, and those of the person's own that were rejected.

import { CODEX_WORDS } from "../../agent-words.js";
import { REJECT_LABEL, REMIND_LATER_LABEL, SUMMARY_LABEL, TAKE_LABEL } from "../../band/handover-menu-text.js";
import { bandRows, elsewhereText, rejectionWords, summaryLink, type WaitingHandover } from "../../band/handover-rows.js";
import type { Shown } from "../thread/shown.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, type Thread } from "../thread/thread.js";
import { theirs, together, type Piece } from "./flow.js";
import { HANDOVER_NUMBERS, heldUpHandovers, offeredHandover, takeableHandovers } from "./offered-handover.js";

const NAME_COLUMNS = 24;
const TITLE_COLUMNS = 40;

const key = (number: number, label: string): Piece => ({ text: together(`${number} ${label}`), elements: [{ type: "text", props: { weight: "bold" }, children: [String(number)] }, together(` ${label}`)], isMust: true });
export const fromText = (w: WaitingHandover) => `Handover from ${theirs(w.from, NAME_COLUMNS)}`;
const whatItIs = (w: WaitingHandover): Piece => ({ text: [w.title && theirs(w.title, TITLE_COLUMNS), theirs(w.repo, TITLE_COLUMNS)].filter(Boolean).join(" · "), canBeCut: true });

/** The handovers that wait for their office to be updated: who can do that isn't at this computer, but it is why nothing is offered. */
export const heldUpPieces = (thread: Thread): Piece[] =>
  heldUpHandovers(thread).map((handover) => ({ text: `${fromText(handover)}: ${theirs(thread.shown.offices.get(handover.server)?.label ?? handover.server, NAME_COLUMNS)} needs updating before Codex can take it`, isMust: true }));

/** The handover this session can take. Without the numbers while typing one would do nothing. */
export function takePieces(thread: Thread): Piece[] {
  const offered = offeredHandover(thread);
  const takeable = takeableHandovers(thread);
  const handover = offered?.handover ?? takeable[0];
  if (!handover) return [];
  const keys = offered
    ? [key(HANDOVER_NUMBERS.take, TAKE_LABEL), ...(offered.canRemindLater ? [key(HANDOVER_NUMBERS.remindLater, REMIND_LATER_LABEL)] : []), ...(offered.canReject ? [key(HANDOVER_NUMBERS.reject, REJECT_LABEL)] : [])]
    : [];
  // Its page can take it too, in this session, so its link comes with the numbers. As in Claude Code's band
  // a long title is cut and the link stays, though on a narrow window that takes a third row.
  const link = offered && summaryLink(handover, true);
  return [
    { text: `${fromText(handover)}${takeable.length > 1 ? ` · 1 of ${takeable.length}` : ""}`, isMust: true },
    ...keys,
    whatItIs(handover),
    ...(link && /^https?:/.test(link) ? [{ text: together(SUMMARY_LABEL), elements: [{ type: "link" as const, props: { href: link }, children: [together(SUMMARY_LABEL)] }], isMust: true }] : []),
  ];
}

/**
 * Those this session can't take: for each person and repo, where they can be. The first says what opens
 * the menu they are all in, with their summary and what else can be done about them; and where the
 * session can take none itself, it is what the person has to act on, so never cut.
 */
export function elsewherePieces(thread: Thread): Piece[] {
  const { shown } = thread;
  const waiting = waitingHandovers(shown);
  const isAllThereIs = !takeableHandovers(thread).length && !heldUpHandovers(thread).length;
  // The command comes through one of the hooks.
  const canOpenMenu = shown.hooks === "approved";
  return bandRows({ known: true, held: false, turned: !isFresh(thread), waiting, rejected: [] })
    .filter((row) => row.kind === "elsewhere")
    .flatMap((row, i): Piece[] => {
      const untitled = { ...row, from: theirs(row.from, NAME_COLUMNS), repo: theirs(row.repo, TITLE_COLUMNS), title: undefined };
      const shorter = elsewhereText(untitled);
      // The title goes before the end does, which says what to do.
      const said = { text: elsewhereText({ ...untitled, ...(row.title && { title: theirs(row.title, TITLE_COLUMNS) }) }), shorter };
      if (i > 0 || !isAllThereIs) return [{ ...said, canBeCut: true, keeps: shorter.slice(0, shorter.indexOf(":")) }];
      return [{ ...said, isMust: true }, ...(canOpenMenu ? [{ text: together(`${CODEX_WORDS.menuCommand} opens ${row.count === 1 ? "it" : "them"}`), isMust: true, goesWithLast: true }] : [])];
    });
}

/** Each with what it says of whose it was, so the footer can mark the ones it showed. */
export const rejectedPieces = (shown: Shown): (Piece & { rejection: Shown["rejected"][number] })[] => shown.rejected.map((rejection) => ({ text: theirs(rejectionWords(rejection), Infinity), canBeCut: true, keeps: theirs(rejectionWords({ ...rejection, reason: undefined }), Infinity), rejection }));
