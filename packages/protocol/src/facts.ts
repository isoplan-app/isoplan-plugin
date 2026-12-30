import { z } from "zod";
import { SOURCES } from "./session-id.js";

// One session's facts, as its data layer reports them: v1's office model minus everything derived
// (rooms, roles, meaning) and minus what the hello already says (the owner, the project).

/** ISO time, with Z or an offset. */
const Time = z.iso.datetime({ offset: true });

/** Tool-specific detail that views never rely on. */
const Extra = z.record(z.string(), z.unknown()).optional();

/**
 * The coding agent a session runs in (SOURCES). A peer refuses a whole message that names a source it
 * doesn't know, so a data layer sends one other than `claude-code` only to a server that says it takes
 * it (the `sources` of `session-sharing`).
 */
export const SourceSchema = z.enum(SOURCES);

/** A project: one code repository, by its id (see projectId) and a short name. */
export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});

/**
 * Where a file or a command lands when it isn't in the session's own project (#74): `project` is
 * the repo it is in, and `away` is true when that repo is outside the session's folder, so the
 * agent is working away from home; a repo inside the folder (a workspace above several repos) has
 * `project` and no `away`. Both absent: the session's own project, as for a peer that predates
 * them. A data layer sends them only to a server that said it reads them (`welcome`), and only for
 * a project the server's office holds; anything else stays on the machine.
 */
const Elsewhere = {
  project: ProjectSchema.optional(),
  away: z.boolean().optional(),
};

/** A file's key: FILE_KEY_LENGTH lower-case hex characters (see FileFactSchema). */
export const FILE_KEY_LENGTH = 32;
const FileKeyHex = z.string().regex(new RegExp(`^[0-9a-f]{${FILE_KEY_LENGTH}}$`), `${FILE_KEY_LENGTH} lower-case hex characters`);

/** A file's own name: the last segment of its path, as written, with no `/`. */
const FileName = z.string().min(1).max(500).refine((name) => !name.includes("/"), "the file's own name, with no `/`");

/** The most sessions one names as those it was copied from. */
export const MAX_COPIED_FROM = 20;

export const SessionFactSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  lead: z.string().min(1),
  title: z.string().nullable(),
  titleFrom: z.enum(["source", "branch"]),
  branch: z.string().nullable(),
  checkout: z.string().optional(),
  lastActive: Time,
  status: z.enum(["active", "idle"]),
  lights: z.enum(["on", "off"]),
  // `contextWindow` (protocol 0.6.0 on): the session's context window in tokens, as Claude Code
  // tells its status line (`context_window_size`); absent when the plugin wasn't told it.
  contextWindow: z.number().int().positive().optional(),
  // `takesMessages` (protocol 0.8.0 on): the plugin in this session can pass it a message from the
  // floor (an owner-message request); absent, the session takes none, and none is sent.
  takesMessages: z.literal(true).optional(),
  // `hooks` (protocol 0.11.0 on): Isoplan's hooks module runs inside this session, so it can be
  // answered from the floor. Absent: only the runner sees the session (from its transcript), and
  // nothing from the floor reaches it.
  hooks: z.literal(true).optional(),
  // `asksExperts` (protocol 0.13.0 on): the hooks module in this session gives its agent ask_expert
  // once the server says whom it may ask (`expert-rights`).
  asksExperts: z.literal(true).optional(),
  // `multiplayer` (isoplan-app#530): this session can take part in a multiplayer session, in the messages
  // of multiplayer-sessions.ts: through the hooks module in it, or in Codex through Isoplan's MCP server
  // and hooks (isoplan-app#490). The server sends it none of them otherwise.
  multiplayer: z.literal(true).optional(),
  // `multiplayerElsewhere` (isoplan-app#530), in place of `multiplayer`: only another office can make the
  // session multiplayer. It is run from that one's floor, which gets its replies and output
  // (`run-there`), or a colleague joined it there, whose words it holds from then on (`joined-there`).
  multiplayerElsewhere: z.enum(["run-there", "joined-there"]).optional(),
  // `agreesOnConflicts` (isoplan-app#490): this session's app can compare its change to a file with
  // another session's, and its agent can agree with the other on the lines, in the messages of
  // conflict-between-agents.ts. The server sends it none of them otherwise.
  agreesOnConflicts: z.literal(true).optional(),
  // `copiedFrom` (isoplan-app#530): the sessions whose conversation this one began as a copy of, as
  // Claude Code and Codex make one when a session is forked or branched, each as the live office names
  // sessions (`claude-code:<uuid>`, `codex:<thread id>`). A copy of a session only its own person may
  // read is one too. Absent: none known.
  copiedFrom: z.array(z.string().min(1).max(200)).max(MAX_COPIED_FROM).optional(),
  // `openTodos` (protocol 0.19.0, isoplan-app#253): how many items of the lead's latest todo list
  // (Claude Code's TodoWrite) aren't completed; a count only. Absent while the lead has none.
  openTodos: z.number().int().nonnegative().optional(),
  extra: Extra,
});

