import { z } from "zod";
import { bareId } from "./session-id.js";

// Multiplayer sessions (isoplan-app#530, ADR 0014): a session more than one person takes part in, each
// through a session of their own. The first use of it: the owner of a session invites a colleague, whose
// own session, on their own computer, reads the work and the code and passes the colleague's points to
// the owner's session. The office server keeps the records, keyed on the owner's session, enforces the
// rules, and passes the words between the two; nobody else is ever sent any of them.
//
// - A session says it can take part with `multiplayer` in its session fact, and a runner that it can
//   start a colleague's session, and show its person's invitations, with `multiplayer` in its hello.
// - The server speaks first: it sends each session that said so `multiplayer-state`, and each such
//   runner `multiplayer-invitations`, once it is let in, even with nothing in them. A session or runner
//   sends no message of this module on a connection of its session or computer to a server that never sent
//   it one, since an older server closes a session's connection on a message it can't read.
// - Both of those hold everything as it stands, so each replaces the one before it.
// - A point is sent again until the session it is for acks it (`multiplayer-point-shown`), so the same
//   one may come more than once.
// - Either session can run in Claude Code or in Codex (isoplan-app#490), and nothing here differs by it but how
//   a colleague's begins. Isoplan opens a Claude Code session for them (a drive `start`). Nobody starts
//   a Codex session from the floor (ADR 0019), so they join in one they have open: a runner says it can
//   with `multiplayerInCodex` in its hello, a server that it takes that with `joinsFromSession`, and an
//   accept with `session` is answered `multiplayer-joined`.
//
// Messages carry these, so this module imports nothing that imports messages.ts.

const Version = z.literal(1);
const SessionId = z.string().min(1).max(200);
const Time = z.iso.datetime({ offset: true });

/** The longest thing the owner says they want a view on. */
export const MAX_MULTIPLAYER_VIEW_LENGTH = 500;
/** The longest title of a multiplayer session: one to four plain words, as a handover's. */
export const MAX_MULTIPLAYER_TITLE_LENGTH = 40;
/** The longest summary for people (ADR 0017): one or two short sentences. */
export const MAX_MULTIPLAYER_SUMMARY_LENGTH = 300;
/** The longest brief the owner's agent writes for the colleague's session: short pointers, never a full account. */
export const MAX_MULTIPLAYER_BRIEF_LENGTH = 8_000;
/** The longest point, reason, proof, or words of an outcome: a few sentences, never a document. */
export const MAX_MULTIPLAYER_WORDS_LENGTH = 1_500;
/** The most replacements an owner is asked to choose between. */
export const MAX_MULTIPLAYER_CHOICES = 4;
/** The longest name of one of them, and the longest sentence saying what it is. */
export const MAX_MULTIPLAYER_CHOICE_LABEL_LENGTH = 100;
export const MAX_MULTIPLAYER_CHOICE_DESCRIPTION_LENGTH = 500;
/** The longest one message of the conversation passed on: the owner's computer cuts a longer one and marks it `cut`. */
export const MAX_MULTIPLAYER_SAID_LENGTH = 8_000;
/** The most messages of the conversation in one `multiplayer-said`; a sender also keeps their texts together under MAX_MULTIPLAYER_SAID_TOTAL. */
export const MAX_MULTIPLAYER_SAID = 50;
export const MAX_MULTIPLAYER_SAID_TOTAL = 100_000;
/** The longest problem of a `multiplayer-joined`: one plain sentence, with room for a person's name. */
export const MAX_MULTIPLAYER_PROBLEM_LENGTH = 500;
/** The most multiplayer sessions one session takes part in at once, and the most invitations a runner is told of. */
export const MAX_MULTIPLAYER_SESSIONS = 20;

const Words = z.string().trim().min(1).max(MAX_MULTIPLAYER_WORDS_LENGTH);
const Title = z.string().trim().min(1).max(MAX_MULTIPLAYER_TITLE_LENGTH);
const Summary = z.string().trim().min(1).max(MAX_MULTIPLAYER_SUMMARY_LENGTH);
const Brief = z.string().trim().min(1).max(MAX_MULTIPLAYER_BRIEF_LENGTH);
const View = z.string().trim().min(1).max(MAX_MULTIPLAYER_VIEW_LENGTH);
const PersonName = z.string().min(1).max(200);
/** The id of the tool call a message was sent by: sent again under it, it is the same message. */
const Key = z.string().min(1).max(200);

