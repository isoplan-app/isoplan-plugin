// How a conflict stands, as an office says (isoplan-app#490), and what this side does about it: whatever
// its app can do alone, it does, and only what is left goes to its agent. A person reads how it ended,
// once, and that nobody answered yet.
//
// The office says each standing until it is acked, and says it once more, marked `shownBefore`, to an app
// that may have restarted. One that an agent or a person has to see is acked once they were shown it
// (in-sessions.ts), and any other here.
//
// What was said is opened with a key that this computer kept (conflict-keys.ts). When it isn't there, as on a
// disk that couldn't be written, the two agents can't agree through the office any more: this one is told
// of the other's change as it was before two could, and settles it by itself.

import { conflictHasEnded, type ConflictLeftToPeople, type ConflictProposal, type ConflictStanding } from "@isoplan/protocol";
import { sayWhatItHolds } from "./agreed-lines.js";
import { inExchange } from "./conflict-keys.js";
import { whose, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { ComparedInExchange } from "./compare.js";
import type { Office } from "./office.js";
import type { OpenConflict } from "./open-conflicts.js";
import { nameForAgents, nameForPeople } from "./other-side.js";
import { open as unseal } from "./seal.js";
import type { Notice } from "./telling.js";

/** `shownBefore`: only to be remembered; but a proposal whose lines its file has since is agreed to, since what the agent said may have been lost with the app. `inAnswer`: it is the answer to what the agent just said, whose tool tells it the rest. */
export interface HowTold {
  shownBefore?: boolean;
  inAnswer?: boolean;
}

/** Takes in how the conflict stands now. Call it in the conflict's turn (open-conflicts.ts). */
export async function toldOf(here: ConflictsHere, mine: SessionConflicts, office: Office, standing: ConflictStanding, { shownBefore, inAnswer }: HowTold = {}): Promise<void> {
  const { id, said, revision, state } = standing;
  const { open, telling, session } = mine;
  const known = open.get(id);
  const before = known?.state;
  const about = { server: office.server, id };
  const its = whose(mine, about);
  const ack = () => void (inAnswer || shownBefore || wasShown(here, mine, office, { id, revision, hasEnded: conflictHasEnded(state) }));
  if (known && revision < known.revision) return;
  here.keys.heard(its);
  // Told again: it waits to be shown, or was, and the office hasn't heard that. What a closed window missed is made anew.
  if (known && revision === known.revision && !inAnswer && !shownBefore && !telling.missed(about)) {
    if (state === "agreed") return void ((await sayWhatItHolds(here, known, session, office.send)) ?? ack());
    return void (telling.waits(id, revision) || ack());
  }

  const conflict = await remember();
  conflict.comparing?.abort();
  conflict.comparing = null;
  office.forgetCheck(id);
  const theirs = said.by !== session;
  const words = await opened();
  if (words && "places" in words) {
    conflict.proposed = { by: said.by, round: said.round, what: words, exchange: said.exchange };
    conflict.places = { version: words.version, places: words.places, exchange: said.exchange };
  }
  if (state === "proposed" || conflictHasEnded(state)) conflict.looking = undefined;
  // One that waits for the other side's answer goes on waiting: there is nothing here to do.
  if (!words && conflict.path && (state === "agreed" || (state === "proposed" && theirs))) {
    here.log(`conflict ${id}: what was said can't be opened here`);
    forgetConflict(here, mine, office, id);
    if (!shownBefore) telling.today(about, { type: "conflict", v: 1, agent: conflict.agent, file: conflict.file, text: await here.notes.cantBeOpened({ file: conflict.file, with: conflict.with }) });
    return ack();
  }
  telling.open(open.files());

  if (state === "proposed") {
    if (!theirs) return ack();
    if (!words || !("places" in words) || !conflict.path) {
      here.log(`conflict ${id}: a proposal can't be shown: this app doesn't know where the file is`);
      return ack();
    }
    return proposedTo(conflict, conflict.path, words);
  }

  if (state === "agreed") {
    const has = await sayWhatItHolds(here, conflict, session, office.send);
    // Told by that, or there is nothing to tell the office it holds.
    if (has === null) ack();
    if (has !== false || theirs || shownBefore || !conflict.path || !conflict.proposed) return;
    const { path, proposed } = conflict;
    return telling.note(about, { agent: conflict.agent, starts: await here.notes.startsTurn(conflict.with), text: await here.notes.agreedButChanged({ file: conflict.file, with: conflict.with, blocks: await beside(path, proposed.what, "the agreed lines") }) });
  }

  if (shownBefore) return;
  // What waited for the agent is about lines that nobody asks it about any more.
  if (conflictHasEnded(state)) telling.drop(about);
  // The rest of the two files doesn't fit together: the office's next note is about that.
  if (state === "opened-again") return ack();
  if (state === "for-people" && !inAnswer) {
    await telling.note(about, { agent: conflict.agent, text: await here.notes.leftToPeople({ file: conflict.file, with: conflict.with, ...(theirs && words?.why && { why: words.why }) }), quiet: true });
  }
  telling.notice(about, revision, notice(conflict, words));
  conflict.unanswered = state === "no-answer";

  /** As it stands now, with what this app knew of it. */
  async function remember(): Promise<OpenConflict> {
    const path = known?.path ?? here.edited.find(session, standing.agent, standing.fileKey)?.path ?? (await inItsRepo(here, session, standing.fileKey));
    const conflict: OpenConflict = known ?? { ...about, agent: standing.agent, path, file: path ? here.edited.nameOf(session, path) : "the file", places: null, proposed: null, comparing: null, unanswered: !!shownBefore, with: standing.with, state, round: 0, revision: 0, noMoreRounds: false };
    Object.assign(conflict, { with: standing.with, state, round: standing.round, revision, noMoreRounds: !!standing.noMoreRounds } satisfies Partial<OpenConflict>);
    open.set(conflict);
    return conflict;
  }

  async function opened(): Promise<ConflictProposal | ConflictLeftToPeople | null> {
    const last = conflict.proposed;
    if (last && said.outcome === "propose" && last.by === said.by && last.round === said.round) return last.what;
    const secret = conflict.path && (await inExchange(here, its, said.exchange).secretFor(conflict.path, said.version));
    return secret ? unseal(said.sealed, { id, by: said.by, round: said.round, what: said.outcome }, secret) : null;
  }

  /** The other side's proposal: this app agrees to it itself when its file has those lines already. */
  async function proposedTo(conflict: OpenConflict, path: string, what: ConflictProposal): Promise<void> {
    const has = await inExchange(here, its, said.exchange).holds(path, what);
    if (has.result === "holds" && has.theSame) {
      const answer = await office.outcome({ type: "conflict-outcome", v: 1, id, key: `has-the-lines-${id}-${said.round}`, round: said.round, outcome: "agree", holds: has.holds });
      if (!answer) return;
      if (answer.ok && answer.conflict) return void (await toldOf(here, mine, office, answer.conflict, { inAnswer: true }));
      if (answer.code === "unknown-conflict") return forgetConflict(here, mine, office, id);
      here.log(`conflict ${id}: the office didn't take an agree: ${answer.code}`);
    }
    if (inAnswer || shownBefore) return;
    await telling.note(about, { agent: conflict.agent, revision, starts: await here.notes.startsTurn(conflict.with), text: await here.notes.proposed({ file: conflict.file, with: conflict.with, blocks: await beside(path, what, nameForAgents(conflict.with)), why: what.why, noMoreRounds: conflict.noMoreRounds }) });
  }

  async function beside(path: string, what: ConflictProposal, theirName: string): Promise<string[]> {
    return linesBeside(inExchange(here, its, said.exchange), path, what, theirName);
  }

  function notice(conflict: OpenConflict, words: ConflictProposal | ConflictLeftToPeople | null): Notice {
    const { closed, own } = conflict.with;
    const isProposal = state === "for-people" && said.outcome === "propose";
    // A proposal stood until the office gave up on it. One past the last that the office takes was an answer, and so was an agree that came to nothing.
    const neverAnswered = isProposal && said.round === standing.round && (before === "proposed" || (before === "no-answer" && !theirs));
    return {
      how: state === "resolved" || state === "no-answer" ? state : closed ? "session-closed" : neverAnswered ? "never-answered" : "for-people",
      with: nameForPeople(conflict.with),
      ...(own && { own }),
      title: words?.title ?? conflict.file,
      severity: words?.severity ?? "high",
      summary: words?.summary ?? "",
      ...(isProposal && { proposedBy: theirs ? ("them" as const) : ("you" as const) }),
    };
  }
}

/** Where a file is that this app knows of no edit of, having started again since: looked for in the session's own repo. */
async function inItsRepo({ edited, comparisons }: Pick<ConflictsHere, "edited" | "comparisons">, session: string, fileKey: string): Promise<string | null> {
  const near = edited.aFileOf(session);
  return near && comparisons.fileWithKey(near, fileKey);
}

/** Proposed lines beside the file's own, as git marks a conflict; or alone, where git would merge the two. */
export async function linesBeside(compared: Pick<ComparedInExchange, "marked">, path: string, what: ConflictProposal, theirName: string): Promise<string[]> {
  const marked = await compared.marked(path, what, theirName);
  return marked.result === "marked" && marked.blocks.length ? marked.blocks : what.places.map(({ lines }) => lines.replace(/\r?\n$/, ""));
}

/** Tells the office that this session took in what it was told. Of a conflict that is over, nothing more will be said, so its keys go once the office has heard that. */
export function wasShown({ keys }: Pick<ConflictsHere, "keys">, mine: Pick<SessionConflicts, "session">, office: Pick<Office, "server" | "send">, { id, revision, hasEnded }: { id: string; revision: number; hasEnded: boolean }): void {
  const isSent = office.send({ type: "conflict-told-shown", v: 1, id, session: mine.session, revision });
  if (isSent && hasEnded) keys.forget(whose(mine, { server: office.server, id }));
}

/** The office doesn't have it any more, or this app can't go on with it. */
export function forgetConflict({ keys }: Pick<ConflictsHere, "keys">, { open, telling, session }: Pick<SessionConflicts, "open" | "telling" | "session">, office: Office, id: string): void {
  keys.forget({ server: office.server, session, id });
  const conflict = open.get(id);
  if (conflict) conflict.looking = undefined;
  open.forget(id);
  office.forget(id);
  telling.drop({ server: office.server, id });
  telling.open(open.files());
}