const TokenCount = z.number().int().nonnegative();

// A workflow's bounds (see WorkflowFactSchema).
/** The longest workflow name. */
export const MAX_WORKFLOW_NAME_LENGTH = 200;
/** The longest workflow description. */
export const MAX_WORKFLOW_DESCRIPTION_LENGTH = 1000;
/** The most phases a workflow lists. */
export const MAX_WORKFLOW_PHASES = 30;
/** The longest phase title, in a workflow's phases and in an agent's `workflow.phase`. */
export const MAX_WORKFLOW_PHASE_TITLE_LENGTH = 100;
/** The longest phase detail. */
export const MAX_WORKFLOW_PHASE_DETAIL_LENGTH = 500;
/** The longest label of a workflow's agent. */
export const MAX_WORKFLOW_LABEL_LENGTH = 200;
/** The most agents of one workflow a data layer sends; the workflow's `moreAgents` counts the rest. */
export const MAX_WORKFLOW_AGENTS = 100;

const TokenCounts = z.object({
  input: TokenCount,
  cacheWrite: TokenCount,
  cacheWrite1h: TokenCount,
  cacheRead: TokenCount,
  output: TokenCount,
});

export const AgentFactSchema = z.object({
  id: z.string().min(1),
  source: SourceSchema,
  session: z.string().min(1),
  startedBy: z.string().min(1).nullable(),
  agentType: z.string().nullable(),
  task: z.string().nullable(),
  status: z.enum(["working", "idle", "done", "stalled", "stopped", "failed"]),
  statusSince: Time,
  lastActive: Time,
  doing: z
    .object({
      kind: z.enum(["write", "read", "run", "search", "talk"]),
      // `file`: the path, from a data layer before isoplan-app#480 only. `name` (isoplan-app#480):
      // the file's own name, sent only to a server whose `welcome` says `fileKeys`.
      file: z.string().optional(),
      name: FileName.optional(),
      since: Time,
      ...Elsewhere,
    })
    .nullable(),
  usage: TokenCounts.extend({
    model: z.string().min(1),
    context: TokenCount,
    over100k: TokenCounts,
    at: Time,
  }).nullable(),
  checkout: z.string().optional(),
  branch: z.string().nullable().optional(),
  // `checkIns` (protocol 0.3.6 on): its recent check-ins on other agents of the same session,
  // newest last, whatever it is doing now: a message sent to one (talk), or its output or
  // transcript read (read), each with the other agent's id and when. Absent when there are none.
  checkIns: z
    .array(z.object({ with: z.string().min(1), kind: z.enum(["talk", "read"]), since: Time }))
    .max(20)
    .optional(),
  // `workflow`: the agent is one of a Claude Code workflow's (its run, by the WorkflowFact's id),
  // in that phase, under that label. Absent for every other agent.
  workflow: z
    .object({
      id: z.string().min(1),
      phase: z.string().max(MAX_WORKFLOW_PHASE_TITLE_LENGTH),
      label: z.string().max(MAX_WORKFLOW_LABEL_LENGTH),
    })
    .optional(),
  extra: Extra,
});

