// An employee's drafts on this computer (isoplan-app#341, CONTEXT.md: Draft): the only writer of
// employees/<key>/drafts-waiting.json and rejected-for-the-next-run.json.
//
// - `leave` is `leave_draft`'s check and keep, the draft written before the tool answers: refused
//   past the run's batch, and for a recipient of any draft of this employee still waiting for its
//   owner (from this run or another); a rejected recipient carried to this run is taken (the draft is
//   then `afterACorrection`). Keeping track of who was written to is the job's own, through its owner's tools.
// - A run's end (`endRun`) records which drafts the secret check held, and when the rest expire;
//   those go to the office until it says it has them (`toSend`, `received`). A held draft is deleted.
// - A decision (`decide`, `by` this runner's person) is applied once, by draft id, and answered. An
//   approval with `edited` keeps the text and subject as its owner changed them, which is the draft
//   what happens after approval is given, and the change waits to be learned from, as a rejection's
//   correction does. For a job that says what happens after approval, the approved draft waits for
//   it (`afterApproval`: `waiting`, `running`, `finished` or `failed` with why), and stays until its
//   last state went to the office. A rejection puts the recipient and the correction in
//   rejected-for-the-next-run.json, and waits to be learned from. A skip is only that. A repeat gets
//   the same answer, for 30 days. Decisions are applied one at a time, so the same one twice at once
//   is applied once.
// - An expired draft stays 30 days more, as long as the office may still hold a decision made
//   before; a late decision is still applied. A rejection still waiting to be learned from goes then
//   too, learned or not.
// - What happens after approval that was running as the runner stopped is never started again: it
//   failed, and its owner checks before finishing the draft themselves.
// Never logged: a draft's text and recipient stay in these files.

import { randomUUID } from "node:crypto";
import path from "node:path";
import { EmployeeDraftSchema, type EmployeeDraft, type EmployeeDraftDecidedMessage, type EmployeeDraftDecisionAppliedMessage, type FileWhatWasLearnedRestsOn } from "@isoplan/protocol";
import { readJson, writeJson } from "./expert-state.js";

const DAY = 24 * 3600000;
/** How long a draft stays after it expired, and an answer after it was given: the office's window for a decision. */
export const KEPT_AFTER_MS = 30 * DAY;
/** Why what happens after approval failed when the runner stopped while it ran. */
export const STOPPED_AFTER_APPROVAL = "the runner stopped while it was being finished: check what was done before you finish it yourself";

/** An expert's answer to a run's question, with the files it cited: what teaching it rests on. */
export interface RunAnswer {
  question: string;
  answer: string;
  files: FileWhatWasLearnedRestsOn[];
}

/** What applying a decision answers the office. */
export type DecisionApplied = Pick<EmployeeDraftDecisionAppliedMessage, "refused">;

/** How what happens after approval stands for one approved draft. */
export type AfterApprovalState = "waiting" | "running" | "finished" | "failed";

export interface KeptDraft {
  draft: Omit<EmployeeDraft, "expiresAt" | "askedExperts">;
  run: string;
  leftAt: string;
  /** The run's answers by expert, for those whose answers cited a file: the draft's askedExperts. */
  answers: Record<string, RunAnswer[]>;
  /** Set as its run ends. */
  expiresAt?: string;
  ended?: true;
  heldBySecretCheck?: true;
  received?: "kept" | "record-gone" | "not-this-computer";
  decision?: { decision: EmployeeDraftDecidedMessage["decision"]; at: string; correction?: string; repeat?: true; teach?: string[]; edited?: { text: string; subject?: string } };
  answer?: DecisionApplied;
  /** For a rejection, or an approval after an edit: learned into the employee, and into each expert taught; the failed tries of each, by `employee` or the expert's key. */
  learning?: { employee: boolean; experts: string[]; tries: Record<string, number> };
  /** For an approval whose job says what happens after approval: its state, and the last state the office was sent. */
  afterApproval?: { state: AfterApprovalState; why?: string; sent?: AfterApprovalState };
}

export interface RejectedRecipient {
  /** The recipient's address, lowercased. */
  address: string;
  name?: string;
  organisation?: string;
  correction: string;
  draft: string;
  at: string;
  /** The runs that carried it in their prompt. */
  runs: string[];
}

