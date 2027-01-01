// What an agent says about a conflict with agree_on_conflict (isoplan-app#490), whichever coding agent it is:
// this reads the lines from the agent's own file, seals them and sends them, and says in words for the
// agent what came of it. An agree is refused until its file has the lines.
//
// The agent doesn't wait for the other side, only for the office, and not for long: what couldn't be sent
// goes once the office is back, under the same call's id, and what comes of it then is a note. That holds
// though this app or the session's window is closed meanwhile (unsent.ts).

import { conflictOutcomeRound, type ConflictOutcomeAnswerMessage, type ConflictOutcomeMessage } from "@isoplan/protocol";
import type { Told } from "../pipe/pipe.js";
import { scan } from "../runner/scan.js";
import { inExchange } from "./conflict-keys.js";
import { whose, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { Office } from "./office.js";
import type { OpenConflict, Proposed } from "./open-conflicts.js";
import { nameForAgents, nameForPeople } from "./other-side.js";
import type { Around } from "./secret-near.js";
import { seal, type NotSealed, type SealedAs, type Unsealed } from "./seal.js";
import { forgetConflict, linesBeside, toldOf, wasShown } from "./told.js";
import type { SaidOnConflict } from "./tool-arguments.js";
import { sayOutcome, unsentTo, waitsToBeSent } from "./unsent.js";
import { withoutItsWords, wordsStayed } from "./words-that-stay.js";

/** How long the tool call waits for the office. */
const OFFICE_MS = 15_000;

const CARRY_ON = "Go on with your work.";
const refused = (text: string): Told => ({ text, failed: true });

/** `key`: the tool call's id. */
export async function agree(here: ConflictsHere, mine: SessionConflicts, office: (server: string) => Office | null, { key, said }: { key: string; said: SaidOnConflict }, officeMs = OFFICE_MS): Promise<Told> {
  if (!here.wordsStay(mine.session)) return say(here, mine, office, { key, said }, officeMs);
  const told = await say(here, mine, office, { key, said: withoutItsWords(said) }, officeMs);
  return told.failed ? told : { text: told.text + wordsStayed(said) };
}

function say(here: ConflictsHere, mine: SessionConflicts, office: (server: string) => Office | null, { key, said }: { key: string; said: SaidOnConflict }, officeMs: number): Promise<Told> {
  const conflict = mine.open.inFile(said.file);
  if (!conflict) return Promise.resolve(refused(nothingOpen(said.file)));
  return mine.open.inTurn(conflict.id, async () => {
    // It may have ended while this waited for its turn.
    if (mine.open.inFile(said.file) !== conflict) return refused(nothingOpen(said.file));
    const to = office(conflict.server);
    const built = to ? await outcome(here, mine, conflict, key, said) : null;
    if (!to || !built) return refused(nothingOpen(said.file));
    if ("text" in built) return built;
    conflict.comparing?.abort();
    conflict.lastSaid = built;
    const answer = sayOutcome(here, mine, to, conflict, built);
    const now = await within(answer, officeMs);
    if (now) return answered(here, mine, to, conflict, said, now);
    // The office let the repo go meanwhile.
    if (mine.open.get(conflict.id) !== conflict) return refused(nothingOpen(said.file));
    whenAnswered(here, mine, to, conflict, answer);
    return { text: `The Isoplan office can't be reached now. This is sent once it can be. ${CARRY_ON} You are told if there is anything left for you to do.` };
  });
}

/** The agent has gone on: what comes of what it said is told when it is there. */
function whenAnswered(here: ConflictsHere, mine: SessionConflicts, office: Office, conflict: OpenConflict, answer: Promise<ConflictOutcomeAnswerMessage | null>): void {
  void answer.then((late) => late && mine.open.inTurn(conflict.id, () => answeredLate(here, mine, office, conflict, late))).catch((err) => here.log(`conflict ${conflict.id}: ${String((err as Error)?.message ?? err)}`));
}

/** The connection is there: what the agent said before this app started again, or its window was closed, goes now. */
export function sendUnsent(here: ConflictsHere, mine: SessionConflicts, office: Office): void {
  for (const { id, message } of unsentTo(here, mine, office)) {
    const conflict = mine.open.get(id);
    if (conflict) whenAnswered(here, mine, office, conflict, sayOutcome(here, mine, office, conflict, message));
  }
}

// An app that started again since knows only of what the office tells it, and of what waited to be sent: before a proposal that is nothing.
const nothingOpen = (file: string) =>
  `Nothing was sent: Isoplan has no conflict open for you in ${file}. Either it is over, or Isoplan started again since, and the other agent wasn't told. If you fitted another agent's change into the file, tell your person with the conflict_resolved tool. ${CARRY_ON}`;

/** The message, or what the agent does instead. */
async function outcome(here: ConflictsHere, mine: SessionConflicts, conflict: OpenConflict, key: string, said: SaidOnConflict): Promise<ConflictOutcomeMessage | Told> {
  const { id, path, file, proposed, noMoreRounds } = conflict;
  const them = nameForAgents(conflict.with);
  const theirs = proposed && proposed.by !== mine.session ? proposed : null;
  if (!path) return refused(`Nothing was sent: Isoplan doesn't know where ${file} is since it started again. Tell your person what there is to decide with ${nameForPeople(conflict.with)}.`);
  const message = { type: "conflict-outcome", v: 1, id, key, outcome: said.outcome } as const;
  const compared = (exchange: string) => inExchange(here, whose(mine, conflict), exchange);

  if (said.outcome === "agree") {
    if (!theirs) return refused(`Nothing was sent: ${them} hasn't proposed any lines for ${file}. Propose the ones your own file has, with the outcome \`propose\`.`);
    const has = await compared(theirs.exchange).holds(path, theirs.what);
    if (has.result === "cannot-tell") return cantRead(here, conflict, has.why);
    if (!has.theSame) {
      const blocks = await linesBeside(compared(theirs.exchange), path, theirs.what, them);
      return refused(`Nothing was sent: ${file} doesn't have the proposed lines. Put exactly these in it, in place of yours and without the markers, then agree again${noMoreRounds ? "" : "; or propose other lines with why"}.\n\n${blocks.join("\n\n")}`);
    }
    return { ...message, round: conflictOutcomeRound("agree", conflict.round), holds: has.holds };
  }

  const patterns = await here.patterns();
  // The agent can put its own words right, and not the file's lines.
  const hit = scan([said.title, said.summary, said.why ?? ""].join("\n"), patterns);
  if (hit !== null) return refused(patterns ? `Nothing was sent: what you wrote looks as if it has a secret in it (${hit}). Say it without that, and call it again.` : "Nothing was sent: Isoplan can't check for secrets on this computer, so nothing may leave it. Tell your person.");
  // This app started again since: what the agent said before that is all it knows of the conflict until the office answers.
  if (!conflict.places && waitsToBeSent(here, mine, conflict)) return refused(`Nothing was sent: what you said about ${file} before is still to be sent, once the Isoplan office can be reached. ${CARRY_ON} You are told if there is anything left for you to do.`);
  // The two never knew where they touch, or this app started again since and couldn't open what was said.
  if (!conflict.places) return refused(`Nothing was sent: Isoplan doesn't know where the two touch in ${file} any more. Tell your person what there is to decide with ${nameForPeople(conflict.with)}.`);
  const { version, exchange } = conflict.places;
  const sealed = <W extends keyof Unsealed>(what: Unsealed[W], as: Pick<SealedAs<W>, "round" | "what">, secret: string, around?: readonly Around[]) => seal(what, { id, by: mine.session, ...as }, secret, patterns, around);
  const people = { title: said.title, summary: said.summary, severity: said.severity };

  if (said.outcome === "leave-to-people") {
    const round = conflictOutcomeRound("leave-to-people", conflict.round);
    const secret = await compared(exchange).secretFor(path, version);
    if (!secret) return refused(`Nothing was sent: Isoplan can't read ${file} now. Tell your person what there is to decide with ${nameForPeople(conflict.with)}.`);
    const words = sealed({ ...people, ...(said.why !== undefined && { why: said.why }) }, { round, what: "leave-to-people" }, secret);
    return "why" in words ? notSealed(here, conflict, words) : { ...message, round, sealed: words.sealed, version, exchange };
  }

  if (theirs) {
    const has = await compared(theirs.exchange).holds(path, theirs.what);
    if (has.result === "holds" && has.theSame) return refused(`Nothing was sent: ${file} has the lines ${them} proposed. Call it again with the outcome \`agree\`.`);
  }
  const now = await compared(exchange).linesNow(path, conflict.places);
  if (now.result === "cannot-tell") return cantRead(here, conflict, now.why);
  const round = conflictOutcomeRound("propose", conflict.round);
  const words = sealed({ ...now.lines, ...people, why: said.why }, { round, what: "propose" }, now.secret, now.around);
  return "why" in words ? notSealed(here, conflict, words) : { ...message, round, holds: now.holds, sealed: words.sealed, version, exchange };
}

const LEAVE_IT = "Call it with the outcome `leave-to-people` instead, so the people hear of it.";

function cantRead(here: ConflictsHere, { id, file }: OpenConflict, why: string): Told {
  here.log(`conflict ${id}: the file's lines can't be told: ${why}`);
  return refused(`Nothing was sent: Isoplan can't read those lines from ${file} (${why}). ${LEAVE_IT}`);
}

function notSealed(here: ConflictsHere, { id, file }: OpenConflict, { why, detail }: NotSealed): Told {
  here.log(`conflict ${id}: not sealed: ${why} (${detail})`);
  if (why === "secret") return refused(`Nothing was sent: the lines in ${file} look as if they have a secret in them (${detail}), so they may not leave this computer. ${LEAVE_IT}`);
  return refused(`Nothing was sent: ${why === "too-long" ? `the lines in ${file} are too many to send` : "what was said can't be sent as it is"}. ${LEAVE_IT}`);
}

/** The office's answer, as the agent is told it. */
async function answered(here: ConflictsHere, mine: SessionConflicts, office: Office, conflict: OpenConflict, said: SaidOnConflict, answer: ConflictOutcomeAnswerMessage): Promise<Told> {
  const them = nameForAgents(conflict.with);
  if (answer.conflict) await toldOf(here, mine, office, answer.conflict, { inAnswer: true });
  if (answer.ok) {
    if (said.outcome === "agree") return { text: `Agreed. It is resolved once the other file has those lines too and git can merge the rest of the two: Isoplan tells the people then, so don't say yet that it is. ${CARRY_ON}` };
    if (said.outcome === "leave-to-people") return { text: `The people are told. ${CARRY_ON} Leave those lines as they are unless your person says otherwise.` };
    return { text: `Proposed to ${them}. ${CARRY_ON} Don't wait for an answer: you are told when there is anything left for you to do.` };
  }
  if (answer.code === "unknown-conflict") {
    forgetConflict(here, mine, office, conflict.id);
    return refused(answer.instead!);
  }
  if (answer.code === "already-proposed" && conflict.proposed && conflict.path) {
    const text = await shownNow(here, mine, office, { ...conflict, path: conflict.path, proposed: conflict.proposed });
    return refused(`Nothing was sent, since ${them} proposed lines first.\n\n${text}`);
  }
  // Taken all the same: the people read what the agent wrote.
  return answer.conflict?.state === "for-people" && answer.conflict.said.by === mine.session ? { text: answer.instead! } : refused(answer.instead!);
}

/** The office's answer that came after the agent had gone on, or to what was sent a second time: whatever is left for the agent is a note. */
async function answeredLate(here: ConflictsHere, mine: SessionConflicts, office: Office, conflict: OpenConflict, answer: ConflictOutcomeAnswerMessage): Promise<void> {
  const { id, server, agent, file } = conflict;
  if (answer.code === "unknown-conflict") {
    lost(here, mine, office, conflict);
    return mine.telling.note({ server, id }, { agent, starts: await here.notes.startsTurn(conflict.with), text: await here.notes.notTaken({ file, instead: answer.instead! }) });
  }
  if (!answer.ok && answer.code !== "already-proposed" && answer.conflict?.state !== "for-people") await mine.telling.note({ server, id }, { agent, starts: await here.notes.startsTurn(conflict.with), text: await here.notes.notTaken({ file, instead: answer.instead! }) });
  if (answer.conflict) await toldOf(here, mine, office, answer.conflict);
}

/** The office has it no more, having started again or let the repo go. When this side's lines still waited for an answer, nobody is going to give one, which its person reads. */
export function lost(here: ConflictsHere, mine: SessionConflicts, office: Office, { id, server, state, proposed, unanswered, with: side }: OpenConflict): void {
  forgetConflict(here, mine, office, id);
  if (state !== "proposed" || proposed?.by !== mine.session || unanswered) return;
  const { title, severity, summary } = proposed.what;
  mine.telling.notice({ server, id }, 0, { how: "no-answer", with: nameForPeople(side), ...(side.own && { own: true as const }), title, severity, summary });
}

/** The connection is back: what the agent said last goes again while it waits for the other side, since an office that started again has forgotten it, and only its answer says so. What still waits for the office's own answer went again by itself, and that answer is for the agent. */
export async function sayAgain(here: ConflictsHere, mine: SessionConflicts, office: Office, conflict: OpenConflict): Promise<void> {
  if (!conflict.lastSaid || office.waitsFor(conflict.lastSaid) || !["proposed", "agreed", "no-answer"].includes(conflict.state)) return;
  const answer = await office.outcome(conflict.lastSaid);
  if (answer?.code === "unknown-conflict") await mine.open.inTurn(conflict.id, async () => lost(here, mine, office, conflict));
}

/** The other side's proposal, in the tool's own answer: it isn't given as a note too. */
async function shownNow(here: ConflictsHere, mine: SessionConflicts, office: Office, { id, server, file, path, proposed, with: side, noMoreRounds, revision }: OpenConflict & { path: string; proposed: Proposed }): Promise<string> {
  mine.telling.drop({ server, id });
  wasShown(here, mine, office, { id, revision, hasEnded: false });
  return here.notes.proposed({ file, with: side, blocks: await linesBeside(inExchange(here, whose(mine, { server, id }), proposed.exchange), path, proposed.what, nameForAgents(side)), why: proposed.what.why, noMoreRounds });
}

/** What `promise` gives, or null when that takes longer than `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}
