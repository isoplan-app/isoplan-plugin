import { z } from "zod";
import { FILE_KEY_LENGTH } from "./facts.js";

// Two agents that changed the same lines of a file agree on them, pushed or not (isoplan-app#490, ADR
// 0014). As it sends a conflict note, the office server opens a conflict between two sessions about one
// file. Their computers' Isoplan apps compare the two changes. Where git couldn't merge them, the two
// agents agree on the lines, through the office, which keeps the rules and can read none of it:
// versions, commits and lines reach it as keyed hashes (ADR 0018) and line numbers, words and lines sealed.
//
// With Kim's edit the later one, and Sam's the one before it:
// 1. The office sends Kim's session `conflict` with `between`. Once her file is written, her app sends
//    `conflict-check`, which the office passes on to Sam's session.
// 2. Sam's app answers `conflict-checked`, which the office passes on to Kim's. On `same`, `clean` and
//    `cannot-tell` the conflict is over, and Kim's agent has the note. On `touches` her app has git merge
//    the two, and gives its agent what conflicts.
// 3. Kim's agent changes its file and proposes those lines: `conflict-outcome` `propose`, round 1. The
//    office answers `conflict-outcome-answer`, and tells Sam's session `conflict-told`, `proposed`.
// 4. Sam's agent puts the lines in its own file and sends `agree`, or proposes others (round 2).
//    Either side may send `leave-to-people` at any time: both are told `for-people`, and it is over.
// 5. After an agree the office tells Kim's session `agreed`, and her app says with
//    `conflict-told-shown` what her file `holds` there now. Sam's said so with its agree. Until the last
//    each said since then is the same hash, an app says it again each time those lines change, and her
//    agent may put the agreed lines back or propose others.
// 6. Then the office has the two files compared as a whole once more, since the rest of them went on
//    changing: it sends one session `conflict-compare`, whose app sends a check as in step 1. On `same` or
//    `clean` both are told `resolved`. Otherwise they are told `opened-again`, and it is over: the later
//    side is sent a new `conflict`, for what doesn't fit together now.
//
// Who is sent what. A session sends these only on a connection whose `welcome` said
// `agreesOnConflicts`, and the office only to a session whose fact, or a computer whose hello, says it: an
// older office closes a connection on a message it can't read. When either side doesn't say it, or is
// offline, the note has no `between`, and all is as before these messages.
//
// - Both edit at once: each is sent a `conflict` with the same id, and either app may ask, answer, or both.
// - Both propose at once: the first to arrive stands. The other is refused, with that one to answer.
// - In turn: while a proposal waits, only the other side may propose; once it is agreed to, either may. A
//   proposal past the last round isn't taken: its words are what the two people read, and the conflict is
//   `for-people`.
// - The answer to a check comes too late, or never: Kim's agent has had the note alone. `touches` after
//   that is a second note. The office answers `cannot-tell` itself for a side it can't reach.
// - Nobody answers in time: the side that waits is told `no-answer`. The proposal stands, so a later answer
//   still counts. An agent stopped with Esc is one of these, until its person's next prompt.
// - A window is closed, but its computer's app is connected (`closed`): a check, and `agreed`, go to the
//   app on its computer's own connection, and it answers from the session's folder. That is why they name
//   their session. Nothing else goes there: a proposal waits for the session to be opened again. One
//   that was closed from the start gets none: the first proposal ends the conflict `for-people`, and only
//   the later side is told.
// - A connection drops: once it is back the office tells the session each of its conflicts that hasn't
//   ended, as it stands, marked `shownBefore` when the session acked it, so an app that restarted can go
//   on; and sends `conflict` again when no check came, or when lines touch and nothing was proposed since,
//   then marked `again` for the app that still knows. The app sends again a check, or an outcome under
//   its `key`, that has no answer yet, and its last outcome when it waits for the other side.
// - A message comes twice: the same `key` gets the same answer, and a `conflict-told` is known by its
//   conflict and `revision`. It is sent every few minutes until it is acked.
// - The office restarted: it has forgotten its conflicts. It answers a check `cannot-tell` and an outcome
//   `unknown-conflict`, and the app goes on as after a note alone.
// - A third agent edits the file meanwhile: it gets the note alone. Once the conflict is over, one is opened
//   between it and the last to edit, by a `conflict` whose `between` says `shownBefore`: its agent hears no
//   more unless lines touch. An edit after a comparison, or after `resolved`, is compared again in the same
//   way, and once the two have agreed again, the next one with `noMoreRounds`.
// - A file changes after it was compared and no edit says so, as when a formatter runs or an edit is
//   approved late: its session's app says `conflict-changed`, and the two are compared again. When that
//   happens before the answer is there, the app that asked sends its check again, under the same id.
// - Two offices that both have the repo each open one: the later side's app goes on with one, and ends the
//   other with a `cannot-tell` of its own. It does that too for two sessions in one folder, which share the
//   file, and when git finds no conflict in the lines it was given.
//
// Messages carry these, so this module imports nothing that imports messages.ts.