/** A multiplayer session's id, which the office server makes: `mp-` and hex. */
export const MultiplayerIdSchema = z.string().max(64).regex(/^mp-[0-9a-f]+$/, "mp- and lower-case hex");
/** A point's id, which the office server makes: `mpp-` and hex. */
export const MultiplayerPointIdSchema = z.string().max(64).regex(/^mpp-[0-9a-f]+$/, "mpp- and lower-case hex");

/**
 * What a colleague's point asks of the owner's agent.
 * `heads-up`, "Be aware of this": something to take into account.
 * `blocker`, "You can't do that, because...": the reason can be checked, in the code or by running it.
 * `different-approach`, "I'd do it differently": the owner chooses, and nothing changes until they do.
 * `question`: the owner's agent answers, or asks the owner.
 */
export const MultiplayerPointKindSchema = z.enum(["heads-up", "blocker", "different-approach", "question"]);

/**
 * Where a point stands. `sent`: the owner's agent hasn't given it an outcome. `used`: it was taken into
 * account, or its reason was proven, or the owner chose it. `turned-down`: with why. `waiting-for-owner`:
 * the owner is choosing, or being asked. `answered`: a question's answer. `closed`: the multiplayer
 * session ended first.
 */
export const MultiplayerPointStateSchema = z.enum(["sent", "used", "turned-down", "waiting-for-owner", "answered", "closed"]);

/** Something an owner can choose between: its name, and a sentence on what it is. */
export const MultiplayerChoiceSchema = z.object({
  label: z.string().trim().min(1).max(MAX_MULTIPLAYER_CHOICE_LABEL_LENGTH),
  description: z.string().trim().min(1).max(MAX_MULTIPLAYER_CHOICE_DESCRIPTION_LENGTH),
});

/**
 * A point as it stands. `from`: the person whose point it is. `reason`: why, which a blocker and a
 * different approach always have. `about`: the turned-down point this one answers; `round`: how many
 * points, this one included, were made on it so far. `revision` goes up each time the point changes.
 * Once it has an outcome: `words`, how it was used, why it was turned down, or the answer; `proof`, what
 * was run or read that proved a blocker; `by`, whether the agent or the owner gave it; `choices`, what
 * the owner chooses between while it waits for them, and `choice`, the label of the one they chose:
 * none once they chose something else. `ownerSaid`: what the owner said, word for word, when they
 * decided in their own session; `words` are then the agent's. `words` are the owner's own only when `by` is
 * the owner and there is neither a `choice` nor `ownerSaid`: what they typed on the floor.
 */
export const MultiplayerPointSchema = z.object({
  id: MultiplayerPointIdSchema,
  multiplayer: MultiplayerIdSchema,
  kind: MultiplayerPointKindSchema,
  from: PersonName,
  text: z.string().min(1),
  reason: z.string().min(1).optional(),
  about: MultiplayerPointIdSchema.optional(),
  round: z.number().int().positive(),
  revision: z.number().int().positive(),
  state: MultiplayerPointStateSchema,
  words: z.string().min(1).optional(),
  proof: z.string().min(1).optional(),
  by: z.enum(["agent", "owner"]).optional(),
  choices: z.array(MultiplayerChoiceSchema).max(MAX_MULTIPLAYER_CHOICES).optional(),
  choice: z.string().min(1).optional(),
  ownerSaid: z.string().min(1).optional(),
  at: Time,
  endedAt: Time.optional(),
});

/** Where a session can open when its person accepts: run from the floor, in a terminal window, or in Orca. */
export const MultiplayerPlaceSchema = z.enum(["driven", "terminal", "orca"]);

// ── From a session, on its own connection or its computer's for it ────────────────────────────────

/**
 * The owner's session invites `person` (their name, email or account id, as it was typed) into it, with
 * the brief its agent wrote for them. `view`: what the owner wants their view on. Answered
 * `multiplayer-answer`.
 */
export const MultiplayerInviteMessageSchema = z.object({
  type: z.literal("multiplayer-invite"),
  v: Version,
  key: Key,
  person: z.string().trim().min(1).max(200),
  view: View.optional(),
  title: Title,
  summary: Summary,
  brief: Brief,
});

/** The brief the owner's agent wrote for an invitation made on the floor, whose state is `writing`. Answered `multiplayer-answer`. */
export const MultiplayerBriefMessageSchema = z.object({
  type: z.literal("multiplayer-brief"),
  v: Version,
  key: Key,
  multiplayer: MultiplayerIdSchema,
  title: Title,
  summary: Summary,
  brief: Brief,
});

