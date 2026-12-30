// The side that edited last (isoplan-app#490): before its agent reads the office's note, its app finds out with
// the other side's whether git could merge the two.
//
// - It could, or the files are the same: the note says so, there is nothing to do, and no turn is started.
// - It couldn't: the agent gets the two sides' lines as git would mark them.
// - It can't be told, or no answer comes in time: the note as it always was, with the check in git. An
//   answer after that which says that lines touch is a second note.
//
// Nothing is compared before the edit is in the file: an office hears of it as the call is made. And the file
// may change again before the answer is there, when a formatter runs, say: then it is asked anew, from the
// key on (begin-exchange.ts), and so it is when the other side's app has started again and lost its half.

import type { ConflictCheckedMessage, ConflictMessage } from "@isoplan/protocol";
import { beginExchange } from "./begin-exchange.js";
import type { ComparedInExchange } from "./compare.js";
import { READ_AGAIN, whose, WRITE_MS, type ConflictsHere, type SessionConflicts } from "./here.js";
import type { ConflictOpened } from "./messages.js";
import type { Office } from "./office.js";
import { isTheAgents, type OpenConflict } from "./open-conflicts.js";
import { nameForAgents } from "./other-side.js";
import { open as unseal } from "./seal.js";
import { fileAsItIs, isTheSame, written } from "./written.js";

/** An office lets go of a comparison without an answer after a few minutes, and doesn't say so. */
const ANSWER_MS = 10 * 60 * 1000;

/** `writeMs`: how long the edit may take to be written. */
export async function compareWithOther(here: ConflictsHere, mine: SessionConflicts, office: Office, note: ConflictOpened, writeMs = WRITE_MS): Promise<void> {
  const { id, shownBefore, noMoreRounds, again, waitHours, ...other } = note.between;
  const { telling, open } = mine;
  const about = { server: office.server, id };
  const its = whose(mine, about);
  const before = open.get(id);
  // Asked again while it is being compared, the same comparison answers.
  if (before?.comparing) return;
  // Its connection was gone for a while, and this app wasn't.
  if (again && before && !telling.missed(about)) return;

  let told = !!shownBefore;
  /** The note as it always was, once. The agent that has had it isn't given it again. */
  const today = () => {
    if (told) return;
    told = true;
    telling.today(about, note as ConflictMessage);
  };
  const over = () => {
    // The other side may be comparing the two as well, in an exchange of its own.
    void here.kept.change(its, () => null);
    open.forget(id);
    telling.open(open.files());
  };
  /** Nothing can be compared: the conflict is over for this side, and the office is told, so another may begin on the file. */
  const cannotTell = (why: string, silently = false) => {
    here.log(`conflict ${id}: the two changes can't be compared: ${why}`);
    over();
    office.send({ type: "conflict-checked", v: 1, id, session: mine.session, result: "cannot-tell" });
    if (!silently) today();
    else if (!shownBefore) telling.drop(about);
  };

  const edit = note.key ? here.edited.find(mine.session, note.agent, note.key) : null;
  if (!edit) return cannotTell("this app doesn't know where the file is");
  const { path } = edit;
  if (here.edited.shares(path, note.key!, other.session)) return cannotTell("both sessions are in one folder, so they share the file");
  // Two offices may both have the repo, and each its own note about the same other session: one is enough, while that office can be reached.
  const elsewhere = open.all().find((c) => c.server !== office.server && mine.isConnected(c.server) && c.path === path && !["resolved", "for-people"].includes(c.state));
  if (elsewhere) return cannotTell("the session has a conflict about this file in another office", elsewhere.with.session === other.session);

  const comparing = new AbortController();
  const { signal } = comparing;
  const conflict: OpenConflict = { ...about, agent: note.agent, path, file: here.edited.nameOf(mine.session, path), with: other, state: "comparing", round: 0, revision: 0, noMoreRounds: !!noMoreRounds, places: null, proposed: null, unanswered: false, comparing };
  // The two changed since they were found to conflict, and are compared again: until then its agent may still propose lines.
  if (before && isTheAgents(before)) Object.assign(conflict, { state: before.state, places: before.places });
  open.set(conflict);
  if (!told) telling.held(about, note as ConflictMessage);

  let [late, longest]: (ReturnType<typeof setTimeout> | undefined)[] = [];
  try {
    if (!(await written(path, edit.at, { withinMs: writeMs, asHeard: edit.asHeard, signal }))) {
      if (signal.aborted) return;
      // It may still be allowed.
      mine.compared.read(about, path, fileAsItIs(path));
      return cannotTell("the agent's change isn't in the file");
    }
    late = setTimeout(() => {
      if (!signal.aborted) today();
    }, here.compareMs());
    longest = setTimeout(() => office.forget(id), ANSWER_MS);
    let answer: ConflictCheckedMessage | null;
    let changed: boolean;
    let asked = 0;
    do {
      const began = await beginExchange(here, office, its, path);
      if (signal.aborted) return;
      if (began.result === "cannot-tell") return cannotTell(began.why);
      // The office let go of it, or nobody there can tell.
      if (began.result === "answered") return void (over(), today());
      const compared = here.comparisons.under(began.secret);
      const asRead = fileAsItIs(path);
      const now = await compared.numbers(path, edit.at);
      if (signal.aborted) return;
      mine.compared.read(about, path, asRead);
      if (now.result === "cannot-tell") return cannotTell(now.why);
      answer = await office.check(began.withNumbers(now.numbers));
      if (signal.aborted) return;
      if (!answer) return void (over(), today());
      if (answer.result === "touches") return await touches(answer, began.exchange, compared);
      changed = answer.result === "key" || !isTheSame(fileAsItIs(path), asRead);
    } while (changed && answer.result !== "cannot-tell" && asked++ < READ_AGAIN);
    over();
    if (answer.result === "cannot-tell" || changed) return today();
    if (told) return;
    told = true;
    await telling.note(about, { agent: note.agent, text: await here.notes.merges(note.text, conflict.file), quiet: true });
  } catch (err) {
    if (!signal.aborted) cannotTell(String((err as Error)?.message ?? err));
  } finally {
    clearTimeout(late);
    clearTimeout(longest);
    if (conflict.comparing === comparing) conflict.comparing = null;
  }

  async function touches(answer: ConflictCheckedMessage, exchange: string, compared: ComparedInExchange): Promise<void> {
    mine.compared.forget(id);
    const secret = await compared.secretFor(path, answer.version!);
    const theirs = secret && unseal(answer.sealed!, { id, by: answer.session, round: 0, what: "lines" }, secret);
    if (signal.aborted) return;
    if (!theirs) return cannotTell("the other side's lines can't be opened here");
    const marked = await compared.marked(path, theirs, nameForAgents(other));
    if (signal.aborted) return;
    if (marked.result === "cannot-tell") return cannotTell(marked.why);
    if (!marked.blocks.length) return cannotTell("git finds no conflict in the other side's lines");
    // The agents may be at it for hours, and this app start again meanwhile.
    await here.keys.keep(its, exchange, waitHours);
    if (signal.aborted) return;
    Object.assign(conflict, { state: "touches", places: { ...theirs, exchange } } satisfies Partial<OpenConflict>);
    const noteCame = told;
    told = true;
    telling.open(open.files());
    await telling.note(about, { agent: conflict.agent, starts: await here.notes.startsTurn(other), text: await here.notes.found({ file: conflict.file, with: other, blocks: marked.blocks, noMoreRounds: conflict.noMoreRounds, noteCame }) });
  }
}