const Version = z.literal(1);
const SessionId = z.string().min(1).max(200);
/** The id of the tool call a message was sent by: sent again under it, it is the same message. */
const Key = z.string().min(1).max(200);
const Revision = z.number().int().positive();
const Round = z.number().int().nonnegative();

// The bounds of what an app sends. The office closes a session's connection on a message past them, so an
// app that has more to send says `cannot-tell` instead.

/** The most earlier versions of a file in one check. */
export const MAX_CONFLICT_VERSIONS = 10;
/** The most changed places against one of them. */
export const MAX_CONFLICT_CHANGES = 200;
/** The most commits that changed the file named one by one in a check. */
export const MAX_CONFLICT_COMMITS = 50;
/** The most places one sealed text has lines for. */
export const MAX_CONFLICT_PLACES = 50;
/** The most that is sealed into one text, in bytes of its JSON as UTF-8. What agents are shown is shorter: that limit is the plugin's own. */
export const MAX_CONFLICT_UNSEALED_BYTES = 32 * 1024;
/** The longest title: one to four plain words, as `conflict_resolved` takes. */
export const MAX_CONFLICT_TITLE_LENGTH = 40;
/** The longest summary for people (ADR 0017): one short sentence, as `conflict_resolved` takes. */
export const MAX_CONFLICT_SUMMARY_LENGTH = 120;
/** The longest why: a few sentences, never a document. */
export const MAX_CONFLICT_WHY_LENGTH = 1_500;

// The nonce before what AES-256-GCM makes, and its tag after.
const SEAL_BYTES = 12 + 16;
const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;

/** A conflict's id, which the office server makes: `cf-` and random hex. One opened again is a new one. */
export const ConflictIdSchema = z.string().max(64).regex(/^cf-[0-9a-f]+$/, "cf- and lower-case hex");

/**
 * What a file or some of its lines hold, or a commit, so two clones can tell that theirs are the same and
 * the office learns none of it: the first FILE_KEY_LENGTH hex characters, lower case, of HMAC-SHA256.
 *
 * With the repo's secret as the key, what is hashed is: of a version of the file, git's id for its
 * contents; of the file as it is `now`, its mode in git, a space and that id; of a commit, its SHA, a space
 * and the file's path from its repo's top, as git spells it; and of several commits at once, their SHAs,
 * sorted, joined by line feeds. The repo's secret is the SHA-256, in lower-case hex, of the repo's root
 * commit as git stores it (`git cat-file commit`), the root commit being the one a file's key goes by
 * (FileFactSchema). Every clone has it, and no message carries it. That commit's SHA, which keys a file's
 * key, wouldn't do here: an office may know it, since a handover of a repo with one commit names it.
 *
 * Lines are hashed as conflictLinesText has them, with the version's secret as the key: that of the version
 * they are for, in lower-case hex, HMAC-SHA256 of its contents as git stores them, with the repo's
 * secret as the key. The repo's own wouldn't do. Whoever runs an office may guess a root commit, when it is
 * the first thing a common tool or a tutorial makes, and see by a file's key that they did; few lines are
 * long enough that they couldn't be guessed after that. They would have to know the whole file too.
 */
export const ConflictHashSchema = z.string().regex(new RegExp(`^[0-9a-f]{${FILE_KEY_LENGTH}}$`), `${FILE_KEY_LENGTH} lower-case hex characters`);