export interface EmployeeDraftsHereOptions {
  dir: string;
  /** This runner's person, as the office names them. */
  account: () => { id: string; name: string };
  /** Whether its job says what happens after approval. */
  afterApproval: () => boolean;
  now?: () => number;
  log: (text: string) => void;
  /** A decision was recorded. */
  onDecided?: (d: KeptDraft) => void;
}

export interface EmployeeDraftsHere {
  load(): Promise<void>;
  /** `leave_draft`'s check and keep: the words its tool answers. `batch`: the run's most; `answers`: the run's answers so far. */
  leave(run: string, input: Record<string, unknown>, batch: number, answers: Record<string, RunAnswer[]>): Promise<string>;
  ofRun(run: string): KeptDraft[];
  /** The rejected recipients a run carries in its prompt, the run added to each. */
  carry(run: string): Promise<RejectedRecipient[]>;
  /** A run's end: what the check held, and when the rest expire. */
  endRun(run: string, o: { held: ReadonlySet<string>; expiresAt: string; outcome: "ran" | "failed" | "stopped" }): Promise<void>;
  /** Each run's drafts that wait for the office to have them. */
  toSend(): { run: string; drafts: EmployeeDraft[] }[];
  received(kept: readonly string[], refused: readonly { id: string; reason: "record-gone" | "not-this-computer" }[]): Promise<void>;
  decide(m: EmployeeDraftDecidedMessage): Promise<DecisionApplied>;
  /** Undecided, unexpired drafts that went to the office: what holds a run back. */
  waiting(): number;
  /** Forgets what is past keeping. */
  tidy(): Promise<void>;
  /** Rejections and approvals after an edit still to be learned from, oldest first. */
  toLearn(): KeptDraft[];
  /** `part` (`employee` or an expert's key) learned from them, or failed to; a part that failed twice is given up. */
  learned(ids: readonly string[], part: "employee" | string, ok: boolean): Promise<void>;
  /** Approved drafts whose after-approval waits to start, oldest first. */
  toFinish(): KeptDraft[];
  /** The draft's after-approval state now, and why it failed. */
  finishing(id: string, state: Exclude<AfterApprovalState, "waiting">, why?: string): Promise<void>;
  /** Each after-approval state the office wasn't sent yet; `again`, on a new connection: every one not finished or failed, too. */
  afterApprovalToSend(again: boolean): { draft: string; state: Exclude<AfterApprovalState, "waiting">; why?: string }[];
  /** The office was sent `state` of the draft's after-approval. */
  afterApprovalSent(id: string, state: AfterApprovalState): Promise<void>;
  written(): Promise<void>;
}

const addressOf = (address: string) => address.trim().toLowerCase();
const isWaiting = (d: KeptDraft, now: number) => !!d.ended && !d.heldBySecretCheck && !d.decision && (!d.expiresAt || Date.parse(d.expiresAt) > now);
const unended = (d: KeptDraft) => !d.ended;
const final = (s: AfterApprovalState | undefined) => s === "finished" || s === "failed";
// A decided draft stays while it waits to be learned from, or its after-approval's last state hasn't gone to the office.
const stillNeeded = (d: KeptDraft) => !!(d.learning && (!d.learning.employee || (d.decision?.teach ?? []).some((k) => !d.learning!.experts.includes(k)))) || !!(d.afterApproval && !(final(d.afterApproval.state) && d.afterApproval.sent === d.afterApproval.state));