/**
 * A Claude Code workflow run (the Workflow tool, also used by ultracode): `id` is its run id, so a
 * new run is a new workflow and an ended one doesn't change again. `startedBy` is the agent whose
 * Workflow call started it. Its agents are AgentFacts with `workflow.id` naming it; at most
 * MAX_WORKFLOW_AGENTS of them are sent, and `moreAgents` counts the rest. `status`: running while
 * it writes, stalled once it has been quiet a while and idle after longer, with no end record;
 * done, stopped or failed once it ended. `usage.tokens`: its tokens, counted by Claude Code when it
 * ended, summed over its agents before. A data layer cuts each text to its MAX_* limit.
 */
export const WorkflowFactSchema = z.object({
  id: z.string().min(1),
  session: z.string().min(1),
  startedBy: z.string().min(1),
  name: z.string().min(1).max(MAX_WORKFLOW_NAME_LENGTH),
  description: z.string().max(MAX_WORKFLOW_DESCRIPTION_LENGTH).optional(),
  phases: z
    .array(z.object({ title: z.string().max(MAX_WORKFLOW_PHASE_TITLE_LENGTH), detail: z.string().max(MAX_WORKFLOW_PHASE_DETAIL_LENGTH).optional() }))
    .max(MAX_WORKFLOW_PHASES),
  status: z.enum(["running", "stalled", "idle", "done", "stopped", "failed"]),
  startedAt: Time,
  endedAt: Time.optional(),
  usage: z.object({ tokens: TokenCount }).optional(),
  moreAgents: z.number().int().positive().optional(),
  extra: Extra,
});

/**
 * An edit or a read, in one of two forms. The path form (`file`, relative to its repo's root, with
 * forward slashes) only comes from a data layer before isoplan-app#480. The key form keeps the path
 * on the machine: `key` is the file's key and `name` its own name, for the floor. A data layer
 * sends the key form only to a server whose `welcome` says `fileKeys`, and to any other server no
 * file facts at all. A data layer's own facts, before they leave the machine, carry both.
 *
 * A file's key is the first FILE_KEY_LENGTH hex characters, lower case, of HMAC-SHA256 with the
 * repo's root commit SHA as the key (`git rev-list --max-parents=0 HEAD`; the lowest when there
 * are several) and the file's repo-relative path, with forward slashes and lower-cased, as the
 * message. Every clone of a repo has the same root commit, so every teammate's data layer gives a
 * file the same key, and the office server, which never sees the root commit, can match keys but
 * can't turn one back into a path. A clone without its root commit (a shallow one) has no key, so
 * its data layer sends no file facts. A file in another repo (Elsewhere) is keyed with that
 * repo's root commit.
 *
 * One is known by its agent, key (or file) and project, so one agent's README.md at home and in
 * another repo are two.
 *
 * `branch` (isoplan-app#484): on an edit, the branch of the checkout the file was edited in, which
 * may not be the session's own (an agent can write in a sibling worktree by path), so a conflict
 * note names where the edit really is. Absent on a read, with HEAD detached, and from a data layer
 * before it; the server then goes by the agent's branch, then the session's.
 */
const FileFactFields = z.object({
  agent: z.string().min(1),
  file: z.string().min(1).optional(),
  key: FileKeyHex.optional(),
  name: FileName.optional(),
  branch: z.string().min(1).optional(),
  at: Time,
  ...Elsewhere,
  extra: Extra,
});

export const FileFactSchema = FileFactFields.refine((fact) => fact.file !== undefined || (fact.key !== undefined && fact.name !== undefined), "either `file`, or `key` and `name`");

/** The longest folder or glob an area names (protocol 0.15.0). */
export const MAX_AREA_PATH_LENGTH = 1000;