/**
 * Words and lines from one app to the other, which only a computer with a clone of the repo can open:
 * JSON (ConflictLinesSchema, ConflictProposalSchema or ConflictLeftToPeopleSchema), secret-checked
 * first, in AES-256-GCM. As base64: a fresh 12-byte nonce, the ciphertext, the 16-byte tag. The key is 32
 * bytes of HKDF-SHA256, from the secret of a version of the file that both sides have (ConflictHashSchema),
 * the conflict's id as the salt and `isoplan-conflict` as the info. Its additional data is
 * conflictSealedWith. `version`, beside it in each message, is that version's hash, so an app that
 * restarted knows which it is.
 */
export const ConflictSealedSchema = z.base64().min(base64Length(SEAL_BYTES)).max(base64Length(SEAL_BYTES + MAX_CONFLICT_UNSEALED_BYTES));

const SEALED_FOR = "a sealed text, and only that, names the version its key is made from";

// ── What is sealed ────────────────────────────────────────────────────────────────────────────────

const Place = { from: z.number().int().nonnegative(), count: z.number().int().nonnegative() };

/**
 * One place in a file, by its lines in an earlier version, as `git diff -U0` counts them there: `count`
 * lines from line `from`, or with no lines, right after line `from`. `lines`: what is there instead,
 * as git would store it, each line with its own line ending.
 */
export const ConflictPlaceSchema = z.object({ ...Place, lines: z.string().max(MAX_CONFLICT_UNSEALED_BYTES) });

// The other side puts them into its own copy of that version, so out of order they'd make another file.
const Places = z
  .array(ConflictPlaceSchema)
  .min(1)
  .max(MAX_CONFLICT_PLACES)
  .superRefine((places, context) => {
    for (const [n, place] of places.entries()) {
      const before = places[n - 1];
      if (before && (place.from <= before.from || place.from < before.from + before.count)) context.addIssue({ code: "custom", path: [n, "from"], message: "after the place before it" });
    }
  });

const Lines = { version: ConflictHashSchema, places: Places };
const ForPeople = {
  title: z.string().trim().min(1).max(MAX_CONFLICT_TITLE_LENGTH),
  summary: z.string().trim().min(1).max(MAX_CONFLICT_SUMMARY_LENGTH),
  severity: z.enum(["low", "medium", "high"]),
};
const Why = z.string().trim().min(1).max(MAX_CONFLICT_WHY_LENGTH);

/** What `touches` seals: the lines this side has where the two changes touch, against `version`, one that both sides have. */
export const ConflictLinesSchema = z.object(Lines);

/** What a proposal seals: the lines the file should have at those places, and why, for the other agent; and a title, a summary and how serious it was, for both people. */
export const ConflictProposalSchema = z.object({ ...Lines, ...ForPeople, why: Why });

/** What is sealed when an agent leaves it to the two people. `why` is for the other agent. */
export const ConflictLeftToPeopleSchema = z.object({ ...ForPeople, why: Why.optional() });

/** The text whose hash says what a file holds at some places (`holds`): the same for two files only when they have the same lines there. */
export const conflictLinesText = ({ version, places }: Pick<ConflictLines, "version" | "places">): string => JSON.stringify([version, ...places.map((place) => [place.from, place.count, place.lines])]);

/**
 * What a sealed text is bound to, as its additional data, so the office can't pass it on as anything
 * else: the conflict, the session that sealed it, the round, and what it is. `lines` are those of a
 * `conflict-checked`, whose round is 0.
 */
export const conflictSealedWith = ({ id, by, round, what }: { id: ConflictId; by: string; round: number; what: "lines" | "propose" | "leave-to-people" }): string => JSON.stringify(["isoplan-conflict", id, by, round, what]);

// ── The conflict, as a session is told of it ──────────────────────────────────────────────────────

/**
 * The other side of a conflict. `person`: whose session it is; `title`, the session's own; `own`: it is
 * a session of the same person's. `closed`: its window is closed, and its computer's app is
 * connected. The office's own words have no bounds, as a note has none, so none is lost to a long name.
 */
export const ConflictOtherSideSchema = z.object({
  session: SessionId,
  person: z.string().min(1),
  title: z.string().min(1).optional(),
  own: z.literal(true).optional(),
  closed: z.literal(true).optional(),
});