export function createEmployeeDraftsHere(o: EmployeeDraftsHereOptions): EmployeeDraftsHere {
  const now = o.now ?? Date.now;
  const file = path.join(o.dir, "drafts-waiting.json");
  const rejectedFile = path.join(o.dir, "rejected-for-the-next-run.json");
  let drafts: KeptDraft[] = [];
  let answered: { id: string; answer: DecisionApplied; at: string }[] = [];
  let rejected: RejectedRecipient[] = [];
  let writing: Promise<void> = Promise.resolve();
  let deciding: Promise<unknown> = Promise.resolve();

  const save = () => {
    drafts = drafts.filter((d) => !d.decision || stillNeeded(d));
    const copy = structuredClone({ version: 1, drafts, answered });
    const r = structuredClone({ version: 1, recipients: rejected });
    writing = writing.then(() => writeJson(file, copy)).then(() => writeJson(rejectedFile, r)).catch((err: Error) => o.log(`couldn't write its drafts: ${err.message}`));
    return writing;
  };
  const iso = () => new Date(now()).toISOString();

  async function leave(run: string, input: Record<string, unknown>, batch: number, answers: Record<string, RunAnswer[]>): Promise<string> {
    const mine = drafts.filter((d) => d.run === run);
    if (mine.length >= batch) return `This run's ${batch} drafts are left: end the run now.`;
    const to = input.to && typeof input.to === "object" ? (input.to as Record<string, unknown>) : undefined;
    const id = randomUUID();
    const candidate = { id, text: input.text, ...(input.subject !== undefined && { subject: input.subject }), ...(to && { to }), askedExperts: [], expiresAt: iso() };
    const parsed = EmployeeDraftSchema.safeParse(candidate);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return `That draft wasn't left: its ${issue.path.join(".") || "draft"} ${issue.message}. Fix it and leave it again.`;
    }
    const draft = parsed.data;
    let afterACorrection = false;
    if (draft.to) {
      const address = addressOf(draft.to.address);
      if (drafts.some((d) => d.draft.to && addressOf(d.draft.to.address) === address && (unended(d) || isWaiting(d, now())))) return `A draft to ${draft.to.address} waits for your owner already: pick another.`;
      const carried = rejected.find((r) => r.address === address);
      if (carried) {
        afterACorrection = true;
        rejected = rejected.filter((r) => r !== carried);
      }
    }
    // Only the experts whose answers in this run cited a file can be taught from it.
    const cited = Object.fromEntries(Object.entries(answers).filter(([, list]) => list.some((a) => a.files.length)));
    const kept: KeptDraft = { draft: { id, text: draft.text, ...(draft.subject && { subject: draft.subject }), ...(draft.to && { to: draft.to }), ...(afterACorrection && { afterACorrection: true as const }) }, run, leftAt: iso(), answers: cited };
    drafts.push(kept);
    await save();
    return `Left draft ${mine.length + 1} of ${batch}.`;
  }

  const sendable = (d: KeptDraft): EmployeeDraft => ({ ...d.draft, askedExperts: Object.keys(d.answers).sort(), expiresAt: d.expiresAt! });

  async function decideNow(m: EmployeeDraftDecidedMessage): Promise<DecisionApplied> {
    if (m.by.id !== o.account().id) return { refused: "not-yours" };
    const done = answered.find((a) => a.id === m.draft);
    const d = drafts.find((x) => x.draft.id === m.draft);
    if (d?.answer) return d.answer;
    if (!d) return done?.answer ?? { refused: "unknown-draft" };
    // An edit that changed nothing is an approval as the run left it.
    const edited = m.decision === "approved" && m.edited && (m.edited.text !== d.draft.text || (m.edited.subject ?? "") !== (d.draft.subject ?? "")) ? { text: m.edited.text, ...(m.edited.subject && { subject: m.edited.subject }) } : null;
    d.decision = { decision: m.decision, at: m.at, ...(edited && { edited }), ...(m.decision === "rejected" && { correction: m.correction, ...(m.repeat && { repeat: true as const }), teach: [...m.teach].filter((k) => Object.hasOwn(d.answers, k)) }) };
    if (m.decision === "rejected" && d.draft.to) rejected.push({ address: addressOf(d.draft.to.address), ...(d.draft.to.name && { name: d.draft.to.name }), ...(d.draft.to.organisation && { organisation: d.draft.to.organisation }), correction: m.correction, draft: d.draft.id, at: m.at, runs: [] });
    if (m.decision === "rejected" || edited) d.learning = { employee: false, experts: [], tries: {} };
    if (m.decision === "approved" && o.afterApproval()) d.afterApproval = { state: "waiting" };
    d.answer = {};
    answered.push({ id: d.draft.id, answer: d.answer, at: iso() });
    await save();
    o.onDecided?.(d);
    return d.answer;
  }

  // One at a time: the second of the same decision finds it applied.
  const decide = (m: EmployeeDraftDecidedMessage): Promise<DecisionApplied> => {
    const next = deciding.then(() => decideNow(m));
    deciding = next.catch(() => {});
    return next;
  };

  return {
    async load() {
      const read = (await readJson(file)) as { version?: unknown; drafts?: unknown; answered?: unknown } | null;
      if (read?.version === 1 && Array.isArray(read.drafts)) drafts = read.drafts as KeptDraft[];
      if (read?.version === 1 && Array.isArray(read.answered)) answered = read.answered as typeof answered;
      const r = (await readJson(rejectedFile)) as { version?: unknown; recipients?: unknown } | null;
      if (r?.version === 1 && Array.isArray(r.recipients)) rejected = r.recipients as RejectedRecipient[];
      // What was running as the runner stopped is never started again.
      let stopped = false;
      for (const d of drafts) if (d.afterApproval?.state === "running") ((d.afterApproval = { ...d.afterApproval, state: "failed", why: STOPPED_AFTER_APPROVAL }), (stopped = true));
      if (stopped) await save();
    },
    leave,
    ofRun: (run) => drafts.filter((d) => d.run === run),
    async carry(run) {
      for (const r of rejected) if (!r.runs.includes(run)) r.runs.push(run);
      await save();
      return rejected.map((r) => ({ ...r }));
    },
    async endRun(run, e) {
      for (const d of drafts.filter((x) => x.run === run && !x.ended)) {
        d.ended = true;
        d.expiresAt = e.expiresAt;
        if (e.held.has(d.draft.id)) d.heldBySecretCheck = true;
      }
      // A run that failed keeps what it carried for its try again; one that ran or stopped lets go of the rest.
      if (e.outcome !== "failed") rejected = rejected.filter((r) => !r.runs.includes(run));
      // A held draft never leaves, and its words don't stay: it is gone.
      drafts = drafts.filter((d) => !(d.run === run && d.heldBySecretCheck));
      await save();
    },
    toSend() {
      const byRun = new Map<string, EmployeeDraft[]>();
      for (const d of drafts) if (d.ended && !d.received && !d.decision && !d.heldBySecretCheck) byRun.set(d.run, [...(byRun.get(d.run) ?? []), sendable(d)]);
      return [...byRun].map(([run, list]) => ({ run, drafts: list }));
    },
    async received(kept, refused) {
      for (const d of drafts) {
        if (kept.includes(d.draft.id)) d.received = "kept";
        const r = refused.find((x) => x.id === d.draft.id);
        if (r) d.received = r.reason;
      }
      await save();
    },
    decide,
    waiting: () => drafts.filter((d) => isWaiting(d, now())).length,
    async tidy() {
      const t = now();
      drafts = drafts.filter((d) => !(d.expiresAt && Date.parse(d.expiresAt) + KEPT_AFTER_MS < t));
      answered = answered.filter((a) => Date.parse(a.at) + KEPT_AFTER_MS > t);
      await save();
    },
    toLearn: () => drafts.filter((d) => d.learning && (!d.learning.employee || (d.decision?.teach ?? []).some((k) => !d.learning!.experts.includes(k)))),
    async learned(ids, part, ok) {
      for (const d of drafts) {
        if (!ids.includes(d.draft.id) || !d.learning) continue;
        const tries = ok ? 0 : (d.learning.tries[part] = (d.learning.tries[part] ?? 0) + 1);
        // A part that failed twice is given up: for the employee, the next run's prompt still carries a rejection's words.
        if (ok || tries >= 2) {
          if (part === "employee") d.learning.employee = true;
          else if (!d.learning.experts.includes(part)) d.learning.experts.push(part);
        }
      }
      await save();
    },
    toFinish: () => drafts.filter((d) => d.afterApproval?.state === "waiting"),
    async finishing(id, state, why) {
      const d = drafts.find((x) => x.draft.id === id);
      if (!d?.afterApproval) return;
      d.afterApproval = { state, ...(why && { why }), ...(d.afterApproval.sent && { sent: d.afterApproval.sent }) };
      await save();
    },
    afterApprovalToSend: (again) =>
      drafts.flatMap((d) => {
        const a = d.afterApproval;
        if (!a || a.state === "waiting" || (a.sent === a.state && !(again && !final(a.state)))) return [];
        return [{ draft: d.draft.id, state: a.state, ...(a.why && { why: a.why }) }];
      }),
    async afterApprovalSent(id, state) {
      const d = drafts.find((x) => x.draft.id === id);
      if (!d?.afterApproval || d.afterApproval.state !== state) return;
      d.afterApproval.sent = state;
      await save();
    },
    written: () => writing,
  };
}