/**
 * A folder or a glob in a repo (protocol 0.15.0), relative to the repo's root, with forward slashes:
 * `.` for the root itself, or named parts (`packages/server`, `docs/adr/*.md`) with no empty, `.` or
 * `..` part, no `\` and no `:`. An expert's area is written into its file on another machine, so a
 * path can never point outside the repo.
 */
export const AreaPathSchema = z
  .string()
  .min(1)
  .max(MAX_AREA_PATH_LENGTH)
  .refine((path) => !path.includes("\\"), "forward slashes, never `\\`")
  .refine((path) => !path.includes(":"), "a path with no `:`, which Windows reads as a drive or a file's stream")
  .refine((path) => path === "." || !path.split("/").some((part) => part === "" || part === "." || part === ".."), "`.` itself, or a relative path of named parts, with no empty, `.` or `..` part");

const Count = z.number().int().nonnegative();

/**
 * How much a session's agents worked in one folder of a repo (protocol 0.15.0), so the server can
 * suggest creating an expert on it (isoplan-app ADR 0013). Counts only: never file contents, search patterns or
 * results. `folder` is relative to its repo's root (AreaPathSchema). `reads`: files read in it;
 * `searches`: searches in it (Grep, Glob and the like); `tokens`: what their results took, estimated
 * as characters / 4; `ms`: the time from those calls to their results; `corrections`: the person's
 * corrections while the agent worked there (an interrupt, a turned-down tool call, or a message
 * telling it it was wrong). A subagent's calls count to its session's areas. The counts only grow
 * while the session lasts, so each one sent replaces the last. One is known by its folder and
 * project, as a file fact is, and it is sent under the same rules (Elsewhere).
 */
export const AreaFactSchema = z.object({
  folder: AreaPathSchema,
  reads: Count,
  searches: Count,
  tokens: TokenCount,
  ms: Count,
  corrections: Count,
  ...Elsewhere,
});

export const WaitFactSchema = z.object({
  waiter: z.string().min(1),
  on: z.string().min(1),
  since: Time,
  extra: Extra,
});

/**
 * The longest report text a data layer sends (protocol 0.15.1). It is MAX_REPLY_LENGTH, because
 * the floor's session view shows a lead's report as its latest reply, beside its driven turns' replies.
 */
export const MAX_REPORT_LENGTH = 20000;

/**
 * An agent's final report. One the secret scan matched, and its owner hasn't released, is
 * `withheld`: its `text` then only says so, and the report follows once the owner releases it by
 * `withheld.id`, a random id for this one text. A newer report of the same agent gets a new id.
 * `cut` (protocol 0.15.1 on): the text was longer than MAX_REPORT_LENGTH, so the data layer kept
 * its start, cut it to fit and ended it in "…", before the secret scan. A longer `text` still
 * parses, because a data layer before 0.15.1 sends the whole report, and a server refuses a facts
 * message that doesn't parse.
 */
export const ReportFactSchema = z.object({
  agent: z.string().min(1),
  at: Time,
  text: z.string(),
  cut: z.literal(true).optional(),
  withheld: z.object({ id: z.string().min(1) }).optional(),
  extra: Extra,
});

/**
 * A question an agent asked its owner, open until it is answered, so the floor can show it and the
 * owner can answer it there. One of the named cases of session-derived text leaving a machine: the
 * server keeps it only for the retention period. `id` is the tool call's own id. An option's
 * `preview` (protocol 0.11.0 on) is the option's preview as the agent gave it, which Claude Code
 * shows when the option is focused. `answerable`: the session's own hooks module is waiting for it,
 * so an answer from the floor answers the dialog itself. `asMessage` (protocol 0.11.0 on): the
 * question can be answered from the floor even though the hooks module didn't see it asked (it was
 * asked before the plugin loaded): the plugin stops the agent's turn, which closes the dialog, and
 * submits the answers as the owner's own message. It never comes with `answerable` or `withheld`.
 * With neither, the floor shows the question read-only, and it is answered in the terminal.
 * `withheld`: the secret scan matched its text, or the patterns couldn't be read, so `questions` is
 * only a placeholder; it is answered in the terminal. `gate` (isoplan-app#363): a decision gate the
 * office server shows as a question, answered only by picking one of its options; a data layer never sends it.
 * `ownWords` (isoplan-app#530), only with `gate`: its owner may answer it in words of their own too.
 */