/**
 * A point from the colleague's session. A blocker and a different approach give their `reason`. `about`:
 * the turned-down point it answers. Answered `multiplayer-answer`, with the point as it stands.
 */
export const MultiplayerSendPointMessageSchema = z
  .object({
    type: z.literal("multiplayer-send-point"),
    v: Version,
    key: Key,
    multiplayer: MultiplayerIdSchema,
    kind: MultiplayerPointKindSchema,
    text: Words,
    reason: Words.optional(),
    about: MultiplayerPointIdSchema.optional(),
  })
  .superRefine((m, context) => {
    if ((m.kind === "blocker" || m.kind === "different-approach") && m.reason === undefined) context.addIssue({ code: "custom", path: ["reason"], message: `a ${m.kind} says why` });
  });

/**
 * What the owner's agent does with a point, from the owner's session. The server refuses one its kind
 * doesn't take (`multiplayer-answer`, `ok` false).
 * `used`: a heads-up taken into account, or a blocker whose reason was proven, with `proof`: what was run
 * or read. With `choices`, the proof ruled the owner's approach out and there are several ways to
 * replace it: the owner is asked which.
 * `turned-down`: a heads-up or a blocker, with why.
 * `owner-chooses`: a different approach, or a blocker whose reason can't be checked; `words` says what
 * the owner's agent does now, and why, in a sentence or two.
 * `answered`: a question, with the answer. `asking-owner`: a question the agent has put to the owner,
 * which it answers later.
 * `owner-chose`: the owner told the agent, in its own conversation, what they want on a waiting point:
 * `ownerSaid`, their words, which their computer checked they typed there, and `choice`, the label of the
 * choice they took, when it is one of them; without it they chose something else, which `ownerSaid` says.
 */
export const MultiplayerGiveOutcomeMessageSchema = z
  .object({
    type: z.literal("multiplayer-give-outcome"),
    v: Version,
    key: Key,
    point: MultiplayerPointIdSchema,
    outcome: z.enum(["used", "turned-down", "owner-chooses", "answered", "asking-owner", "owner-chose"]),
    words: Words,
    proof: Words.optional(),
    choices: z.array(MultiplayerChoiceSchema).min(2).max(MAX_MULTIPLAYER_CHOICES).optional(),
    choice: z.string().trim().min(1).max(MAX_MULTIPLAYER_CHOICE_LABEL_LENGTH).optional(),
    ownerSaid: Words.optional(),
  })
  .superRefine((m, context) => {
    if (m.choices && m.outcome !== "used") context.addIssue({ code: "custom", path: ["choices"], message: "only a proven blocker gives the owner replacements to choose between" });
    if (m.choices && new Set(m.choices.map((c) => c.label)).size !== m.choices.length) context.addIssue({ code: "custom", path: ["choices"], message: "each choice's label is its own" });
    if ((m.outcome === "owner-chose") !== (m.ownerSaid !== undefined)) context.addIssue({ code: "custom", path: ["ownerSaid"], message: "owner-chose, and only it, gives the owner's words" });
    if (m.choice !== undefined && m.outcome !== "owner-chose") context.addIssue({ code: "custom", path: ["choice"], message: "only owner-chose names the choice" });
  });

/** The session's agent was shown `point` at `revision`: the server stops sending that one again. */
export const MultiplayerPointShownMessageSchema = z.object({
  type: z.literal("multiplayer-point-shown"),
  v: Version,
  point: MultiplayerPointIdSchema,
  revision: z.number().int().positive(),
});

/** Either person's session ends the multiplayer session. Answered `multiplayer-answer`. */
export const MultiplayerEndMessageSchema = z.object({
  type: z.literal("multiplayer-end"),
  v: Version,
  key: Key,
  multiplayer: MultiplayerIdSchema,
});

/** One message of the owner's conversation with their agent: the owner's own words, or the agent's to them. */
export const MultiplayerSaidSchema = z
  .object({
    /** Its id where the owner's computer read it, in the transcript or from Codex, so one that comes again is known. */
    id: z.string().min(1).max(100),
    from: z.enum(["owner", "agent"]),
    at: Time,
    text: z.string().min(1).max(MAX_MULTIPLAYER_SAID_LENGTH).optional(),
    /** The owner's computer cut it to MAX_MULTIPLAYER_SAID_LENGTH. */
    cut: z.literal(true).optional(),
    /** The secret check on the owner's computer matched it, so it has no `text`. */
    withheld: z.literal(true).optional(),
  })
  .superRefine((m, context) => {
    if ((m.text === undefined) !== (m.withheld === true)) context.addIssue({ code: "custom", path: ["text"], message: "text, unless it is withheld" });
  });