/**
 * In a `conflict` note (messages.ts), for its `agent`: the office opened a conflict with this other
 * side, which `conflict-check` begins. `shownBefore`: the agent has had a note of this change, so it
 * is given this one only if lines touch. `noMoreRounds`: the two agreed on this file before and it has
 * changed again too often, so its agent can only leave it to the people. `again`: its lines were found to
 * touch and this session has connected again, so an app that knows of it leaves it at that.
 */
export const ConflictBetweenSchema = ConflictOtherSideSchema.extend({
  id: ConflictIdSchema,
  shownBefore: z.literal(true).optional(),
  noMoreRounds: z.literal(true).optional(),
  again: z.literal(true).optional(),
});

/** What an agent does about a conflict: proposes the lines its own file now has, agrees to the other's proposal, or leaves it to the two people. */
export const ConflictOutcomeSchema = z.enum(["propose", "agree", "leave-to-people"]);

/**
 * Where a conflict stands. `proposed`: the proposal waits for the side that didn't make it. `agreed`: that
 * side agreed, and whether both files hold the lines, and git can merge the rest of them, isn't known yet.
 * `resolved`: they do, and it can. `opened-again`: they do, and it can't, or can't be told to: this one
 * is over, nobody is shown anything of that, and another takes its place. `for-people`: it is left to the
 * two people, by one of the agents, after the last round, or since the other side's window is `closed`.
 * `no-answer`: only for the side that waits, when the other didn't answer in time, or after an agree
 * didn't have the lines.
 */
export const ConflictStateSchema = z.enum(["proposed", "agreed", "resolved", "opened-again", "for-people", "no-answer"]);

/** Whether it is over: nothing more is taken for it, and the file is free for another. */
export const conflictHasEnded = (state: ConflictState): boolean => state === "resolved" || state === "opened-again" || state === "for-people";

/**
 * A conflict as it stands, for one of its two sessions. It holds everything, so an app that restarted
 * needs nothing from before it. `session` and `agent`: that session, and its agent whose edit it is
 * about; `fileKey`: the file's key; `with`: the other side. `revision` goes up each time what this
 * session is told changes, so each side has its own: a `no-answer` is news only to the one that waits.
 * `round`: how many proposals were taken. `said`: the proposal that stands or was agreed to, or, once it
 * is `for-people`, the words of the one that left it there, or of the last proposal; `by` is the session
 * that sealed it, which may be this one. `noMoreRounds`: no further proposal is taken, so this one is
 * agreed to or left to the people.
 */
export const ConflictStandingSchema = z.object({
  id: ConflictIdSchema,
  session: SessionId,
  agent: z.string().min(1),
  fileKey: ConflictHashSchema,
  with: ConflictOtherSideSchema,
  revision: Revision,
  state: ConflictStateSchema,
  round: Round,
  said: z.object({ by: SessionId, round: Round, outcome: ConflictOutcomeSchema.exclude(["agree"]), sealed: ConflictSealedSchema, version: ConflictHashSchema }),
  noMoreRounds: z.literal(true).optional(),
});

// ── From an app, for one of its sessions ──────────────────────────────────────────────────────────

/**
 * The file as the later side has it, in numbers: `now`, the hash of the whole of it; and for some earlier
 * versions, newest first, the places it changed since, as `git diff -U0` gives them, with the hash of the
 * lines each `holds` now (that one place's). Git's merges compare two files one way
 * today (`histogram`) and did it another before (`myers`): a place that only one of them finds is there
 * too, so places may lie over one another. The same place with the same hash on both sides is one change that git merges.
 *
 * `history`: which commits of its branch changed the file, so the other side knows which version git would
 * merge the two from. The newest version both have needn't be it: a cherry-pick gives two branches the
 * same one by two commits, and git goes by the commits they share. `commits`: those whose file isn't what
 * every parent of theirs has, merges too, the newest first and each before its parents. `older`, when more
 * of them are left than fit: one hash of all the rest, which the other side compares with its own. Without
 * a history the answer is never `clean` or `touches`. Answered `conflict-checked`.
 */