export const QuestionFactSchema = z.object({
  id: z.string().min(1),
  agent: z.string().min(1),
  at: Time,
  questions: z
    .array(
      z.object({
        question: z.string().min(1),
        header: z.string(),
        options: z.array(z.object({ label: z.string().min(1), description: z.string(), preview: z.string().optional() })),
        multiSelect: z.boolean(),
      }),
    )
    .min(1),
  answerable: z.literal(true).optional(),
  asMessage: z.literal(true).optional(),
  withheld: z.literal(true).optional(),
  gate: z.literal(true).optional(),
  ownWords: z.literal(true).optional(),
  extra: Extra,
});

// Tasks and attempts (protocol 0.19.0, isoplan-app ADR 0014): durable records the office server
// keeps outside any model. A lead creates a task and starts attempts at it; an attempt is one session
// working on it. Only the attempt that owns the task, its latest, can move it. A task fails after
// MAX_FAILED_ATTEMPTS failed attempts. They are keyed on sessions, never rooms.

/** The longest spec a task carries: MAX_TASK_LENGTH, so a task's spec fits a spin-off's task. */
export const MAX_TASK_SPEC_LENGTH = 4000;
/** The most tasks one task depends on. */
export const MAX_TASK_DEPS = 50;
/** How many failed attempts fail a task. */
export const MAX_FAILED_ATTEMPTS = 3;

/** A task's or an attempt's id, as the server gives it. */
export const TaskIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");

/**
 * Where a task stands. ready: it can be attempted (again, after a failed attempt). working: its
 * attempt is at it. waiting: its attempt escalated, and its lead must act. needs-you: it is held for a
 * person. done: an attempt succeeded. failed: MAX_FAILED_ATTEMPTS attempts failed. cancelled: its lead cancelled it. Done,
 * failed and cancelled are its end.
 */
export const TaskStateSchema = z.enum(["ready", "working", "waiting", "needs-you", "done", "failed", "cancelled"]);
/** Where an attempt stands: as its task, while it owns it; done or failed once it reported; failed once its session stopped without reporting and it was replaced or its task failed; cancelled when it stopped owning it otherwise. */
export const AttemptStateSchema = z.enum(["working", "waiting", "needs-you", "done", "failed", "cancelled"]);
/** What a report says of its task (isoplan-app CONTEXT.md, Outcome). */
export const OutcomeSchema = z.enum(["succeeded", "failed"]);

/**
 * A task, by its `id`. `spec`: what is to be done; null once the retention period after its last
 * change has deleted it, which for a settled task is when it settled. `deps`: the tasks it depends on, which must be done before an attempt starts.
 * `lead`: the session that created it, which alone starts its attempts; `createdBy`: that session's
 * account. `attempt`: its latest attempt, which owns it; `failures`: how many of its attempts failed.
 */
export const TaskFactSchema = z.object({
  id: TaskIdSchema,
  spec: z.string().min(1).max(MAX_TASK_SPEC_LENGTH).nullable(),
  deps: z.array(TaskIdSchema).max(MAX_TASK_DEPS),
  lead: z.string().min(1),
  createdBy: z.object({ id: z.string().min(1), name: z.string() }),
  state: TaskStateSchema,
  attempt: TaskIdSchema.nullable(),
  failures: z.number().int().min(0).max(MAX_FAILED_ATTEMPTS),
  createdAt: Time,
  settledAt: Time.optional(),
});