/**
 * What the owner and their agent said since the last of these, oldest first, from the owner's
 * computer, which leaves tool calls and their output out, but for the questions the agent puts to the
 * owner in a dialog and their answers, and checks each for secrets. Sent only while the server says the
 * colleague's session is `listening`. `missed`: some before these couldn't be sent. `turnEnded`: the
 * agent has ended its turn after the last of them. The server passes it on (`multiplayer-heard`) and
 * keeps nothing of it.
 */
export const MultiplayerSaidMessageSchema = z.object({
  type: z.literal("multiplayer-said"),
  v: Version,
  multiplayer: MultiplayerIdSchema,
  said: z.array(MultiplayerSaidSchema).max(MAX_MULTIPLAYER_SAID),
  missed: z.literal(true).optional(),
  turnEnded: z.literal(true).optional(),
});

/**
 * The colleague's agent now has the conversation in its context up to `until`, the `at` of the last
 * message it was given. The one thing the server keeps of the conversation: should the colleague's
 * session drop, the owner's computer sends again from there.
 */
export const MultiplayerHeardTakenMessageSchema = z.object({
  type: z.literal("multiplayer-heard-taken"),
  v: Version,
  multiplayer: MultiplayerIdSchema,
  until: Time,
});

// ── From a runner ─────────────────────────────────────────────────────────────────────────────────

/**
 * The runner's person answers an invitation in a session of theirs. `place`: where their session opens;
 * without it, run from the floor. Or `session`: none opens, and they join in this one, which they have
 * open, by the id its facts go by (`codex:<thread id>`). The server may not have heard of it yet, since a
 * Codex session is reported from its first prompt. Sent with `session` only to a server whose
 * `multiplayer-invitations` said `joinsFromSession` on this connection, and answered
 * `multiplayer-joined` there.
 */
export const MultiplayerInvitationAnswerMessageSchema = z
  .object({
    type: z.literal("multiplayer-invitation-answer"),
    v: Version,
    multiplayer: MultiplayerIdSchema,
    answer: z.enum(["accept", "decline"]),
    place: MultiplayerPlaceSchema.optional(),
    session: SessionId.optional(),
  })
  .superRefine((m, context) => {
    if (m.session === undefined) return;
    if (m.answer !== "accept") context.addIssue({ code: "custom", path: ["session"], message: "only an accept names the session joined in" });
    if (m.place !== undefined) context.addIssue({ code: "custom", path: ["session"], message: "a session that is open already has no place to open in" });
  });

// ── To a session ──────────────────────────────────────────────────────────────────────────────────

/**
 * One multiplayer session, as one of its sessions is told of it. `role`: whether that session is the
 * owner's or a colleague's; `other`, the other person's name. `state`: `writing`, the owner's agent is
 * to write the brief, asked for at `briefAsked`, which changes each time it is asked again; `invited`;
 * `starting`, the colleague accepted and their session is opening; `live`, for `liveSeconds` when this
 * was sent; `ended`, with why in `ended`. `otherAway`: it is live, but the other person's session isn't
 * connected now: closed, or out of reach. What is sent to it waits until it is opened again.
 *
 * An ended one is told with `news` until the session was sent it once, so its person is told once. The
 * colleague's session is told of it, without `news`, on every connection after, since it isn't to change
 * the code after the end either.
 *
 * `listening`: the colleague's session is connected, so the owner's computer passes the conversation on
 * as it comes. `passOn`, only to the owner's session: send it again first, `from` the last message the
 * colleague's agent has, or with none from when it went live. Never anything from before that: the
 * owner's computer counts `liveSeconds` back on its own clock, since the server's may differ. It isn't
 * whole seconds: rounded down, what was said in the first of them would count as from before.
 */
export const MultiplayerFactSchema = z.object({
  id: MultiplayerIdSchema,
  role: z.enum(["owner", "colleague"]),
  other: PersonName,
  state: z.enum(["writing", "invited", "starting", "live", "ended"]),
  view: z.string().min(1).optional(),
  briefAsked: Time.optional(),
  liveSeconds: z.number().nonnegative().optional(),
  listening: z.boolean(),
  passOn: z.object({ from: Time.optional() }).optional(),
  otherAway: z.literal(true).optional(),
  ended: z.string().min(1).optional(),
  news: z.literal(true).optional(),
});