export const ConflictCheckMessageSchema = z.object({
  type: z.literal("conflict-check"),
  v: Version,
  id: ConflictIdSchema,
  now: ConflictHashSchema,
  versions: z.array(z.object({ version: ConflictHashSchema, changed: z.array(z.object({ ...Place, holds: ConflictHashSchema })).max(MAX_CONFLICT_CHANGES) })).max(MAX_CONFLICT_VERSIONS),
  history: z.object({ commits: z.array(ConflictHashSchema).max(MAX_CONFLICT_COMMITS), older: ConflictHashSchema.optional() }).optional(),
});

/**
 * How the two changes compare, from the app of `session`, whose file it compared: `same`, both files are
 * the same now; `clean`, git can merge them, from the version it would take; `touches`, with its lines
 * where it can't; `cannot-tell`, anything in doubt. Anything but `touches` ends the conflict, until the
 * same id is checked again; of one that is `agreed`, step 6 above says what comes of it. The office
 * passes it on to the other side when that one asked, or answers the one that asked `cannot-tell` itself,
 * naming that one's own `session`. A side that asked may send one of itself, which is only ever
 * `cannot-tell`: it has the other's lines only where the two touch, and `clean` takes them all.
 */
export const ConflictCheckedMessageSchema = z
  .object({
    type: z.literal("conflict-checked"),
    v: Version,
    id: ConflictIdSchema,
    session: SessionId,
    result: z.enum(["same", "clean", "touches", "cannot-tell"]),
    sealed: ConflictSealedSchema.optional(),
    version: ConflictHashSchema.optional(),
  })
  .superRefine((m, context) => {
    if ((m.result === "touches") !== (m.sealed !== undefined)) context.addIssue({ code: "custom", path: ["sealed"], message: "touches, and only it, has lines" });
    if ((m.sealed !== undefined) !== (m.version !== undefined)) context.addIssue({ code: "custom", path: ["version"], message: SEALED_FOR });
  });

/**
 * What a session's agent does about the conflict. `round`: conflictOutcomeRound. `holds`: the hash of the
 * lines its own file has at the proposal's places, which a proposal and an agree both give: the office
 * takes an agree only with the proposal's own. Answered `conflict-outcome-answer`.
 */
export const ConflictOutcomeMessageSchema = z
  .object({
    type: z.literal("conflict-outcome"),
    v: Version,
    id: ConflictIdSchema,
    key: Key,
    round: Round,
    outcome: ConflictOutcomeSchema,
    holds: ConflictHashSchema.optional(),
    sealed: ConflictSealedSchema.optional(),
    version: ConflictHashSchema.optional(),
  })
  .superRefine((m, context) => {
    if ((m.sealed !== undefined) !== (m.version !== undefined)) context.addIssue({ code: "custom", path: ["version"], message: SEALED_FOR });
    if (m.outcome !== "leave-to-people" && m.holds === undefined) context.addIssue({ code: "custom", path: ["holds"], message: `a session that sends ${m.outcome} has the lines in its own file` });
    if (m.outcome !== "leave-to-people" && m.round === 0) context.addIssue({ code: "custom", path: ["round"], message: "the first proposal is round 1" });
    if (m.outcome !== "agree" && m.sealed === undefined) context.addIssue({ code: "custom", path: ["sealed"], message: `${m.outcome} says something to the other side` });
  });

/** The round an outcome names, when `made` proposals were made as far as its sender knows: a proposal's own number, and of any other the proposal's it answers. Two sides that both propose at once name the same one. */
export const conflictOutcomeRound = (outcome: ConflictOutcome, made: number): number => (outcome === "propose" ? made + 1 : made);

/**
 * `session` has taken in what it was told at `revision`: its agent or its person was shown what there was
 * to show, or its app answered. The office stops sending that one. `holds`, when it is `agreed`: the
 * hash of the lines its file has now at the places agreed on, sent again each time it changes.
 */
export const ConflictToldShownMessageSchema = z.object({
  type: z.literal("conflict-told-shown"),
  v: Version,
  id: ConflictIdSchema,
  session: SessionId,
  revision: Revision,
  holds: ConflictHashSchema.optional(),
});

/**
 * The file isn't as it was when the comparison under this id read it, or when that conflict was resolved,
 * and `session` made no edit that says so. Sent once for an id by an app whose session is open, for about
 * as long as the office counts an edit as recent. Not answered: the office opens another when it is time to.
 */