/** An attempt, by its `id`: `session` working on `task`; `outcome` once it reported. */
export const AttemptFactSchema = z.object({
  id: TaskIdSchema,
  task: TaskIdSchema,
  session: z.string().min(1),
  state: AttemptStateSchema,
  outcome: OutcomeSchema.nullable(),
  startedAt: Time,
  endedAt: Time.optional(),
});

export const FactsSchema = z.object({
  session: SessionFactSchema,
  agents: z.array(AgentFactSchema),
  edits: z.array(FileFactSchema),
  reads: z.array(FileFactSchema),
  waits: z.array(WaitFactSchema),
  reports: z.array(ReportFactSchema),
  /** Absent from a data layer that doesn't report questions, which is the same as none. */
  questions: z.array(QuestionFactSchema).optional(),
  /** Absent from a data layer that doesn't report workflows, which is the same as none. */
  workflows: z.array(WorkflowFactSchema).optional(),
  /** Absent from a data layer that doesn't report areas, which is the same as none. */
  areas: z.array(AreaFactSchema).optional(),
});

/** The records that changed, each replacing the one with the same key. */
export const FactUpsertSchema = z.object({
  session: SessionFactSchema.optional(),
  agents: z.array(AgentFactSchema).optional(),
  edits: z.array(FileFactSchema).optional(),
  reads: z.array(FileFactSchema).optional(),
  waits: z.array(WaitFactSchema).optional(),
  reports: z.array(ReportFactSchema).optional(),
  questions: z.array(QuestionFactSchema).optional(),
  workflows: z.array(WorkflowFactSchema).optional(),
  areas: z.array(AreaFactSchema).optional(),
});

const FileKey = FileFactFields.pick({ agent: true, file: true, key: true, project: true });

/**
 * The keys of records that went away: an agent by its id, an edit or read by agent, key (or file,
 * from a data layer before isoplan-app#480) and project (absent for the session's own), a
 * wait by waiter and on, a report by its agent, a question or a workflow by its id. The session itself goes with
 * the connection. `questionOutcomes`: how each question in `questions` ended, by its id: `answered`,
 * in the terminal or from the floor, or `abandoned`, with no answer (interrupted, or a new prompt
 * came first). Absent, or without a question's id, from a peer that doesn't say (protocol 0.3.5 on).
 * An area is never removed: it goes with its session.
 */
export const FactRemoveSchema = z.object({
  agents: z.array(z.string().min(1)).optional(),
  edits: z.array(FileKey).optional(),
  reads: z.array(FileKey).optional(),
  waits: z.array(WaitFactSchema.pick({ waiter: true, on: true })).optional(),
  reports: z.array(z.string().min(1)).optional(),
  questions: z.array(z.string().min(1)).optional(),
  questionOutcomes: z.record(z.string().min(1), z.enum(["answered", "abandoned"])).optional(),
  workflows: z.array(z.string().min(1)).optional(),
});

export type Project = z.infer<typeof ProjectSchema>;
export type SessionFact = z.infer<typeof SessionFactSchema>;
export type AgentFact = z.infer<typeof AgentFactSchema>;
export type FileFact = z.infer<typeof FileFactSchema>;
export type AreaFact = z.infer<typeof AreaFactSchema>;
export type WaitFact = z.infer<typeof WaitFactSchema>;
export type ReportFact = z.infer<typeof ReportFactSchema>;
export type QuestionFact = z.infer<typeof QuestionFactSchema>;
export type WorkflowFact = z.infer<typeof WorkflowFactSchema>;
export type TaskState = z.infer<typeof TaskStateSchema>;
export type AttemptState = z.infer<typeof AttemptStateSchema>;
export type Outcome = z.infer<typeof OutcomeSchema>;
export type TaskFact = z.infer<typeof TaskFactSchema>;
export type AttemptFact = z.infer<typeof AttemptFactSchema>;
export type Facts = z.infer<typeof FactsSchema>;
export type FactUpsert = z.infer<typeof FactUpsertSchema>;
export type FactRemove = z.infer<typeof FactRemoveSchema>;
