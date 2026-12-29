// The handovers in the footer: the one this session can take, with the number to type for each thing to
// do with it, those that wait for a new session elsewhere, and those of the person's own that were rejected.

import { CODEX_WORDS } from "../../agent-words.js";
import { REJECT_LABEL, REMIND_LATER_LABEL, SUMMARY_LABEL, TAKE_LABEL } from "../../band/handover-menu-text.js";
import { bandRows, elsewhereText, rejectionWords, summaryLink, type WaitingHandover } from "../../band/handover-rows.js";
import type { Shown } from "../thread/shown.js";
import { waitingHandovers } from "../thread/shown.js";
import { isFresh, type Thread } from "../thread/thread.js";
import { theirs, together, type Piece } from "./flow.js";
import { HANDOVER_NUMBERS, heldUpHandovers, offeredHandover, takeableHandovers, waitsForPairing } from "./offered-handover.js";

// More than an office lets a title have, and than a name or a repo has: only what was made to take the footer over is cut here.
const NAME_COLUMNS = 40;
const TITLE_COLUMNS = 60;
const REASON_COLUMNS = 300;
/** A prompt is sent with Enter, and a number too. */
const THEN_ENTER_TEXT = "then Enter";

const key = (number: number, label: string): Piece => ({ text: together(`${number} ${label}`), elements: [{ type: "text", props: { weight: "bold" }, children: [String(number)] }, together(` ${label}`)], isMust: true });
export const fromText = (w: WaitingHandover) => `Handover from ${theirs(w.from, NAME_COLUMNS)}`;
/** The repo is this session's own, so it goes first where there isn't room for all of it. */
const whatItIs = (w: WaitingHandover): Piece => {
  const [title, repo] = [w.title && theirs(w.title, TITLE_COLUMNS), theirs(w.repo, NAME_COLUMNS)];
  return title ? { text: `${title} · ${repo}`, shorter: title, isMust: true } : { text: repo };
};

/**
 * The handovers that wait for something of their office's first, which is why nothing is offered: for this
 * computer to be paired with it, whose link is beside this (office-line.ts), or for an update, though who
 * can do that isn't at this computer. The first holds for a new session too, so it is said wherever they
 * can be taken once it is done.
 */
export function heldUpPieces(thread: Thread): Piece[] {
  const { shown } = thread;
  const unpaired = waitingHandovers(shown).filter((handover) => waitsForPairing(shown, handover));
  const [first] = unpaired;
  const pairFirst = unpaired.length > 1 ? `${unpaired.length} handovers waiting: to take one, pair this computer first` : first && `${fromText(first)}: to take it, pair this computer first`;
  const outdated = heldUpHandovers(thread).filter((handover) => !waitsForPairing(shown, handover));
  return [...(pairFirst ? [pairFirst] : []), ...outdated.map((handover) => `${fromText(handover)}: ${theirs(shown.offices.get(handover.server)?.label ?? handover.server, NAME_COLUMNS)} needs updating before Codex can take it`)].map((text) => ({ text, isMust: true }));
}

/** The handover this session can take. Without the numbers while typing one would do nothing. */
export function takePieces(thread: Thread): Piece[] {
  const offered = offeredHandover(thread);
  const takeable = takeableHandovers(thread);
  const handover = offered?.handover ?? takeable[0];
  if (!handover) return [];
  const keys = offered
    ? [
        key(HANDOVER_NUMBERS.take, TAKE_LABEL),
        ...(offered.canRemindLater ? [key(HANDOVER_NUMBERS.remindLater, REMIND_LATER_LABEL)] : []),
        ...(offered.canReject ? [key(HANDOVER_NUMBERS.reject, REJECT_LABEL)] : []),
        { text: together(THEN_ENTER_TEXT), isMust: true },
      ]
    : [];
  // Its page can take it too, in this session, so its link comes with the numbers, before what may be lost on a narrow window.
  const link = offered && summaryLink(handover, true);
  return [
    { text: `${fromText(handover)}${takeable.length > 1 ? ` · 1 of ${takeable.length}` : ""}`, isMust: true },
    ...keys,
    ...(link && /^https?:/.test(link) ? [{ text: together(SUMMARY_LABEL), elements: [{ type: "link" as const, props: { href: link }, children: [together(SUMMARY_LABEL)] }], isMust: true }] : []),
    whatItIs(handover),
  ];
}

/**
 * Those this session can't take: for each person and repo, where they can be. Where the session can take
 * none itself, the first is what the person has to act on, so it is always there, and it says how to read
 * about it here: the menu that opens has them all, with what else can be done about them.
 */
export function elsewherePieces(thread: Thread): Piece[] {
  const { shown } = thread;
  const waiting = waitingHandovers(shown).filter((handover) => !waitsForPairing(shown, handover));
  const isAllThereIs = !takeableHandovers(thread).length && !heldUpPieces(thread).length;
  // The command comes through one of the hooks.
  const canOpenMenu = shown.hooks === "approved";
  return bandRows({ known: true, held: false, turned: !isFresh(thread), waiting, rejected: [] })
    .filter((row) => row.kind === "elsewhere")
    .flatMap((row, i): Piece[] => {
      const untitled = { ...row, from: theirs(row.from, NAME_COLUMNS), repo: theirs(row.repo, NAME_COLUMNS), title: undefined };
      const shorter = elsewhereText(untitled);
      // The title goes before the end does, which says what to do.
      const text = elsewhereText({ ...untitled, ...(row.title && { title: theirs(row.title, TITLE_COLUMNS) }) });
      if (i > 0 || !isAllThereIs) return [{ text, shorter, canBeCut: true, keeps: shorter.slice(0, shorter.indexOf(":")) }];
      const howToRead = canOpenMenu ? `, or type ${CODEX_WORDS.menuCommand} for ${row.count === 1 ? "its summary" : "their summaries"}` : "";
      return [{ text: text + howToRead, shorter: shorter + howToRead, isMust: true }];
    });
}

/** Each with what it says of whose it was, so the footer can mark the ones it showed. */
export const rejectedPieces = (shown: Shown): (Piece & { rejection: Shown["rejected"][number] })[] =>
  shown.rejected.map((rejection) => {
    const [by, repo] = [theirs(rejection.by, NAME_COLUMNS), theirs(rejection.repo, NAME_COLUMNS)];
    const said = (reason?: string) => rejectionWords({ ...rejection, by, repo, reason });
    return { text: said(rejection.reason && theirs(rejection.reason, REASON_COLUMNS)), canBeCut: true, keeps: said(), rejection };
  });