export const ConflictChangedMessageSchema = z.object({ type: z.literal("conflict-changed"), v: Version, id: ConflictIdSchema, session: SessionId });

// ── From the office, to a session, or to its computer while it is closed ──────────────────────────

/**
 * The later side's check, passed on: `session` is the one it is for, `agent` its agent that edited the file
 * with this key. `agreed`: both files hold the lines agreed on, so what is asked is whether the whole of
 * them fits together. The two agents' own changes needn't be in it any more: the lines may be the old ones.
 */
export const ConflictCheckPassedOnMessageSchema = ConflictCheckMessageSchema.extend({ session: SessionId, agent: z.string().min(1), fileKey: ConflictHashSchema, agreed: z.literal(true).optional() });

/**
 * Both files hold the lines agreed on, as far as their apps said: `session`'s app sends a `conflict-check`
 * under this id, or, when it can't, a `conflict-checked` of its own that says `cannot-tell`. What came of it
 * is told with `conflict-told`. Asked again after a while when nothing came.
 */
export const ConflictCompareMessageSchema = z.object({ type: z.literal("conflict-compare"), v: Version, id: ConflictIdSchema, session: SessionId });

/** The conflict, as it stands. Acked with `conflict-told-shown`. `shownBefore`: the session acked this revision, so its app keeps it, and shows nothing. */
export const ConflictToldMessageSchema = z.object({
  type: z.literal("conflict-told"),
  v: Version,
  conflict: ConflictStandingSchema,
  shownBefore: z.literal(true).optional(),
});

/**
 * The answer to the outcome with this `key`, with the conflict as it stands after it: its sender isn't
 * told that one again. Refused, `instead` says in one or two plain sentences what its agent does, and
 * `code` why, which may be one this version doesn't know. Two codes are part of this contract, since an app
 * goes by them: `unknown-conflict`, the office doesn't have it (any more), so the app forgets it; and
 * `already-proposed`, the other side's proposal of this round came first, and is the one in `conflict`.
 */
export const ConflictOutcomeAnswerMessageSchema = z
  .object({
    type: z.literal("conflict-outcome-answer"),
    v: Version,
    id: ConflictIdSchema,
    key: Key,
    ok: z.boolean(),
    conflict: ConflictStandingSchema.optional(),
    code: z.string().min(1).optional(),
    instead: z.string().min(1).optional(),
  })
  .superRefine((m, context) => {
    if (m.ok === (m.instead !== undefined)) context.addIssue({ code: "custom", path: ["instead"], message: "a refusal, and only it, says what to do instead" });
  });

export type ConflictId = z.infer<typeof ConflictIdSchema>;
export type ConflictPlace = z.infer<typeof ConflictPlaceSchema>;
export type ConflictLines = z.infer<typeof ConflictLinesSchema>;
export type ConflictProposal = z.infer<typeof ConflictProposalSchema>;
export type ConflictLeftToPeople = z.infer<typeof ConflictLeftToPeopleSchema>;
export type ConflictOtherSide = z.infer<typeof ConflictOtherSideSchema>;
export type ConflictBetween = z.infer<typeof ConflictBetweenSchema>;
export type ConflictOutcome = z.infer<typeof ConflictOutcomeSchema>;
export type ConflictState = z.infer<typeof ConflictStateSchema>;
export type ConflictStanding = z.infer<typeof ConflictStandingSchema>;
export type ConflictCheckMessage = z.infer<typeof ConflictCheckMessageSchema>;
export type ConflictCheckedMessage = z.infer<typeof ConflictCheckedMessageSchema>;
export type ConflictOutcomeMessage = z.infer<typeof ConflictOutcomeMessageSchema>;
export type ConflictToldShownMessage = z.infer<typeof ConflictToldShownMessageSchema>;
export type ConflictChangedMessage = z.infer<typeof ConflictChangedMessageSchema>;
export type ConflictCompareMessage = z.infer<typeof ConflictCompareMessageSchema>;
export type ConflictCheckPassedOnMessage = z.infer<typeof ConflictCheckPassedOnMessageSchema>;
export type ConflictToldMessage = z.infer<typeof ConflictToldMessageSchema>;
export type ConflictOutcomeAnswerMessage = z.infer<typeof ConflictOutcomeAnswerMessageSchema>;