/**
 * The multiplayer sessions this session takes part in, all of them each time: sent on its own
 * connection once its facts came, even with none, and whenever one changes. `suggestion`: Isoplan
 * suggests making this session multiplayer with `person`, and `text` says why in one plain sentence;
 * absent once it is taken up, dismissed or past.
 */
export const MultiplayerStateMessageSchema = z.object({
  type: z.literal("multiplayer-state"),
  v: Version,
  sessions: z.array(MultiplayerFactSchema).max(MAX_MULTIPLAYER_SESSIONS),
  suggestion: z.object({ person: PersonName, text: z.string().min(1).max(500) }).optional(),
});

/**
 * A point, as it stands, for this session's agent. The owner's session is sent each point as it comes,
 * and again once the owner chose on the floor; the colleague's, each outcome of a point of theirs. Sent
 * again whenever the session connects, and every few minutes, until it is acked at this `revision`; and
 * to the owner's session on every connection while it is `sent` or `waiting-for-owner`, so an agent
 * whose session restarted can still give it an outcome. `shownBefore`: an earlier session of the
 * colleague's, which this one was opened in place of, was shown it as it stands, so its person has heard
 * it: the agent is given it to know, without a turn of its own.
 */
export const MultiplayerPointMessageSchema = z.object({
  type: z.literal("multiplayer-point"),
  v: Version,
  point: MultiplayerPointSchema,
  shownBefore: z.literal(true).optional(),
});

/** What the owner and their agent said, passed on to the colleague's session as `multiplayer-said` came. */
export const MultiplayerHeardMessageSchema = z.object({
  type: z.literal("multiplayer-heard"),
  v: Version,
  multiplayer: MultiplayerIdSchema,
  said: z.array(MultiplayerSaidSchema).max(MAX_MULTIPLAYER_SAID),
  missed: z.literal(true).optional(),
  turnEnded: z.literal(true).optional(),
});

/**
 * The answer to the message with this `key`. `ok`: it was taken, with the multiplayer session or the
 * point as it stands. Otherwise `instead` says in one or two plain sentences what to do; `code` names
 * the refusal, and may be one this version doesn't know. Two codes are part of this contract, since a
 * runner goes by them, and stand for nothing else: `unknown-person`, nobody in this office is called
 * that, so another of the session's offices may be asked; and `ended`, it is over already, so an end
 * that waited is done.
 */
export const MultiplayerAnswerMessageSchema = z
  .object({
    type: z.literal("multiplayer-answer"),
    v: Version,
    key: Key,
    ok: z.boolean(),
    multiplayer: MultiplayerFactSchema.optional(),
    point: MultiplayerPointSchema.optional(),
    note: z.string().min(1).optional(),
    code: z.string().min(1).optional(),
    instead: z.string().min(1).optional(),
  })
  .superRefine((m, context) => {
    if (m.ok === (m.instead !== undefined)) context.addIssue({ code: "custom", path: ["instead"], message: "a refusal, and only it, says what to do instead" });
  });

// ── To a runner ───────────────────────────────────────────────────────────────────────────────────

/**
 * The invitations waiting for the runner's person, all of them each time. `from`: who invites them;
 * `project`: the repo's id; `page`: where the invitation is on the floor. `problem`: why the last
 * accept didn't start a session, in one plain sentence. `joinsFromSession`: this server takes the
 * `session` of a `multiplayer-invitation-answer`, said each time, even with no invitations. A server from
 * before it drops that field and opens a Claude Code session instead, so without it no invitation is
 * offered in a session that can only be joined in as it is.
 */
export const MultiplayerInvitationsMessageSchema = z.object({
  type: z.literal("multiplayer-invitations"),
  v: Version,
  waiting: z
    .array(
      z.object({
        id: MultiplayerIdSchema,
        from: PersonName,
        project: z.string().min(1),
        title: z.string().min(1),
        summary: z.string().min(1),
        view: z.string().min(1).optional(),
        page: z.string().min(1).optional(),
        problem: z.string().min(1).optional(),
      }),
    )
    .max(MAX_MULTIPLAYER_SESSIONS),
  joinsFromSession: z.literal(true).optional(),
});

/**
 * In a drive `start` with a `folder`, only to a runner whose hello says `multiplayer`: the session is a
 * colleague's in the multiplayer session `id`, under the bare uuid `session`. Or in a
 * `multiplayer-joined`: `session` is then the bare id of the open one they joined in. It is there to read
 * the code, not to change it. Its first instruction is the brief the runner writes for the role, from these: the
 * owner's name and session, the colleague's name, what the owner wants a view on, and the title,
 * summary and brief the owner's agent wrote, at `briefAt`. `ownerBranch`: the branch the owner works on,
 * when it is known. The runner picks the model and effort of one it opens, from its own settings.
 */
export const MultiplayerStartSchema = z.object({
  id: MultiplayerIdSchema,
  session: z.uuid(),
  owner: PersonName,
  ownerSession: SessionId,
  colleague: PersonName,
  view: View.optional(),
  title: Title,
  summary: Summary,
  brief: Brief,
  briefAt: Time,
  ownerBranch: z.string().min(1).max(500).optional(),
});

/**
 * The answer to an accept with a `session`, whose `multiplayer` and `session` it repeats. `start`: that
 * session is the colleague's from now on, with what its brief is written from. Only then does the
 * runner record it as a colleague's, since that record is never removed. `problem`: it isn't, and why, in
 * one plain sentence for the runner's person. The accept may come again for the session that has joined,
 * when its answer was lost with the connection: it is answered with the `start` again.
 */
export const MultiplayerJoinedMessageSchema = z
  .object({
    type: z.literal("multiplayer-joined"),
    v: Version,
    multiplayer: MultiplayerIdSchema,
    session: SessionId,
    start: MultiplayerStartSchema.optional(),
    problem: z.string().min(1).max(MAX_MULTIPLAYER_PROBLEM_LENGTH).optional(),
  })
  .superRefine((m, context) => {
    if ((m.start === undefined) === (m.problem === undefined)) context.addIssue({ code: "custom", path: ["problem"], message: "a problem, unless there is a start" });
    if (m.start === undefined) return;
    if (m.start.id !== m.multiplayer) context.addIssue({ code: "custom", path: ["start", "id"], message: "the start is for the multiplayer session it answers" });
    if (m.start.session !== bareId(m.session)) context.addIssue({ code: "custom", path: ["start", "session"], message: "the start is for the session it answers" });
  });

export type MultiplayerId = z.infer<typeof MultiplayerIdSchema>;
export type MultiplayerPointId = z.infer<typeof MultiplayerPointIdSchema>;
export type MultiplayerPointKind = z.infer<typeof MultiplayerPointKindSchema>;
export type MultiplayerPointState = z.infer<typeof MultiplayerPointStateSchema>;
export type MultiplayerChoice = z.infer<typeof MultiplayerChoiceSchema>;
export type MultiplayerPoint = z.infer<typeof MultiplayerPointSchema>;
export type MultiplayerPlace = z.infer<typeof MultiplayerPlaceSchema>;
export type MultiplayerInviteMessage = z.infer<typeof MultiplayerInviteMessageSchema>;
export type MultiplayerBriefMessage = z.infer<typeof MultiplayerBriefMessageSchema>;
export type MultiplayerSendPointMessage = z.infer<typeof MultiplayerSendPointMessageSchema>;
export type MultiplayerGiveOutcomeMessage = z.infer<typeof MultiplayerGiveOutcomeMessageSchema>;
export type MultiplayerPointShownMessage = z.infer<typeof MultiplayerPointShownMessageSchema>;
export type MultiplayerEndMessage = z.infer<typeof MultiplayerEndMessageSchema>;
export type MultiplayerSaid = z.infer<typeof MultiplayerSaidSchema>;
export type MultiplayerSaidMessage = z.infer<typeof MultiplayerSaidMessageSchema>;
export type MultiplayerHeardTakenMessage = z.infer<typeof MultiplayerHeardTakenMessageSchema>;
export type MultiplayerInvitationAnswerMessage = z.infer<typeof MultiplayerInvitationAnswerMessageSchema>;
export type MultiplayerFact = z.infer<typeof MultiplayerFactSchema>;
export type MultiplayerStateMessage = z.infer<typeof MultiplayerStateMessageSchema>;
export type MultiplayerPointMessage = z.infer<typeof MultiplayerPointMessageSchema>;
export type MultiplayerHeardMessage = z.infer<typeof MultiplayerHeardMessageSchema>;
export type MultiplayerAnswerMessage = z.infer<typeof MultiplayerAnswerMessageSchema>;
export type MultiplayerInvitationsMessage = z.infer<typeof MultiplayerInvitationsMessageSchema>;
export type MultiplayerStart = z.infer<typeof MultiplayerStartSchema>;
export type MultiplayerJoinedMessage = z.infer<typeof MultiplayerJoinedMessageSchema>;
