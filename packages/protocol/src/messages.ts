import { z } from "zod";
import {
  ConflictBetweenSchema,
  ConflictChangedMessageSchema,
  ConflictCheckedMessageSchema,
  ConflictCheckMessageSchema,
  ConflictCheckPassedOnMessageSchema,
  ConflictCompareMessageSchema,
  ConflictOutcomeAnswerMessageSchema,
  ConflictOutcomeMessageSchema,
  ConflictToldMessageSchema,
  ConflictToldShownMessageSchema,
} from "./conflict-between-agents.js";
import { ConnectedToolSchema, MAX_CONNECTED_TOOLS } from "./connected-tool.js";
import {
  EmployeeIdSchema,
  EmployeeSaveIdSchema,
  JobTemplateStageSchema,
  MAX_RUN_MESSAGE_LENGTH,
  MAX_RUN_RECORD_PIECE_LENGTH,
  RunRecordValueSchema,
  WhatAStepLearnedSchema,
} from "./employee-builder-parts.js";
import {
  AreaPathSchema,
  AttemptFactSchema,
  FactRemoveSchema,
  FactsSchema,
  FactUpsertSchema,
  MAX_TASK_DEPS,
  MAX_TASK_SPEC_LENGTH,
  OutcomeSchema,
  ProjectSchema,
  SourceSchema,
  TaskFactSchema,
  TaskIdSchema,
} from "./facts.js";
import { FlowchartIdSchema, WAY_OUT } from "./flowchart-ids.js";
import { FlowchartJobSchema, FlowchartJobSettingsSchema, MAX_FLOWCHART_STEPS } from "./flowchart-job.js";
import { FlowchartJobOperationSchema } from "./flowchart-job-operations.js";
import { FlowchartJobProblemSchema, MAX_FLOWCHART_JOB_PROBLEMS } from "./flowchart-job-problem.js";
import { everyStepHolds, FlowchartWayOutSchema, MAX_STEP_TRIES, MAX_STEP_VARIABLES, MAX_WAYS_OUT, StepTriesSchema } from "./flowchart-step-parts.js";
import { IN_A_TRIAL_RUN } from "./flowchart-steps-ai-and-tool.js";
import { MAX_REVIEW_WAITS_FOR_HOURS } from "./flowchart-steps-review-and-feedback.js";
import { MAX_KEPT_FOR_DAYS, MAX_STORAGE_KEY_LENGTH } from "./flowchart-steps-storage.js";
import { FlowchartValueSchema, FlowchartVariableSchema, whyAValueDoesNotFit } from "./flowchart-values.js";
import {
  MultiplayerAnswerMessageSchema,
  MultiplayerBriefMessageSchema,
  MultiplayerEndMessageSchema,
  MultiplayerGiveOutcomeMessageSchema,
  MultiplayerHeardMessageSchema,
  MultiplayerInvitationAnswerMessageSchema,
  MultiplayerInvitationsMessageSchema,
  MultiplayerInviteMessageSchema,
  MultiplayerJoinedMessageSchema,
  MultiplayerPointMessageSchema,
  MultiplayerPointShownMessageSchema,
  MultiplayerSaidMessageSchema,
  MultiplayerHeardTakenMessageSchema,
  MultiplayerSendPointMessageSchema,
  MultiplayerStartSchema,
  MultiplayerStateMessageSchema,
} from "./multiplayer-sessions.js";

/**
 * The protocol version every message carries as `v`. Adding optional fields doesn't change it;
 * changing what a field means, or removing one, does.
 */
export const PROTOCOL_VERSION = 1;

const Version = z.literal(PROTOCOL_VERSION);
const Seq = z.number().int().nonnegative();

const Account = z.object({ id: z.string().min(1), name: z.string() });
const Machine = z.object({ name: z.string().min(1) });

/** Matches a request with its reply or refusal. */
const RequestId = z.string().min(1);

/** A handoff's id. It names the handoff's branch, `isoplan/handoff/<id>`, so it keeps to safe characters. */
const HandoffId = z
  .string()
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase letters, digits and dashes");

/**
 * Whether a path segment is one Windows reads as `.git`: the name before any NTFS stream
 * (`.git::$INDEX_ALLOCATION`), its trailing dots and spaces dropped, in any case, or the 8.3 short
 * name of a folder that starts with `.git`.
 */
export const isGitFolder = (segment: string) => {
  const name = segment.split(":")[0]!.replace(/[. ]+$/, "").toLowerCase();
  return name === ".git" || /^git~\d+$/.test(name);
};

/**
 * One repo a handoff pushed: its path in the session's folder (`.` for the folder itself), remote,
 * branch and commit. A handoff drives git on the receiver's machine, so the path stays inside the
 * folder, out of any `.git` folder (in any spelling Windows reads as one: `.GIT.`, `.git `, `GIT~1`),
 * with no `:` (an NTFS stream, such as `.git::$INDEX_ALLOCATION`), and the remote can't name a transport helper such as `ext::`, which runs a command.
 */
export const HandoffRepoSchema = z.object({
  path: z
    .string()
    .min(1)
    .refine((path) => !/^([\\/]|[A-Za-z]:)/.test(path), "a path relative to the session's folder")
    .refine((path) => !path.split(/[\\/]/).includes(".."), "a path inside the session's folder, with no `..`")
    .refine((path) => !path.startsWith("-"), "a path that doesn't start with `-`, which git would read as an option")
    .refine((path) => !path.split(/[\\/]/).some(isGitFolder), "a path that isn't in a `.git` folder")
    .refine((path) => !path.includes(":"), "a path with no `:`, which Windows reads as a drive or a file's stream")
    .refine((path) => path === "." || !path.split(/[\\/]/).some((part) => part === "" || part === "." || part === ".."), "`.` itself, or a path of named folders, with no empty, `.` or `..` part"),
  remote: z
    .string()
    .min(1)
    .refine((remote) => !/^[A-Za-z0-9+.-]+::/.test(remote), "a remote with no transport helper (`<transport>::`)")
    .refine((remote) => !remote.startsWith("-"), "a remote that doesn't start with `-`, which git would read as an option"),
  branch: z.string().min(1),
  commit: z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, "a full commit hash"),
});

/** The longest task a handoff of its own task (a spin-off) carries (protocol 0.10.0). */
export const MAX_TASK_LENGTH = 4000;

/** A spin-off's task: what the new session is to do, as the person handing over typed it. */
const Task = z.string().trim().min(1).max(MAX_TASK_LENGTH);

/** The longest summary a handoff carries (protocol 0.23.0): one or two short sentences. */
export const MAX_HANDOFF_SUMMARY_LENGTH = 300;

/** The longest title a handoff carries (protocol 0.25.0): one to four plain words. */
export const MAX_HANDOFF_TITLE_LENGTH = 40;

/** A handoff's title for people: one to four plain words naming the work, such as "Refund button". */
const HandoffTitle = z.string().trim().min(1).max(MAX_HANDOFF_TITLE_LENGTH);

/** The longest reason a handover's receiver may give for rejecting it (isoplan-app#469). */
export const MAX_REJECT_REASON_LENGTH = 300;

/**
 * What the receiver gets: the brief, and every repo pushed for it, each on the handoff's own branch,
 * `isoplan/handoff/<id>`. Repos that push to the same remote can't share one, so each after the
 * first has `isoplan/handoff/<id>--<its path, as lowercase letters, digits and dashes>`.
 * `task` (protocol 0.10.0): the handoff is a spin-off, a new task of its own for the new session,
 * and the brief is written for that task; without it, the new session carries on this work.
 * `summary` (protocol 0.23.0): what the receiver will be doing, in one or two plain sentences
 * written for people, where the brief is written for an agent (isoplan-app ADR 0017). Older plugins
 * send none. `title` (protocol 0.25.0): one to four plain words naming the work, for people, where
 * a handover is shown in one line (Claude Code's band, the floor's card, its page's heading). Older
 * plugins send none.
 */
export const HandoffSchema = z
  .object({
    id: HandoffId,
    brief: z.string().min(1),
    repos: z.array(HandoffRepoSchema).min(1),
    task: Task.optional(),
    summary: z.string().trim().min(1).max(MAX_HANDOFF_SUMMARY_LENGTH).optional(),
    title: HandoffTitle.optional(),
  })
  .superRefine((handoff, context) => {
    handoff.repos.forEach((repo, i) => {
      const own = `isoplan/handoff/${handoff.id}`;
      if (repo.branch !== own && !(repo.branch.startsWith(`${own}--`) && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(repo.branch.slice(own.length + 2)))) {
        context.addIssue({ code: "custom", path: ["repos", i, "branch"], message: `the handoff's branch, isoplan/handoff/${handoff.id} or isoplan/handoff/${handoff.id}--<slug>` });
      }
    });
  });

/**
 * The machine's access token from pairing, which an office server that signs people in requires.
 * It refuses a hello without one as `not-paired`, an expired or unknown one as `token-expired`, one
 * whose pairing was revoked or has lapsed as `pairing-ended`, and one for a session another paired
 * machine reports as `forged-hello`. A server that signs nobody in ignores it.
 */
const Token = z.string().min(1).max(200).optional();

// Driven sessions (protocol 0.5.0): a Claude Code session the runner runs on its person's machine,
// which that person drives from the floor: starts, instructs, reads, answers its permission prompts,
// stops and hands back to their terminal (isoplan-app docs/designs/web-session-view.md). The server
// sends `drive` requests and `drive-policy`; the runner sends `driven` messages. Only the session's
// owner acts on it: the server checks, and every `drive` request names who is acting (`by`) so the
// runner checks again.

/** The longest instruction a person may send a driven session, a start's first one included. */
export const MAX_INSTRUCTION_LENGTH = 20000;
/** The longest agent reply a `driven` reply carries; a longer one is cut to fit and marked `cut`. */
export const MAX_REPLY_LENGTH = 20000;
/** The longest full output a `driven` output carries; a longer one is cut to fit and marked `cut`. */
export const MAX_OUTPUT_LENGTH = 200000;
/** The longest summary of what a tool use was for. */
export const MAX_SUMMARY_LENGTH = 500;
/** The longest description of what a permission prompt asks to do. */
export const MAX_PROMPT_LENGTH = 2000;
/** The longest error text or refusal detail. */
export const MAX_DETAIL_LENGTH = 1000;
/** The longest id of a drive request, an instruction, a prompt or a withheld text. */
export const MAX_DRIVE_ID_LENGTH = 100;
/** The longest driven session id. */
export const MAX_DRIVEN_SESSION_ID_LENGTH = 200;
/** The longest room id. */
export const MAX_ROOM_ID_LENGTH = 200;
/** The longest tool name, as Claude Code or an MCP server names it (`mcp__<server>__<tool>`). */
export const MAX_TOOL_NAME_LENGTH = 100;
/** The longest command a `handed-back` gives to continue the session in a terminal. */
export const MAX_COMMAND_LENGTH = 500;
/** The longest folder a `handed-back`, a `folders` or a start names. */
export const MAX_FOLDER_LENGTH = 4096;
/** The most folders a `folders` message lists for one repo. */
export const MAX_REPO_FOLDERS = 5;
/** The most repos a `folders` message lists. */
export const MAX_FOLDER_REPOS = 100;
/** The most remote branches a `folders` message lists for one repo (protocol 0.9.0). */
export const MAX_REPO_BRANCHES = 100;
/** The longest branch name a `folders` or a start names. */
export const MAX_BRANCH_LENGTH = 255;
/** The most room sessions a start names. */
export const MAX_ROOM_SESSIONS = 20;
/** The most driven sessions a `holding` message lists. */
export const MAX_HOLDING = 200;

/** The longest sign-in link a `driven` `claude` carries. */
export const MAX_SIGN_IN_URL_LENGTH = 4000;

/**
 * Claude Code for the terminal on the runner's machine (protocol 0.7.0, #180), as the runner finds
 * it the way it finds it for driven sessions: `ready`, found and signed in, or found with a sign-in
 * `claude auth status` couldn't say; `signed-out`, found, and `claude auth status` says it isn't
 * signed in; `missing`, no claude binary found.
 */
export const ClaudeCliSchema = z.enum(["ready", "signed-out", "missing"]);

/** A drive request's, an instruction's, a prompt's or a withheld text's id. */
const DriveId = z.string().min(1).max(MAX_DRIVE_ID_LENGTH);
/** A driven session, by its id as its facts name it (`claude-code:<uuid>`). */
const DrivenSessionId = z.string().min(1).max(MAX_DRIVEN_SESSION_ID_LENGTH);
/** A room on the floor, by the server's id for it. */
const Room = z.string().min(1).max(MAX_ROOM_ID_LENGTH);
const Instruction = z.string().trim().min(1).max(MAX_INSTRUCTION_LENGTH);
const ToolName = z.string().min(1).max(MAX_TOOL_NAME_LENGTH);
const Detail = z.string().min(1).max(MAX_DETAIL_LENGTH);
/** A folder on the runner's machine, as the runner names it. */
const Folder = z.string().min(1).max(MAX_FOLDER_LENGTH);
/** A branch on a repo's remote, by its name under `refs/heads/`. */
const BranchName = z.string().min(1).max(MAX_BRANCH_LENGTH);
/** The text was longer than its field's limit, so the runner cut it to fit. */
const Cut = z.literal(true).optional();
/** The secret scan matched the text: it only says so, and its owner can release it by this id (drive `release`). */
const Withheld = z.object({ id: DriveId }).optional();

/**
 * The permission mode a driven session runs in: Claude Code's `auto`, the default, or
 * `bypassPermissions`, which skips its permission prompts, for a person who opted in, and only in a
 * project whose office allows it (`drive-policy`).
 */
export const DrivePermissionsSchema = z.enum(["auto", "bypassPermissions"]);

/** Where a new session from the floor opens other than run from the floor (protocol 0.10.0): a start's `mode`, as a take's. */
export const StartModeSchema = z.enum(["terminal", "headless", "orca", "desktop"]);

// Data layer → office server.

/**
 * The first message on a connection: who is reporting, from where, about which session.
 * `employee` (see "Employee builder"): the session is an employee builder's, run in a folder of
 * Isoplan's own in no repo, for the builder-made employee it names. Its `project` then names no
 * folder: `{ id: "local:<machine>/employee-builder/<employee>", name: <the employee's key> }`. A
 * server that reads `employee` routes the session by office, employee and person, and neither keeps
 * nor shows `project`. A server from before drops `employee`, and refuses that project `not-wanted`.
 */
export const HelloMessageSchema = z
  .object({
    type: z.literal("hello"),
    v: Version,
    source: SourceSchema,
    account: Account,
    machine: Machine,
    session: z.string().min(1),
    project: ProjectSchema,
    token: Token,
    employee: EmployeeIdSchema.optional(),
  })
  .superRefine((hello, context) => {
    if (hello.employee === undefined) return;
    const id = /^local:([^/]+)\/employee-builder\/(.+)$/.exec(hello.project.id);
    if (id?.[2] !== hello.employee) context.addIssue({ code: "custom", path: ["project", "id"], message: "an employee builder's session names no folder: local:<machine>/employee-builder/<employee>" });
    if (!ExpertNameSchema.safeParse(hello.project.name).success) context.addIssue({ code: "custom", path: ["project", "name"], message: "an employee builder's session is named by its employee's key" });
  });

/**
 * The first message on a runner's link: the one link per machine that answers requests for its rooms.
 * `orca`: Orca's CLI is on this machine, so a handoff can be taken into Orca (mode `orca`).
 * `desktop` (protocol 0.4.0): Claude Code for the terminal, new enough to hand a session to the Claude
 * app, is on this machine, a Mac or Windows x64, so a handoff can be opened in the Claude app (mode `desktop`).
 * `drive` (protocol 0.5.0): this runner drives sessions from the floor: it takes `drive` requests and
 * `drive-policy`, sends `driven` messages, and takes a handoff as a driven session (mode `driven`). The
 * server sends none of these to a runner that didn't say it. A machine with no claude binary still says
 * it, and refuses each start `no-claude`.
 * `claude` (protocol 0.7.0, #180): Claude Code for the terminal on this machine (ClaudeCli), which
 * driven sessions, a take into a terminal and a headless one all need. A runner that says it says it
 * on every hello, says `driven` `claude` whenever it changes, and takes the `install-claude` and
 * `sign-in-claude` drive requests; the server sends neither to a runner that didn't say it.
 * `starts` (protocol 0.10.0, isoplan-plugin#85): the places other than the floor a new session from
 * the floor can open in on this machine, the start's `mode`: `terminal` and `headless` where this
 * runner can open them, and `orca` and `desktop` only where `orca` and `desktop` are said. The server
 * sends a start with a `mode` only to a runner that says `starts`, and only one of its places: a
 * runner from before 0.10.0 drops the field it doesn't know and would run the session from the floor.
 * `experts` (protocol 0.13.0 to 0.16.0, the relay of experts' questions through the server) is gone:
 * a 0.17.0 runner never says it, and an older runner's hello still parses, with it dropped.
 * `hiddenStarts` (protocol 0.14.0, isoplan-app#315): this runner can start a session from the floor
 * hidden (a start's `hidden`), in a clone Isoplan keeps for itself. The server sends `hidden` only to
 * a runner that says it: a runner from before 0.14.0 drops the field it doesn't know and would start
 * the session in the person's own checkout.
 * `canCreateExpertsFromSuggestions` (protocol 0.15.0, isoplan-app#328): this runner suggests creating
 * an expert where a session would have been helped by one, and creates it when a person confirms
 * (see `expert-creation-suggestion`). It sends `expert-creation-suggestion`,
 * `expert-creation-suggestion-ended` and `expert-creation-progress`, and takes
 * `expert-creation-suggestion-dismissals`, `draft-office-wide-expert-creation-suggestion`,
 * `create-expert-from-suggestion` and `expert-creation-suggestion-ended`; the server sends none of
 * these to a runner that didn't say it.
 * `expertInstances` (protocol 0.17.0, isoplan-app#340): this runner keeps instances of experts set
 * up from their expert records and answers its own sessions' questions from them; it sends and
 * takes the messages of "Expert records and instances" (see `expert-directory`). The server sends
 * none of them to a runner that didn't say it.
 * `sharesWhatExpertInstancesLearn` (protocol 0.18.0, isoplan-app#366): this runner sends what its
 * instances' forks learn to their expert records, and takes what other instances learned, in the
 * messages of "What instances learn". The server sends none of them to a runner that didn't say it.
 * `taskStarts` (protocol 0.19.0, isoplan-app#253): this runner starts a session for a lead's task (a
 * start's `task`), in a worktree of its own beside the lead's folder, with a brief it writes. The
 * server sends `task` only to a runner that says it: one from before would drop the field and start
 * a session with no task.
 * `employees` (isoplan-app#341): this runner runs employees: it publishes their job definitions,
 * says how their runs go, sends their drafts, takes their owner's decisions and says how finishing
 * an approved draft goes, suggests making an employee, and makes one from the floor, in the
 * messages of "Employees". The server sends none of them to a runner that didn't say it.
 * `employeeBuilder` (isoplan-app#449): this runner runs builder-made employees, whose jobs are
 * flowcharts, and starts employee builder sessions, in the messages of "Employee builder". It says
 * it only beside `expertInstances`, `employees` and `drive`. The server sends none of them to a
 * runner that didn't say it.
 * `sessionSharing` (isoplan-app#466): this machine's own choice of session sharing, from its
 * config.json, or null while it takes the office's default. A runner that says it, either way, takes
 * the `session-sharing` and `handovers` messages; the server sends neither to a runner that didn't.
 * `multiplayer` (isoplan-app#530): this runner can start a colleague's session in a multiplayer session
 * (a drive `start` with `multiplayer`) and show its person's invitations to one
 * (`multiplayer-invitations`). The server sends neither to a runner that didn't say it. It says it only
 * beside `drive`.
 * `multiplayerInCodex` (isoplan-app#490, isoplan-app#530): a Codex session here can take part in one too:
 * its person can join in one they have open (the `session` of `multiplayer-invitation-answer`). It says
 * it only beside `multiplayer`, and whether or not anyone uses Codex on this machine. Someone who uses
 * only Codex can't be invited while their Isoplan is too old to say it.
 * `agreesOnConflicts` (isoplan-app#490): for a session of this machine whose window is closed, this runner
 * answers `conflict-check`, and `conflict-told` once it is `agreed`, from the session's folder
 * (conflict-between-agents.ts). The server sends it neither otherwise.
 */
export const RunnerHelloMessageSchema = z.object({
  type: z.literal("runner"),
  v: Version,
  account: Account,
  machine: Machine,
  token: Token,
  orca: z.boolean().optional(),
  desktop: z.boolean().optional(),
  drive: z.boolean().optional(),
  claude: ClaudeCliSchema.optional(),
  starts: z.array(StartModeSchema).max(4).optional(),
  hiddenStarts: z.literal(true).optional(),
  canCreateExpertsFromSuggestions: z.literal(true).optional(),
  expertInstances: z.literal(true).optional(),
  sharesWhatExpertInstancesLearn: z.literal(true).optional(),
  taskStarts: z.literal(true).optional(),
  employees: z.literal(true).optional(),
  employeeBuilder: z.literal(true).optional(),
  sessionSharing: z.boolean().nullable().optional(),
  multiplayer: z.literal(true).optional(),
  multiplayerInCodex: z.literal(true).optional(),
  agreesOnConflicts: z.literal(true).optional(),
});

/** All of the session's facts. Sent on connect and on repair. */
export const FullMessageSchema = z.object({
  type: z.literal("full"),
  v: Version,
  seq: Seq,
  facts: FactsSchema,
});

/** What changed since the last message. `seq` goes up by one per message, so a gap shows. */
export const ChangesMessageSchema = z.object({
  type: z.literal("changes"),
  v: Version,
  seq: Seq,
  upsert: FactUpsertSchema,
  remove: FactRemoveSchema,
});

/** The longest message an owner sends their open session from the floor (protocol 0.8.0 on). */
export const MAX_OWNER_MESSAGE_LENGTH = 20000;

/**
 * Why an owner-message didn't reach its session (protocol 0.8.0 on), on its `unavailable` refusal:
 * `not-owner`, it came from someone other than the session's owner; `detached`, the session is seen
 * only through the wake hook, with no plugin in it to pass the message on; `no-submit`, its Claude
 * Code build can't take a message from a plugin; `ended`, the session has ended or moved on (a
 * /clear); `dropped`, Claude Code didn't let the message in (a hook or its own limits); `no-answer`,
 * the plugin in the session never said whether it took the message (the session may have closed).
 */
export const OwnerMessageRefusalSchema = z.enum(["not-owner", "detached", "no-submit", "ended", "dropped", "no-answer"]);

// Experts (protocol 0.13.0): read-only agents, each grounded in one repo, which any session in an
// office that holds that repo may ask (ask_expert). From 0.17.0 each computer keeps its own instance
// of an expert, set up from its expert record, and answers its own sessions' questions from it (see
// "Expert records and instances"). These shared pieces come before the messages that use them.

/** The most experts a session is told it may ask (protocol 0.13.0). */
export const MAX_EXPERTS = 20;
/** The longest subject an expert lists: what to ask it about, and before which changes. */
export const MAX_EXPERT_SUBJECT_LENGTH = 1000;
/**
 * The longest answer an expert's reply carries, citation block included: the hooks' ANSWER_MAX (mod
 * ask/text.ts), so quote() never cuts it. The runner cuts the answer's body to fit, never the block.
 */
export const MAX_EXPERT_ANSWER_LENGTH = 8000;

/** An expert's name, as its file is named: `~/.claude/isoplan/experts/<name>.json`. */
export const ExpertNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/, "lowercase letters, digits and dashes, at most 63");
/** A full commit hash, as a handoff repo's. */
const Commit = z.string().regex(/^([0-9a-f]{40}|[0-9a-f]{64})$/, "a full commit hash");
const Subject = z.string().trim().min(1).max(MAX_EXPERT_SUBJECT_LENGTH);

/**
 * Every situation ask_expert tells its agent about, by a stable code. `EXPERT_NOT_SET_UP` (protocol
 * 0.17.0): this computer has no instance of the expert yet, so its set-up is offered. No 0.17.0 side
 * sends `EXPERT_QUEUED` or `EXPERT_DROPPED`; an office from before 0.17.0 may still send them in a
 * late end. `EXPERT_QUESTION_HELD` is gone (0.17.0): a runner made it, and no office ever sent it.
 */
export const ExpertCodeSchema = z.enum([
  "EXPERT_RUNNER_UNREACHABLE",
  "EXPERT_UNKNOWN",
  "EXPERT_CAP",
  "EXPERT_PLUGIN_OLD",
  "EXPERT_NOT_SET_UP",
  "EXPERT_QUEUED",
  "EXPERT_STARTING",
  "EXPERT_FORK_FAILED",
  "EXPERT_DROPPED",
]);

/** The most folders or globs an expert's area names (protocol 0.15.0). */
export const MAX_AREA_PATHS = 20;

/**
 * An expert's name as people read it, from its key: the key's words, split on dashes, each
 * capitalised, then "Expert" (`pairing` is "Pairing Expert", `pairing-tokens` "Pairing Tokens Expert").
 */
export const expertDisplayName = (key: string) =>
  [...key.split("-").filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)), "Expert"].join(" ");

/**
 * An employee's name as people read it, from its key (isoplan-app#341): the key's words, split on
 * dashes, each capitalised, with nothing after them (`adams-outreach` is "Adams Outreach").
 */
export const employeeDisplayName = (key: string) =>
  key.split("-").filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(" ");

/**
 * One expert a session may ask: `repo` is its project's short name, `host` a person's name: the
 * hosting person's until 0.17.0, and from 0.17.0 the expert's owner's, kept so an older plugin still
 * parses it.
 */
export const ExpertRightSchema = z.object({ name: ExpertNameSchema, subject: Subject, repo: z.string().min(1), host: z.string() });

/** A cap on the answers a machine gives: a room's per hour, the owner's per day, or the owner's tokens per day. */
export const CapSchema = z.enum(["room-hour", "owner-day", "owner-tokens"]);

/** The answer to a request, carrying the request's id and kind. */
export const ReplyMessageSchema = z.discriminatedUnion("kind", [
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("answer-question"), answer: z.string().min(1) }),
  // `fallback`: the fork couldn't write the brief, so `brief` is only the runner's note of what was
  // pushed, and the server writes the rest from the room's feed. The branch is pushed either way.
  // `cap`: the cap that stopped the fork running, when that is why, named as in an over-cap refusal.
  // `noClaude` (protocol 0.4.0): the fork couldn't run because the machine has no claude binary.
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("write-brief"), handoff: HandoffSchema, fallback: z.literal(true).optional(), cap: CapSchema.optional(), noClaude: z.literal(true).optional() }),
  // The owner's answer reached the question that was waiting for it. `closed`: the session never said
  // whether it took the answer, but the question has closed, by this answer or the terminal's. `late`:
  // it took the answer after this request was refused for taking too long, so this reply follows that
  // refusal, with the same id.
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("owner-answer"), closed: z.literal(true).optional(), late: z.literal(true).optional() }),
  // The owner's message went into their session as a turn of its own (protocol 0.8.0 on). With
  // `queued`, it hasn't gone in yet: the session accepted it to run after the running turn.
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("owner-message"), queued: z.literal(true).optional() }),
  // The handoff's session is in front in Orca now (protocol 0.3.8); one that couldn't be is refused `unavailable`.
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("focus") }),
  // The take went into the session as its next turn (isoplan-app#466), `queued` behind its running
  // turn; `notHere`: the session isn't open on this machine. One that couldn't is refused `unavailable`.
  z.object({ type: z.literal("reply"), v: Version, id: RequestId, kind: z.literal("take-in-session"), queued: z.literal(true).optional(), notHere: z.literal(true).optional() }),
]);

/**
 * A request the machine won't answer, sent in place of its reply. `over-cap` names the cap it would
 * go over. `withheld` means the secret scan matched; the reply follows if the owner releases it.
 * `unavailable` is anything else that stops the room answering now, such as its checkout being gone,
 * its lead being mid-turn or a push being rejected.
 */
export const RefusalMessageSchema = z.discriminatedUnion("reason", [
  z.object({
    type: z.literal("refusal"),
    v: Version,
    id: RequestId,
    reason: z.literal("over-cap"),
    cap: CapSchema,
  }),
  // `file`: what was withheld is the handoff's commit, whose added lines in that file matched (the
  // pattern itself stays on the machine); without it, the brief or answer. With several matches, or
  // several repos (#56), it names every such file by its path in the session's folder, joined by ", ".
  // `held`: how many files `file` names, as a path may itself hold ", " (protocol 0.3.5 on).
  // `unchecked`: files the commit adds that the scan can't read (binary), named so the owner knows.
  z.object({
    type: z.literal("refusal"),
    v: Version,
    id: RequestId,
    reason: z.literal("withheld"),
    file: z.string().min(1).optional(),
    held: z.number().int().positive().optional(),
    unchecked: z.array(z.string().min(1)).optional(),
  }),
  // `code` (protocol 0.8.0 on): on an owner-message's refusal, why, for the floor to tell apart.
  z.object({ type: z.literal("refusal"), v: Version, id: RequestId, reason: z.literal("unavailable"), detail: z.string().min(1), code: OwnerMessageRefusalSchema.optional() }),
]);

/**
 * The sender's session handed its room over with the command: its agent wrote the brief and pushed.
 * `to` is the receiver as the sender named them, for the server to find in the office.
 */
export const HandOverMessageSchema = z.object({
  type: z.literal("hand-over"),
  v: Version,
  to: z.string().min(1),
  handoff: HandoffSchema,
});

/**
 * The sender's session asks, before it pushes, whether a hand-over with this id to `to` would be
 * taken: the server answers hand-over-ready, or an error saying why not. `task` (protocol 0.10.0):
 * the hand-over will be a spin-off with this task, the same as its handoff's `task`.
 */
export const HandOverCheckMessageSchema = z.object({
  type: z.literal("hand-over-check"),
  v: Version,
  to: z.string().min(1),
  handoff: HandoffId,
  task: Task.optional(),
});

/** The receiver's session asks for the handoff a take code stands for. */
export const TakeMessageSchema = z.object({
  type: z.literal("take"),
  v: Version,
  code: z.string().min(1),
});

/**
 * The receiver took the handoff and joins its room. Each step that failed is listed with the repo it
 * was for and the end of its output; a failed setup step doesn't stop the session opening. From a runner, `session` is the
 * session it opened, which joins the room; without one no session opened (no clone to work in, or
 * no terminal), so the handoff is still there to take. From a session, the session itself joins.
 * `clone` is a missing repo under the folder whose git clone failed.
 */
export const TakenMessageSchema = z.object({
  type: z.literal("taken"),
  v: Version,
  handoff: HandoffId,
  session: z.string().min(1).optional(),
  failures: z.array(
    z.object({
      step: z.enum(["worktree", "clone", "setup", "checkout", "open"]),
      repo: z.string().min(1).optional(),
      output: z.string(),
    }),
  ),
});

/** The longest question a session may ask the room. */
export const MAX_QUESTION_LENGTH = 4000;

/**
 * The receiver's session asks the room it was handed a question (#49), on its own short link with
 * the session's hello: the room's lead, on its owner's machine, answers it. The server answers
 * `asked`, or an error (`ask-refused`) when the session may not ask. `key`, the asking side's own id
 * for this ask, makes a retry of it the same question rather than a second one.
 */
export const AskRoomMessageSchema = z.object({
  type: z.literal("ask-room"),
  v: Version,
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
  key: z.string().min(1).max(100).optional(),
});

/** The asking session polls a question it asked: the server answers `asked`. */
export const AskCheckMessageSchema = z.object({
  type: z.literal("ask-check"),
  v: Version,
  question: RequestId,
});

/**
 * The asking session's agent was shown how a question ended (answered or dropped): the server stops
 * sending it again.
 */
export const AskedAckMessageSchema = z.object({
  type: z.literal("asked-ack"),
  v: Version,
  question: RequestId,
});

/**
 * A session asks an expert a question (protocol 0.13.0), on its own short link with the session's
 * hello, as ask-room is. `key` is the tool call's id: asked again under it, it is the same question.
 * `blocking`: the agent waits a few seconds for the answer. The server answers `asked`, or an error
 * whose code is `EXPERT_UNKNOWN`, `EXPERT_CAP` or `EXPERT_PLUGIN_OLD` (or `ask-refused` and the
 * pairing codes, as for ask-room). It is a message of its own, not an ask-room with an expert, so a
 * server from before experts refuses it rather than asking a room. The session then polls it with
 * ask-check and acks its end with asked-ack, as for a room question.
 * From 0.17.0 a server answers it only with an error `EXPERT_PLUGIN_OLD`, and a 0.17.0 plugin never
 * sends it: it asks its own computer's instance of the expert (see `expert-question`).
 */
export const AskExpertMessageSchema = z.object({
  type: z.literal("ask-expert"),
  v: Version,
  expert: ExpertNameSchema,
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
  blocking: z.boolean(),
  key: z.string().min(1).max(100),
});

// Tasks and attempts (protocol 0.19.0, isoplan-app ADR 0014; TaskFactSchema): a session sends these
// with its own hello, as it asks an expert. Each carries `key`, the sending side's own id for it: sent
// again under the same key, from the same session, it is the same create, start or message, answered
// as the first was and never applied twice. The server answers each with `task`, or `task-refused`.

/** The longest key a task message carries. */
export const MAX_TASK_KEY_LENGTH = 100;
/** The longest text a task message carries: a report's three sentences, or an escalation's reason. */
export const MAX_TASK_MESSAGE_LENGTH = 4000;

const TaskKey = z.string().min(1).max(MAX_TASK_KEY_LENGTH);

/** The sending session, as a lead, creates a task: `spec`, and `deps`, the tasks of its own that must be done first. */
export const TaskCreateMessageSchema = z.object({
  type: z.literal("task-create"),
  v: Version,
  key: TaskKey,
  spec: z.string().trim().min(1).max(MAX_TASK_SPEC_LENGTH),
  deps: z.array(TaskIdSchema).max(MAX_TASK_DEPS),
});

/**
 * The task's lead starts an attempt at `task`, by `session`, which then owns the task. Refused while
 * another attempt owns it and hasn't ended, once the task is settled, and until its deps are done.
 */
export const AttemptStartMessageSchema = z.object({
  type: z.literal("attempt-start"),
  v: Version,
  key: TaskKey,
  task: TaskIdSchema,
  session: z.string().min(1),
});

/** The most files a report names as changed (isoplan-app#360). */
export const MAX_REPORT_FILES = 100;
/** The longest path of a file a report names, and the longest pull request link. */
export const MAX_REPORT_PATH_LENGTH = 500;

/**
 * A message that moves `task`, from the session of `attempt`, refused unless that attempt owns the
 * task and hasn't ended. `report`, with an `outcome`: `succeeded` settles the task done; `failed`
 * counts toward MAX_FAILED_ATTEMPTS, after which the task fails, and leaves it ready for another
 * attempt before that. Either ends the attempt, so a second report from it is refused
 * `attempt-ended`. A report may name the `files` it changed and its pull request (`pr`, an http
 * link) (isoplan-app#360). `escalation`, with no outcome, files or pull request: the attempt is
 * blocked and its lead must act, so the task waits; `text` is its reason, and it may carry
 * `details` (isoplan-app#363). The lead is sent it (`task-escalation`).
 */
export const TaskMessageSchema = z
  .object({
    type: z.literal("task-message"),
    v: Version,
    key: TaskKey,
    task: TaskIdSchema,
    attempt: TaskIdSchema,
    kind: z.enum(["report", "escalation"]),
    outcome: OutcomeSchema.optional(),
    text: z.string().trim().min(1).max(MAX_TASK_MESSAGE_LENGTH),
    files: z.array(z.string().trim().min(1).max(MAX_REPORT_PATH_LENGTH)).max(MAX_REPORT_FILES).optional(),
    pr: z.url({ protocol: /^https?$/ }).max(MAX_REPORT_PATH_LENGTH).optional(),
    details: z.string().trim().min(1).max(MAX_TASK_MESSAGE_LENGTH).optional(),
  })
  .superRefine((message, context) => {
    if ((message.kind === "report") !== (message.outcome !== undefined)) context.addIssue({ code: "custom", path: ["outcome"], message: "a report has an outcome, and an escalation none" });
    if (message.kind === "escalation" && (message.files !== undefined || message.pr !== undefined)) context.addIssue({ code: "custom", path: ["files"], message: "only a report names files and a pull request" });
    if (message.kind === "report" && message.details !== undefined) context.addIssue({ code: "custom", path: ["details"], message: "only an escalation has details" });
  });

/**
 * The task's lead asks for a session to be started for `task` (isoplan-app#253, ADR 0014): a new
 * attempt, worked on by a headless session the lead's own Isoplan app runs as a driven session, in
 * a worktree of its own beside the lead's folder, whose first instruction is a brief with the task,
 * its attempt and the protocol's rules. Only a lead its person allowed to start sessions, or whose
 * person always allows it, may: otherwise it is refused `not-allowed`. While the lead has its
 * person's cap of sessions running (its tasks' open attempts), the start waits, and goes once one of
 * them settles. Answered `task`, with `start`; refused as an attempt-start is, and `not-allowed`,
 * `no-machine` or `start-failed`. A start answered `waiting` is answered again under its key once it
 * went or didn't, down the lead's data layer link: `task` with `start` `started`, or `task-refused`.
 */
export const TaskStartMessageSchema = z.object({
  type: z.literal("task-start"),
  v: Version,
  key: TaskKey,
  task: TaskIdSchema,
});

/**
 * The task's lead cancels. With `attempt`, only that attempt, which owns the task and hasn't ended,
 * as when its session went off course: the attempt is cancelled and the task is ready for another, and
 * a cancelled attempt doesn't count toward MAX_FAILED_ATTEMPTS. One whose session stopped without
 * reporting comes failed instead, as the stop counted (isoplan-app#363). Without it, the task:
 * it is cancelled, and so is its attempt if that hasn't ended.
 */
export const TaskCancelMessageSchema = z.object({
  type: z.literal("task-cancel"),
  v: Version,
  key: TaskKey,
  task: TaskIdSchema,
  attempt: TaskIdSchema.optional(),
});

/**
 * The lead's agent was shown the report of `attempt` (isoplan-app#360), as a note or a turn of its
 * own: the server stops sending its `task-report` again.
 */
export const TaskReportAckMessageSchema = z.object({
  type: z.literal("task-report-ack"),
  v: Version,
  attempt: TaskIdSchema,
});

/** The longest answer a lead gives a question from one of its sessions (isoplan-app#361). */
export const MAX_LEAD_ANSWER_LENGTH = 8000;

/**
 * A session started for a task asks its lead a question (isoplan-app#361, ADR 0014), from the
 * session of `attempt`, which owns `task` and hasn't ended, then ends its turn. `key` is the tool
 * call's id: asked again under it, it is the same question. Answered `asked` with `lead`: `queued`
 * while the lead's link is down, `asking` once the lead was sent it (`lead-question`); or refused as
 * a task-message is. Its answer comes down the session's own link as an `asked`, again until it is
 * acked (`asked-ack`), as for a room question. A question whose attempt ended before an answer is
 * dropped and not sent: the session has ended its attempt, so it waits for nothing.
 */
export const AskLeadMessageSchema = z.object({
  type: z.literal("ask-lead"),
  v: Version,
  key: TaskKey,
  task: TaskIdSchema,
  attempt: TaskIdSchema,
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
});

/** The lead's agent was shown the `lead-question` `question` (isoplan-app#361): the server stops sending it again. */
export const LeadQuestionAckMessageSchema = z.object({
  type: z.literal("lead-question-ack"),
  v: Version,
  question: RequestId,
});

/**
 * The lead answers `question`, asked of it by one of its sessions (isoplan-app#361), from its live
 * session. `key` is the tool call's id. Answered `asked`, the question as it stands: `answered`, with
 * the first answer it was given; or refused `unknown-question`, when no question of that id was asked
 * of this session, or `attempt-ended`, when the asker's attempt ended first.
 */
export const LeadReplyMessageSchema = z.object({
  type: z.literal("lead-reply"),
  v: Version,
  key: TaskKey,
  question: RequestId,
  answer: z.string().trim().min(1).max(MAX_LEAD_ANSWER_LENGTH),
});

/** The longest message a lead, or its person from the floor, sends a session it started (isoplan-app#362). */
export const MAX_LEAD_MESSAGE_LENGTH = 8000;

/**
 * The lead messages the session of `attempt`, one of its own (isoplan-app#362, ADR 0014), to steer it
 * or give it follow-up work. `key` is the tool call's id: sent again under it, it is the same message.
 * While the attempt owns its task and hasn't ended, the message waits for the session's turn to end
 * (`turn-end`). Once it has ended, reported or cancelled, and the task is done or ready, the message
 * starts a follow-up: a new attempt at the task, in the same session (`follow-up`). Answered `task`,
 * with `message`, saying which; or refused `not-lead`, when another session leads the task,
 * `not-owner`, when a later attempt owns it, `settled`, when it failed or was cancelled, or
 * `session-gone`, when the office no longer holds the session for a follow-up.
 */
export const MessageSessionMessageSchema = z.object({
  type: z.literal("message-session"),
  v: Version,
  key: TaskKey,
  attempt: TaskIdSchema,
  text: z.string().trim().min(1).max(MAX_LEAD_MESSAGE_LENGTH),
});

/** The session's agent was shown the `lead-message` `message` (isoplan-app#362): the server stops sending it again. */
export const LeadMessageAckMessageSchema = z.object({
  type: z.literal("lead-message-ack"),
  v: Version,
  message: RequestId,
});

/** The lead's agent was shown the `task-escalation` `escalation` (isoplan-app#363): the server stops sending it again. */
export const TaskEscalationAckMessageSchema = z.object({
  type: z.literal("task-escalation-ack"),
  v: Version,
  escalation: RequestId,
});

/** The most sessions a person may let one lead have running at once (isoplan-app#253). */
export const MAX_LEAD_CAP = 20;

/** The most options a decision gate offers (isoplan-app#363). */
export const MAX_GATE_OPTIONS = 4;
/** The longest label of a gate's option. */
export const MAX_GATE_LABEL_LENGTH = 100;
/** The longest description of a gate's option. */
export const MAX_GATE_DESCRIPTION_LENGTH = 500;

/**
 * A decision gate (isoplan-app#363, ADR 0014): a hold only a person opens, from the floor, by
 * picking one of its options, under the needs-you beacon on the asking agent. `key` is the tool
 * call's id: sent again under it, it is the same gate. Either from the session of `attempt`, which
 * owns `task` and hasn't ended, with its `options` (2 to MAX_GATE_OPTIONS, each label its own): the
 * task and the attempt are held, `needs-you`, until a person picks one; or from a lead its person
 * allowed to start sessions, asking to run `sessions` at once, more than its cap, with no task,
 * attempt or options: its person is offered to allow that many, which raises this lead's cap, or to
 * keep the cap. `question` says what is to be decided and why. Answered `gate`, `open`; or refused
 * as a task-message is, `gate-open` while a gate of the same attempt, or the lead's for sessions, is
 * open, `not-allowed` for a lead not allowed to start sessions, and `within-cap` when its cap allows
 * that many already. Once a person picks, or the gate's words were deleted before one did, `gate`
 * comes down the asker's own link, again until it acks it (`gate-ack`); a gate whose attempt ended
 * first is dropped, and not sent, as the session has ended its attempt.
 */
export const TaskGateMessageSchema = z
  .object({
    type: z.literal("task-gate"),
    v: Version,
    key: TaskKey,
    question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
    task: TaskIdSchema.optional(),
    attempt: TaskIdSchema.optional(),
    options: z
      .array(z.object({ label: z.string().trim().min(1).max(MAX_GATE_LABEL_LENGTH), description: z.string().trim().min(1).max(MAX_GATE_DESCRIPTION_LENGTH).optional() }))
      .min(2)
      .max(MAX_GATE_OPTIONS)
      .optional(),
    sessions: z.number().int().min(2).max(MAX_LEAD_CAP).optional(),
  })
  .superRefine((m, context) => {
    const forTask = m.task !== undefined && m.attempt !== undefined && m.options !== undefined && m.sessions === undefined;
    const forSessions = m.sessions !== undefined && m.task === undefined && m.attempt === undefined && m.options === undefined;
    if (!forTask && !forSessions) context.addIssue({ code: "custom", path: ["sessions"], message: "a gate names its task, attempt and options, or only how many sessions" });
    if (m.options && new Set(m.options.map((o) => o.label)).size !== m.options.length) context.addIssue({ code: "custom", path: ["options"], message: "each option's label is its own" });
  });

/** The asking session's agent was shown how the gate `gate` ended (isoplan-app#363): the server stops sending it again. */
export const GateAckMessageSchema = z.object({
  type: z.literal("gate-ack"),
  v: Version,
  gate: RequestId,
});

// Expert creation suggestions (protocol 0.15.0, isoplan-app#328, ADR 0013): a runner notices, from a
// session's area facts, when the session would have been helped by an expert on one folder of its
// repo. It drafts one on its machine, with no hooks, checks the draft for secrets there (a match means
// no suggestion), and suggests creating it once (`expert-creation-suggestion`). Anyone signed in to
// the office may open it on the floor, change what they like, and press Make expert: the server sends
// `create-expert-from-suggestion` to one of that person's own connected runners, which writes the
// expert file and says how creating it goes (`expert-creation-progress`). An area several sessions
// search within a week becomes an office-wide expert creation suggestion, which the server asks the
// runner of the latest of them to draft (`draft-office-wide-expert-creation-suggestion`). The server
// tells each such runner its person's dismissed areas (`expert-creation-suggestion-dismissals`), and
// the runner that sent a suggestion how it ended (`expert-creation-suggestion-ended`). A runner that
// can says `canCreateExpertsFromSuggestions` in its hello. The server sends it
// `expert-creation-suggestion-dismissals` once its hello is let in, even an empty one, and the runner
// sends no `expert-creation-suggestion`, `expert-creation-suggestion-ended` or
// `expert-creation-progress` on a connection before that connection's first
// `expert-creation-suggestion-dismissals`, so a server from before expert creation suggestions, which
// sends none, is never sent one.

/** The most sessions a `draft-office-wide-expert-creation-suggestion` names. */
export const MAX_EXPERT_CREATION_SUGGESTION_SESSIONS = 20;
/** The most dismissed areas an `expert-creation-suggestion-dismissals` lists. */
export const MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS = 1000;

/**
 * An expert creation suggestion's id, which the floor's link names
 * (`/?expert-creation-suggestion=<id>`), so it keeps to letters, digits, `_` and `-`: the runner's own
 * random id for a session's suggestion, or the `draft-office-wide-expert-creation-suggestion`'s
 * `request` for an office-wide one.
 */
const ExpertCreationSuggestionId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");
/**
 * The model an expert grounds with, as Claude Code's `--model` takes it (`sonnet`,
 * `claude-opus-5-5`, `claude-sonnet-4-5[1m]`): kept to characters no shell reads, starting with a
 * letter or digit, as it goes into a command on the runner's machine.
 */
const Model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/, "a model name: letters, digits and . _ : / [ ] -, starting with a letter or digit, at most 200");
/** The proof question an expert must answer before it answers anyone, and the answer expected. */
const Proof = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
  answer: z.string().trim().min(1).max(MAX_EXPERT_ANSWER_LENGTH),
});
/** What an expert covers: folders and globs in its repo (AreaPathSchema). */
const Area = z.array(AreaPathSchema).min(1).max(MAX_AREA_PATHS);

/**
 * A runner suggests creating an expert (protocol 0.15.0), once per session and folder, for a session
 * in a repo the office takes. `session` is the session that showed the need (for an office-wide one,
 * the latest that searched the area), `project` its repo, and `folder` the folder whose signals passed
 * their threshold, which dismissals name. `scope`: `session`, from that session's own signals, or
 * `office`, in answer to a `draft-office-wide-expert-creation-suggestion`, whose `request` is then its
 * `id`. The draft: `key`, the expert's name (shown as `expertDisplayName(key)`), `subject`, `area`
 * and `proof`, as the runner's local model wrote them and the secret check passed them. `why`, the
 * signals that passed their thresholds, each other one 0: `share`, the share of the session's context
 * spent reading and searching the folder (0 to 1), and `tokens`, those tokens, which are one signal;
 * `minutes`, the time spent there; `corrections`, the person's corrections there. `repetition`
 * (from 0.16.0, a session's suggestion only), what was done in its area again, which suggested it:
 * its `folder`, the file read most, was read in `readings` turns over `sessions` sessions, the
 * area's `files` read again with it; or its folder was searched `searches` times. An older runner
 * sends none, and an older side ignores it. `at`: when it was suggested. Of its text, only these
 * leave the machine, under ADR 0004's case for an expert creation suggestion's draft.
 */
export const ExpertCreationSuggestionRepetitionSchema = z.union([
  z.object({ readings: z.number().int().min(2), sessions: z.number().int().positive(), files: z.number().int().positive() }),
  z.object({ searches: z.number().int().positive() }),
]);

export const ExpertCreationSuggestionMessageSchema = z.object({
  type: z.literal("expert-creation-suggestion"),
  v: Version,
  id: ExpertCreationSuggestionId,
  session: z.string().min(1),
  project: ProjectSchema,
  folder: AreaPathSchema,
  scope: z.enum(["session", "office"]),
  key: ExpertNameSchema,
  subject: Subject,
  area: Area,
  proof: Proof,
  why: z.object({
    share: z.number().min(0).max(1),
    tokens: z.number().int().nonnegative(),
    minutes: z.number().nonnegative(),
    corrections: z.number().int().nonnegative(),
  }),
  repetition: ExpertCreationSuggestionRepetitionSchema.optional(),
  at: z.iso.datetime({ offset: true }),
});

/**
 * A runner ends its expert creation suggestion `id` itself (protocol 0.15.0): `withdrawn`, it took the
 * suggestion back before anyone created the expert or dismissed it; `no-draft`, it couldn't draft the
 * office-wide suggestion the `draft-office-wide-expert-creation-suggestion` of that id asked for (the
 * secret check matched, or its model gave no usable draft).
 */
export const RunnerExpertCreationSuggestionEndedMessageSchema = z.object({
  type: z.literal("expert-creation-suggestion-ended"),
  v: Version,
  id: ExpertCreationSuggestionId,
  why: z.enum(["withdrawn", "no-draft"]),
});

/**
 * Where creating an expert stands on the runner that took the `create-expert-from-suggestion` request
 * `request`, for the expert creation suggestion `expertCreationSuggestionId` (protocol 0.15.0), sent
 * as each state is reached: `cloning`, it prepares the expert's own clone of the repo; `grounding`,
 * the expert reads what its subject rests on, as any expert grounds (its area decides only which
 * folders it covers, for expert creation suggestions); `proof`, it answers its
 * proof question; `ready`, it answers questions; `failed`, it stopped, with `detail` in the runner's
 * own words (no checkout of the repo on this machine, a key already used here, a failed proof).
 */
export const ExpertCreationProgressStateSchema = z.enum(["cloning", "grounding", "proof", "ready", "failed"]);
export const ExpertCreationProgressMessageSchema = z.object({
  type: z.literal("expert-creation-progress"),
  v: Version,
  request: RequestId,
  expertCreationSuggestionId: ExpertCreationSuggestionId,
  state: ExpertCreationProgressStateSchema,
  detail: Detail.optional(),
});

// An employee's job (isoplan-app#341): what an employee is set up to do and when, as its owner's job
// file says it. An employee's definition in its expert record carries its job, so these shared
// pieces come before the definition; the messages are under "Employees".

/**
 * The built-in Claude Code tools a job may list: none of them sends, posts, merges, pays, runs a
 * command or writes a file, so Bash and the tools that write files stay outside every job. `Read` is
 * always among a job's tools, as grounding reads the job's documents with it.
 */
export const JOB_BUILT_IN_TOOLS = ["Read", "Grep", "Glob", "Agent", "WebSearch", "WebFetch"] as const;
/** The most tools a job lists for its runs, and the most for what happens after approval. */
export const MAX_JOB_TOOLS = 50;
/** The longest name of a tool a job lists. */
export const MAX_JOB_TOOL_NAME_LENGTH = 200;

/** A skill's name as its person typed it, without the slash: `outreach`, `isoplan:take`. */
const SkillName = z.string().regex(/^[a-z0-9][a-z0-9:_-]{0,99}$/, "a skill's name without its slash: lowercase letters, digits and : _ -, at most 100");
const McpToolName = /^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/;
const SkillToolName = /^Skill\(([^()]*)\)$/;

/**
 * One tool a job lists, named as Claude Code's `--allowedTools` names it: one of
 * JOB_BUILT_IN_TOOLS; one tool of its owner's own MCP connections, `mcp__<server>__<tool>`
 * (`mcp__claude_ai_Gmail__create_draft`), never a whole server; or one of its owner's own skills,
 * `Skill(<name>)` (`Skill(outreach)`). Isoplan's own tools (`mcp__isoplan__ask_expert` and
 * `mcp__isoplan__leave_draft`) come with every job and are never listed. Whether its owner's
 * computer has an MCP tool or a skill is checked there, when the job is.
 */
export const JobToolSchema = z
  .string()
  .max(MAX_JOB_TOOL_NAME_LENGTH)
  .superRefine((name, context) => {
    if (name.toLowerCase().startsWith("mcp__isoplan__")) return context.addIssue({ code: "custom", message: "Isoplan's own tools come with every job, so a job never lists them" });
    const skill = SkillToolName.exec(name)?.[1];
    const named = (JOB_BUILT_IN_TOOLS as readonly string[]).includes(name) || McpToolName.test(name) || (skill !== undefined && SkillName.safeParse(skill).success);
    if (!named) context.addIssue({ code: "custom", message: `one of ${JOB_BUILT_IN_TOOLS.join(", ")}, an MCP tool as mcp__<server>__<tool>, or a skill as Skill(<name>): never Bash or a tool that writes files` });
  });
/** The longest brief a job carries. */
export const MAX_JOB_BRIEF_LENGTH = 8000;
/** The most rules a job carries. */
export const MAX_JOB_RULES = 50;
/** The longest rule of a job. */
export const MAX_JOB_RULE_LENGTH = 1000;
/** The most documents, and the most examples, a job names. */
export const MAX_JOB_PATHS = 50;
/** The most drafts one run of a job may leave, and the most an `employee-drafts` carries. */
export const MAX_DRAFTS_PER_RUN = 50;

/** Adds an issue at `path(i)` for each of `values` that an earlier one named. */
const checkEachOnce = (path: (i: number) => (string | number)[], values: readonly string[], context: z.RefinementCtx) => {
  const seen = new Set<string>();
  values.forEach((value, i) => {
    if (seen.has(value)) context.addIssue({ code: "custom", path: path(i), message: `${value} is named once only` });
    seen.add(value);
  });
};

const Weekday = z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);

/**
 * When a job runs: every day, every weekday (Monday to Friday), or once a week on the day `on`,
 * which a weekly job names and no other does; at `at`, 24-hour HH:MM; in `timeZone`, an IANA zone
 * such as `Europe/London`, or, absent, its owner's computer's own.
 */
export const JobScheduleSchema = z
  .object({
    every: z.enum(["day", "weekday", "week"]),
    at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a 24-hour time, HH:MM"),
    on: Weekday.optional(),
    timeZone: z.string().max(100).regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/, "an IANA time zone, such as Europe/London").optional(),
  })
  .superRefine((schedule, context) => {
    if (schedule.every === "week" && schedule.on === undefined) context.addIssue({ code: "custom", path: ["on"], message: "the day a weekly job runs on" });
    if (schedule.every !== "week" && schedule.on !== undefined) context.addIssue({ code: "custom", path: ["on"], message: "only a weekly job names a day" });
  });

/** A job's limits, each absent being its runner's default: minutes and tokens per run and per rolling 24 hours, and drafts per run. */
const JobLimits = z
  .object({
    runMinutes: z.number().int().positive().max(24 * 60),
    dayMinutes: z.number().int().positive().max(24 * 60),
    runTokens: z.number().int().positive(),
    dayTokens: z.number().int().positive(),
    draftsPerRun: z.number().int().positive().max(MAX_DRAFTS_PER_RUN),
  })
  .partial();

/**
 * What happens once its owner approves one of the job's drafts: a fork of the employee's trunk, on
 * its owner's computer only, is given the approved draft (as its owner changed it, where they did),
 * this `brief` and only these `tools` (each once), such as its owner's own mail, to make a mail
 * draft or send it, or their own CRM, to record who was contacted.
 */
export const JobAfterApprovalSchema = z
  .object({
    brief: z.string().trim().min(1).max(MAX_JOB_BRIEF_LENGTH),
    tools: z.array(JobToolSchema).min(1).max(MAX_JOB_TOOLS),
  })
  .superRefine((afterApproval, context) => checkEachOnce((i) => ["tools", i], afterApproval.tools, context));

/**
 * What an employee is set up to do and when (CONTEXT.md: Job), as its owner's job file says it: its
 * `brief` and `rules` as written; the paths in its project of its `documents` and `examples`, which
 * it reads while grounding (never their contents); its `schedule`, and `missedRunWindowMinutes`,
 * how late a missed run still runs (absent: half the gap to the next scheduled time); the `tools`
 * its runs may use (each once, `Read` among them), which may read through its owner's own MCP
 * connections, such as a CRM before drafting; the `experts` it may ask (each once);
 * `afterApproval`, what happens once its owner approves a draft, where anything that sends or
 * changes something outside belongs (absent: its owner finishes each approved draft themselves);
 * `draftsWaitHours`, how long its drafts wait for their owner before they expire; and its `limits`.
 * Any field absent takes its runner's default, and a runner sends only the fields the job file sets,
 * so a default changing on a computer changes no definition.
 */
export const JobSchema = z
  .object({
    brief: z.string().trim().min(1).max(MAX_JOB_BRIEF_LENGTH),
    rules: z.array(z.string().trim().min(1).max(MAX_JOB_RULE_LENGTH)).max(MAX_JOB_RULES),
    documents: z.array(AreaPathSchema).max(MAX_JOB_PATHS),
    examples: z.array(AreaPathSchema).max(MAX_JOB_PATHS),
    schedule: JobScheduleSchema,
    missedRunWindowMinutes: z.number().int().positive().max(7 * 24 * 60).optional(),
    tools: z.array(JobToolSchema).max(MAX_JOB_TOOLS),
    experts: z.array(ExpertNameSchema).max(MAX_EXPERTS),
    afterApproval: JobAfterApprovalSchema.optional(),
    draftsWaitHours: z.number().int().positive().max(30 * 24).optional(),
    limits: JobLimits.optional(),
  })
  .superRefine((job, context) => {
    checkEachOnce((i) => ["tools", i], job.tools, context);
    checkEachOnce((i) => ["experts", i], job.experts, context);
    if (!job.tools.includes("Read")) context.addIssue({ code: "custom", path: ["tools"], message: "Read among them: grounding reads the job's documents with it" });
  });

// Expert records and instances (protocol 0.17.0, isoplan-app#340): an expert's definition is kept in
// its expert record on the office server, which its owner's runner publishes from the expert file
// (`expert-definition`). Every computer whose sessions ask the expert keeps its own instance of it,
// set up from the record, and answers those questions itself: neither a question nor its answer
// leaves the computer, and the server is told only a record of each with no words
// (`expert-question`). A runner that can says `expertInstances` in its hello. The server sends such
// a runner `expert-directory` once that hello is let in, even an empty one, and whenever it changes,
// and sends none of the family to a runner that didn't say it. The runner sends nothing of the
// family on a connection before that connection's first `expert-directory`, so a server from before
// 0.17.0, which sends none, is never sent any. A runner sends the family only while its link is up,
// and counts a message sent only once it went: one that didn't, and one it must send again on a new
// connection, goes after that connection's first `expert-directory`. The server takes a repeat as
// the same message, so sending one again is always safe.
// Ownership is told, never worked out on the runner: the server marks what is this runner's
// person's own with `yours`, and names a person to the runner as the account that runner said hello
// as (`by`), since with sign-in on the server's id for a person isn't the Claude account the runner
// knows itself by.

/** The most expert records an `expert-directory` or an `expert-instance-states` names. */
export const MAX_EXPERT_RECORDS = 1000;
/** The most times an `expert-questions-asked-on-your-other-computers` lists for the last day. */
export const MAX_EXPERT_QUESTION_TIMES_IN_THE_LAST_DAY = 1000;

/** A definition's revision in its expert record: 1 when the record is made, one more at each change. */
const Revision = z.number().int().positive();
/**
 * Which expert record: made by the server when the record is made, so a record made again under the
 * key of a deleted one is told apart from the old one.
 */
export const ExpertRecordIdSchema = z.uuid();
/** The record and revision a computer last had of the definition it publishes. */
const BasedOn = z.object({ expertRecordId: ExpertRecordIdSchema, revision: Revision });
/** A definition's project: one with a remote, never a folder on one computer (`local:`, in any case). */
const ProjectWithARemote = ProjectSchema.refine((project) => !project.id.toLowerCase().startsWith("local:"), "a project with a remote: a definition never names a folder on one computer");

/**
 * What every computer's instance of an expert shares, as its owner's expert file says it: its key;
 * its project, one with a remote, never a folder on one computer (`local:`); its subject; the model
 * it grounds with; the context, in tokens, at which its junior is promoted (`promoteAtTokens`); the
 * folders and globs of its repo it covers (`areas`); and its proof question with the answer expected.
 * `learnedElsewhereTokensPerQuestion` (protocol 0.18.0, isoplan-app#366): the most tokens of what
 * other instances learned that one fork's question carries, and that a new generation's grounding
 * carries; absent is DEFAULT_LEARNED_ELSEWHERE_TOKENS_PER_QUESTION. A runner sends it only when the
 * expert file sets it, so a definition that never set it is the same as before. An owner's computer
 * from before 0.18.0 publishes the definition without it, which the server takes as a change, so
 * every computer of a person is updated.
 * The rest of an expert file is that computer's own, and never leaves it.
 * `job` (isoplan-app#341): the record is an employee's, and this is its job, as its owner's job file
 * says it. An employee's definition has no proof question, since its owner decides every draft, and
 * covers no area (`areas` is []); one without a `job` is an expert's and has its proof, as before.
 * Only a side that takes employees meets a definition with a `job` (see "Employees"), so code that
 * reads a definition's `proof` reads it only where there is no `job`.
 */
export const ExpertDefinitionSchema = z
  .object({
    key: ExpertNameSchema,
    project: ProjectWithARemote,
    subject: Subject,
    model: Model,
    promoteAtTokens: z.number().int().positive(),
    areas: z.array(AreaPathSchema).max(MAX_AREA_PATHS),
    proof: Proof.optional(),
    learnedElsewhereTokensPerQuestion: z.number().int().positive().max(1_000_000).optional(),
    job: JobSchema.optional(),
  })
  .superRefine((definition, context) => {
    if (definition.job === undefined) {
      if (definition.proof === undefined) context.addIssue({ code: "custom", path: ["proof"], message: "an expert's proof question and the answer expected" });
      return;
    }
    if (definition.proof !== undefined) context.addIssue({ code: "custom", path: ["proof"], message: "none for an employee: its owner decides every draft" });
    if (definition.areas.length > 0) context.addIssue({ code: "custom", path: ["areas"], message: "none for an employee: [], as it covers no area" });
  });

/**
 * Where this computer's instance of the expert `key` stands, set up from (or, on its owner's
 * computer, published as) the record `expertRecordId`: `setting-up`, with its `step` (`cloning`,
 * finding this computer's checkout of the project or cloning it; `grounding`; `proof`); `ready`, its
 * junior answers; or `failed`, with its `failure`: `clone`, the project couldn't be cloned, with
 * git's words in `detail`, secret-checked on this computer; `proof`, its proof question failed;
 * `key-used-here`, this computer has its own expert with that key, whose publish was refused
 * `key-taken`, so the record can't be set up here until that one is renamed; `other`, with why in
 * `detail`. `senior`: it has a senior generation, which its junior can ask. `groundingTokens`: its
 * junior's context after grounding. No definition field: the record has it.
 */
export const ExpertInstanceStateSchema = z.object({
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  state: z.enum(["setting-up", "ready", "failed"]),
  step: z.enum(["cloning", "grounding", "proof"]).optional(),
  senior: z.literal(true).optional(),
  groundingTokens: z.number().int().positive().optional(),
  failure: z.object({ why: z.enum(["clone", "proof", "key-used-here", "other"]), detail: Detail.optional() }).optional(),
});

/**
 * One expert record in an `expert-directory`: one whose project an office holds. `owner` is the
 * expert's owner, `yours` marks a record this runner's person owns, `revision` is its definition's
 * revision now, and `groundingTokens` a junior's context after grounding, as an instance last said.
 * `employee` (isoplan-app#341): the record is an employee's, listed only to its owner's runners
 * whose hello said `employees`.
 */
export const ExpertDirectoryEntrySchema = z.object({
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  project: ProjectSchema,
  owner: Account,
  yours: z.literal(true).optional(),
  revision: Revision,
  groundingTokens: z.number().int().positive().optional(),
  employee: z.literal(true).optional(),
});

/** Adds an issue for each entry of the list `field` that names a key an earlier entry named. */
const checkEachKeyOnce = (field: string, entries: { key: string }[], context: z.RefinementCtx) => {
  const seen = new Set<string>();
  entries.forEach((entry, i) => {
    if (seen.has(entry.key)) context.addIssue({ code: "custom", path: [field, i, "key"], message: `the key ${entry.key} is named once only` });
    seen.add(entry.key);
  });
};

/**
 * The owner's runner publishes the expert's definition from the expert file (protocol 0.17.0), after
 * checking it for secrets on this computer (a match sends nothing). `basedOn`: the record and
 * revision this computer last had of it from this server; absent for a file never published there.
 * Sent on each new connection while the file differs from that revision, and on each change. The
 * server answers `expert-definition-result`; the same definition and `basedOn` again get the same
 * result.
 */
export const ExpertDefinitionMessageSchema = z.object({
  type: z.literal("expert-definition"),
  v: Version,
  definition: ExpertDefinitionSchema,
  basedOn: BasedOn.optional(),
});

/**
 * Send this computer the record `expertRecordId` of the expert `key` (protocol 0.17.0), answered
 * with `expert-record`. Sent only once this computer has a checkout or clone of the record's
 * project, and again after each new connection's first `expert-directory` while it is still wanted.
 */
export const ExpertRecordWantedMessageSchema = z.object({
  type: z.literal("expert-record-wanted"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
});

/**
 * Every instance on this computer of this server's expert records whose project this server takes
 * (protocol 0.17.0), the whole list each time: the first on each connection always, even an empty
 * one, then only when it differs. An instance set up from one office server is never named to
 * another. Each key once. A runner that runs employees (isoplan-app#341) also names each employee of
 * this computer tied to a record of this server, as `setting-up` at `grounding`, `ready`, or
 * `failed` (`clone` or `other`), at once and with why, even while a grounding that failed waits to
 * be tried again.
 */
export const ExpertInstanceStatesMessageSchema = z
  .object({
    type: z.literal("expert-instance-states"),
    v: Version,
    instances: z.array(ExpertInstanceStateSchema).max(MAX_EXPERT_RECORDS),
  })
  .superRefine((message, context) => checkEachKeyOnce("instances", message.instances, context));

/**
 * A question this computer's session asked the expert `key` (protocol 0.17.0), as a record with no
 * words: never the question's or the answer's text. `id` is the tool call's id, `session` the asking
 * session as its hello names it (`<source>:<id>`), `blocking` whether its agent waited, `state`
 * where it stands (`asking`, `answered` or `dropped`, with its `code`), `senior` that its junior asked
 * its senior, and `askedAt` and `endedAt` when it was asked and ended. Sent at each change of state,
 * and again after each new connection's first `expert-directory` until its end has gone. The same
 * `id` and `state` again is the same record.
 * `employee` (isoplan-app#341): a run of this computer's employee of that key asked it, not a
 * session, and `session` is then `employee:<key>`. Sent only to a server whose directory said
 * `employees`.
 */
export const ExpertQuestionMessageSchema = z
  .object({
    type: z.literal("expert-question"),
    v: Version,
    id: z.string().min(1).max(100),
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    session: z.string().min(1),
    employee: ExpertNameSchema.optional(),
    blocking: z.boolean(),
    state: z.enum(["asking", "answered", "dropped"]),
    code: ExpertCodeSchema.optional(),
    senior: z.literal(true).optional(),
    askedAt: z.iso.datetime({ offset: true }),
    endedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .superRefine((message, context) => {
    if (message.employee !== undefined && message.session !== `employee:${message.employee}`) context.addIssue({ code: "custom", path: ["session"], message: `employee:${message.employee}, for a question its run asked` });
  });

/**
 * An agent on this computer asked the expert `key`, of which this computer has no instance, so its
 * person is offered to set it up (protocol 0.17.0, ADR 0013). Sent once per computer per record,
 * ever, and again after each new connection's first `expert-directory` until it has gone. A repeat
 * for the same record, person and computer changes nothing. No text of the question.
 */
export const ExpertSetUpOfferedMessageSchema = z.object({
  type: z.literal("expert-set-up-offered"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
});

/**
 * This computer's instance of the expert `key`, whose record isn't its person's own, failed its proof
 * question at `revision` until its tries ran out (protocol 0.17.0), for the expert's owner to see:
 * `answer`, what its fork answered, secret-checked on this computer, or `answerHeld`, that it matched
 * a secret pattern and so isn't sent. Exactly one of the two. Sent once per revision, and again after
 * each new connection's first `expert-directory` until it has gone. A repeat for the same record,
 * computer and revision changes nothing.
 */
export const ExpertProofFailedMessageSchema = z
  .object({
    type: z.literal("expert-proof-failed"),
    v: Version,
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    revision: Revision,
    answer: z.string().min(1).max(MAX_EXPERT_ANSWER_LENGTH).optional(),
    answerHeld: z.literal(true).optional(),
  })
  .superRefine((message, context) => {
    if ((message.answer === undefined) === (message.answerHeld === undefined)) context.addIssue({ code: "custom", path: ["answer"], message: "the fork's answer, or answerHeld: one of the two" });
  });

// What instances learn (protocol 0.18.0, isoplan-app#366): what a fork of one computer's instance of
// an expert learns while answering reaches every other instance of it, through the expert record.
// The runner sends a thing learned to the record (`expert-instance-learned`): its text, the files it
// rests on with the commit each was read at, when it was learned, and an id the runner made; never
// the words of the question or of its answer. It checks it on its computer first, against the secret
// patterns and its personal-data patterns, and a match is never sent. The server keeps one of each
// id per record, so the same id again gets the same answer (`expert-instance-learned-received`), and
// numbers each on arrival: 1, 2, 3, … per record. A removal on the expert's card is an entry of the
// same sequence, numbered in turn, naming the thing removed and when, never who removed it. Over the
// sequence each side keeps a chain: sha256, in lowercase hex, of the chain before, "\n" and the
// entry's `arrivalEntryId`; "" before the first entry. Each side works it out itself, with sha256,
// since the floor's bundle imports this package too.
// A runner asks for a record's entries after its own last arrival number, with its own chain there
// (`expert-learned-wanted-after`). The server answers `expert-learned-since`, from 0 and marked
// `startedAgain` when that number is beyond its last or its chain there differs (a server restored
// from an older copy), and then pushes each new entry of the record on that connection; or, when it
// can't take the ask, `expert-learned-wanted-after-refused`, so the runner is never left waiting.
// A runner that can says `sharesWhatExpertInstancesLearn` in its hello, and the server says it in
// the `expert-directory` it sends such a runner. The server sends none of the family to a runner
// whose hello didn't say it; a runner sends none on a connection whose first `expert-directory`
// didn't, and only after a listing (`expert-instance-states`) on that connection, so the server
// knows the instance first. As for "Expert records and instances", a runner sends the family only
// while its link is up and counts a message sent only once it went.
// An older side: a server from before 0.18.0 doesn't say the flag, so a 0.18.0 runner sends it
// nothing of the family, keeps what its forks learn waiting, and carries nothing from elsewhere into
// its forks, until that server is updated. A runner from before 0.18.0 doesn't say it, so it is sent
// none: its instances learn only into their own trunks, as in 0.17.0, and it drops the directory's
// flag and a definition's `learnedElsewhereTokensPerQuestion` as keys it doesn't know.

/** The longest thing learned a runner sends: a fork's <learned> block is cut to this. */
export const MAX_WHAT_WAS_LEARNED_LENGTH = 3000;
/** The most files one thing learned names. */
export const MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON = 50;
/** The most entries one `expert-learned-since` carries: more go in the messages after it. */
export const MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE = 100;
/** How much of what other instances learned one fork's question carries, in tokens, when the definition says none (D17). */
export const DEFAULT_LEARNED_ELSEWHERE_TOKENS_PER_QUESTION = 20_000;

/** Made by the runner that wrote it: the server keeps one of each per expert record. */
export const WhatWasLearnedIdSchema = z.uuid();
/** Numbered by the server as each entry reaches an expert record: 1, 2, 3, … per record. */
const ArrivalNumber = z.number().int().positive();
/** An arrival number, or 0 for none yet. */
const ArrivalNumberOrNone = z.number().int().nonnegative();
/** The chain at an arrival number: sha256, in lowercase hex, of the chain before, "\n" and the entry's `arrivalEntryId`; "" before the first entry. */
const ArrivalChain = z.union([z.literal(""), z.string().regex(/^[0-9a-f]{64}$/, "a sha256 in lowercase hex")]);
/** A file a thing learned rests on, and the commit it was read at; absent when unknown. */
export const FileWhatWasLearnedRestsOnSchema = z.object({ path: AreaPathSchema, commit: Commit.optional() });
/** Why the server can't take a thing learned or an ask: `record-gone`, the office holds no record of that id under the key; `not-an-instance-here`, this computer lists no instance of it. */
const WhatWasLearnedRefusal = z.enum(["record-gone", "not-an-instance-here"]);
/** Only `kept` carries an arrival number. */
const NoArrivalNumber = z.never().optional();

const whatWasLearned = {
  id: WhatWasLearnedIdSchema,
  text: z.string().min(1).max(MAX_WHAT_WAS_LEARNED_LENGTH),
  files: z.array(FileWhatWasLearnedRestsOnSchema).max(MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON),
  learnedAt: z.iso.datetime({ offset: true }),
};

/**
 * One entry of an expert record's sequence, in arrival order: `learned`, a thing an instance learned;
 * `learned-then-removed`, one removed on the card since (its text and files gone); `removed`, the
 * removal itself, of the thing `id`, at `at`. Who removed it stays on the server.
 */
export const WhatWasLearnedEntrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("learned"), arrivalNumber: ArrivalNumber, ...whatWasLearned }),
  z.object({ kind: z.literal("learned-then-removed"), arrivalNumber: ArrivalNumber, id: WhatWasLearnedIdSchema }),
  z.object({ kind: z.literal("removed"), arrivalNumber: ArrivalNumber, id: WhatWasLearnedIdSchema, at: z.iso.datetime({ offset: true }) }),
]);

/** The id an entry adds to the chain: a thing learned's own id, or `removal:<id>` for its removal. */
export const arrivalEntryId = (entry: Pick<WhatWasLearnedEntry, "kind" | "id">) => (entry.kind === "removed" ? `removal:${entry.id}` : entry.id);

/**
 * A fork of this computer's instance of the expert `key`, tied to the record `expertRecordId`, learned
 * this (protocol 0.18.0): its `text`, cut to MAX_WHAT_WAS_LEARNED_LENGTH; the `files` it rests on,
 * each with the commit it was read at where the runner knows it; `learnedAt`; and `id`, which the
 * runner made. Never the question's or the answer's words. Sent once it passed both checks on this
 * computer, after each listing this connection sends and again while unanswered or refused
 * `not-an-instance-here`, until `expert-instance-learned-received` for its id comes `kept`,
 * `removed` or refused `record-gone`. The same id again is the same thing learned.
 * `files` names at least one file for an expert's record. For an employee's record (isoplan-app#341)
 * it may name none, for what an employee learned from its owner's corrections and changes, which
 * rest on no file: a server that takes employees keeps a thing with no files only in an employee's
 * record, whose entries go only to its owner's runners that run employees, so a runner without
 * employees never meets one.
 */
export const ExpertInstanceLearnedMessageSchema = z.object({
  type: z.literal("expert-instance-learned"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  ...whatWasLearned,
});

/**
 * Send this computer every entry of the record `expertRecordId` after `afterArrivalNumber`, and push
 * it the new ones on this connection (protocol 0.18.0), answered `expert-learned-since` or
 * `expert-learned-wanted-after-refused`. Always this computer's own last arrival number for the
 * record and its `chain` there: 0 and "" when it has none. Sent after a listing on this connection
 * for each record an instance here is tied to that hasn't been asked for on it, again after a
 * refusal `not-an-instance-here`, and to start again; one unanswered at a time per record.
 */
export const ExpertLearnedWantedAfterMessageSchema = z.object({
  type: z.literal("expert-learned-wanted-after"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  afterArrivalNumber: ArrivalNumberOrNone,
  chain: ArrivalChain,
});

// Employees (isoplan-app#341): an employee is an agent with one job (JobSchema), done on a schedule on
// its owner's computer; each run ends with drafts left for its owner, who approves each on the floor,
// changing it first if need be, rejects it with a correction, or skips it. An employee has an expert
// record as an expert does: its owner's runner publishes its definition, with a `job` and no proof,
// in `expert-definition`. It runs on one computer, the one it was first published from, and a
// publish from another computer of its owner's is refused `runs-elsewhere`. That runner lists the
// employee in `expert-instance-states`, says how its runs go (`employee-runs`), sends what each run
// left once the secret check passed it on this computer (`employee-drafts`), applies each decision
// its owner made (`employee-draft-decided`, answered `employee-draft-decision-applied`), and, where
// the job says what happens after approval, says how finishing an approved draft goes
// (`employee-draft-after-approval`). What an employee learned from its owner's corrections and
// changes reaches its record as "What instances learn" says, resting on no file. Its owner's Try
// again after a failed grounding is `set-up-expert-instance` with `again`. Isoplan keeps no record
// of who was contacted and writes nothing of a recipient into a repo: a job that needs one says so in
// its brief, and what happens after approval records it with its owner's own tools.
// A runner also suggests making an employee where its person keeps doing the same job by hand
// (`employee-creation-suggestion`, ADR 0013): the job it wrote from those sessions stays on the
// computer, and goes to its person's browser only when they open the suggestion
// (`employee-creation-suggestion-job-wanted`, `employee-creation-suggestion-job`). And it makes an
// employee from the floor (`make-an-employee`, answered `making-an-employee`).
// A runner that does says `employees` in its hello, and the server says it in the
// `expert-directory` it sends such a runner; the first directory on a connection decides it for
// that connection. The server sends none of the family to a runner whose hello didn't say it, and
// sends an employee's record (in the directory, marked `employee`, and as `expert-record`) and its
// `expert-deleted` only to its owner's runners whose hello said it. A runner sends none of the
// family, no definition with a `job` and no `expert-question` naming an employee on a connection
// whose first directory didn't say it, and only after a listing (`expert-instance-states`) on that
// connection, so the server has the employee's row first. As for "Expert records and instances", a
// runner sends the family only while its link is up and counts a message sent only once it went,
// and the server takes a repeat as the same message.
// An older side: a server without employees doesn't say the flag, so a runner that runs employees
// publishes no job there and sends it none of the family; its experts work as before. A runner
// without employees doesn't say it, so its directory names no employee's record and it is sent none
// of the family.

/** The limits a run can stop at: its minutes and tokens, per run and per rolling 24 hours, and `context`, its context neared the model's window. */
export const JOB_LIMITS = ["run-minutes", "day-minutes", "run-tokens", "day-tokens", "context"] as const;
export const JobLimitSchema = z.enum(JOB_LIMITS);
/** The longest draft's text. */
export const MAX_DRAFT_LENGTH = 20000;
/** The longest subject a draft has. */
export const MAX_DRAFT_SUBJECT_LENGTH = 300;
/** The longest name, and the longest organisation, of a draft's recipient. */
export const MAX_DRAFT_RECIPIENT_NAME_LENGTH = 200;
/** The longest address of a draft's recipient. */
export const MAX_DRAFT_RECIPIENT_ADDRESS_LENGTH = 320;
/** The longest correction an owner types when they reject a draft. */
export const MAX_CORRECTION_LENGTH = 4000;
/** The most employees an `employee-runs` names. */
export const MAX_EMPLOYEES = 100;
/** The most ended runs an `employee-runs` lists for one employee: those of the last 7 days, newest first. */
export const MAX_ENDED_RUNS_PER_EMPLOYEE = 20;

const Time = z.iso.datetime({ offset: true });
/** One run of an employee, by the id its runner made. */
const RunId = z.uuid();
/** One draft, by the id its runner made. */
const DraftId = z.uuid();
const DraftCount = z.number().int().nonnegative().max(MAX_DRAFTS_PER_RUN);
const DraftText = z.string().min(1).max(MAX_DRAFT_LENGTH);
const DraftSubject = z.string().trim().min(1).max(MAX_DRAFT_SUBJECT_LENGTH);
/**
 * An employee creation suggestion's id: its runner's own random id, which the floor's link names
 * (`/?employee-creation-suggestion=<id>`), so it keeps to letters, digits, `_` and `-`.
 */
const EmployeeCreationSuggestionId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, "letters, digits, `_` and `-`, at most 100");

/** One recipient of a draft: their address, and their name and organisation where the run has them. */
const DraftRecipient = z.object({
  name: z.string().trim().min(1).max(MAX_DRAFT_RECIPIENT_NAME_LENGTH).optional(),
  address: z.email().max(MAX_DRAFT_RECIPIENT_ADDRESS_LENGTH),
  organisation: z.string().trim().min(1).max(MAX_DRAFT_RECIPIENT_NAME_LENGTH).optional(),
});

/**
 * One draft a run left (CONTEXT.md: Draft), waiting for its owner: its `text`, `subject` and
 * recipient (`to`) where it has them; `askedExperts`, the run's experts whose answers cited a file,
 * which its owner may teach as well when they reject it (each once); `afterACorrection`, an earlier
 * draft to the same recipient was rejected; and `expiresAt`, when it stops waiting.
 */
export const EmployeeDraftSchema = z
  .object({
    id: DraftId,
    text: DraftText,
    subject: DraftSubject.optional(),
    to: DraftRecipient.optional(),
    askedExperts: z.array(ExpertNameSchema).max(MAX_EXPERTS),
    afterACorrection: z.literal(true).optional(),
    expiresAt: Time,
  })
  .superRefine((draft, context) => checkEachOnce((i) => ["askedExperts", i], draft.askedExperts, context));

/**
 * One run of an employee that ended: `scheduledFor`, the scheduled time it was for; `startedAt`,
 * when it started, if it did; `endedAt`; and its `outcome`: `ran`; `failed`, with why in `why`;
 * `missed`, its runner wasn't running inside its missed-run window; `held-back`, more drafts waited
 * for its owner than one run leaves, until its window passed; or `stopped`, at the `limit` it names,
 * which only a stopped run does. `drafts`: those it left that went to the floor; `heldBySecretCheck`:
 * those the secret check held on this computer. `tryingAgainAt`: when its one try again starts;
 * `wasTheTryAgain`: it was that try.
 */
const EndedRun = z
  .object({
    run: RunId,
    scheduledFor: Time,
    startedAt: Time.optional(),
    endedAt: Time,
    outcome: z.enum(["ran", "failed", "missed", "held-back", "stopped"]),
    limit: JobLimitSchema.optional(),
    drafts: DraftCount,
    heldBySecretCheck: DraftCount,
    why: Detail.optional(),
    tryingAgainAt: Time.optional(),
    wasTheTryAgain: z.literal(true).optional(),
  })
  .superRefine((run, context) => {
    if ((run.outcome === "stopped") !== (run.limit !== undefined)) context.addIssue({ code: "custom", path: ["limit"], message: "the limit a stopped run stopped at: with `stopped`, and only then" });
  });

/**
 * How one employee's runs go on this computer: `running`, the run under way; `heldBack`, a
 * scheduled time waiting while `draftsWaiting` drafts wait for its owner; `ended`, its runs that
 * ended in the last 7 days, newest first, each run once; `nextRunAt`; and `jobFileGone`, its job
 * file was removed from this computer, so it doesn't run here.
 */
const EmployeeRuns = z
  .object({
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    running: z.object({ run: RunId, scheduledFor: Time, since: Time }).optional(),
    heldBack: z.object({ scheduledFor: Time, draftsWaiting: z.number().int().positive() }).optional(),
    ended: z.array(EndedRun).max(MAX_ENDED_RUNS_PER_EMPLOYEE),
    nextRunAt: Time.optional(),
    jobFileGone: z.literal(true).optional(),
  })
  .superRefine((employee, context) => checkEachOnce((i) => ["ended", i, "run"], employee.ended.map((run) => run.run), context));

/**
 * How the runs go of every employee of this computer tied to a record of this server
 * (isoplan-app#341), the whole list each time, each key once: the first on each connection always,
 * after its listing, then on each change. No words but a failure's `why`, secret-checked on this
 * computer (a match sends only that its log there says why). The server counts each ended run once,
 * by its `run`, so a run that ended while the link was down still counts.
 */
export const EmployeeRunsMessageSchema = z
  .object({
    type: z.literal("employee-runs"),
    v: Version,
    employees: z.array(EmployeeRuns).max(MAX_EMPLOYEES),
  })
  .superRefine((message, context) => checkEachKeyOnce("employees", message.employees, context));

/**
 * What the run `run` of the employee `key` left (isoplan-app#341), once the secret check passed each
 * draft on this computer: a draft the check held never leaves, and is only counted in
 * `employee-runs`. Sent until `employee-drafts-received` names each id: after each listing on a
 * connection, and on the link's timer while unanswered. The same id again is the same draft.
 */
export const EmployeeDraftsMessageSchema = z
  .object({
    type: z.literal("employee-drafts"),
    v: Version,
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    run: RunId,
    drafts: z.array(EmployeeDraftSchema).min(1).max(MAX_DRAFTS_PER_RUN),
  })
  .superRefine((message, context) => checkEachOnce((i) => ["drafts", i, "id"], message.drafts.map((draft) => draft.id), context));

/**
 * The answer to `employee-draft-decided`, by its draft's id (isoplan-app#341), sent as soon as the
 * decision is recorded on this computer: applied, or `refused`, as `unknown-draft`, this computer no
 * longer has the draft, or `not-yours`, `by` isn't this runner's person. For an approval whose job
 * says what happens after approval, `employee-draft-after-approval` follows. A repeat of the
 * decision gets the same answer.
 */
export const EmployeeDraftDecisionAppliedMessageSchema = z.object({
  type: z.literal("employee-draft-decision-applied"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  draft: DraftId,
  refused: z.enum(["unknown-draft", "not-yours"]).optional(),
});

const employeeDraftAfterApproval = {
  type: z.literal("employee-draft-after-approval"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  draft: DraftId,
};

/**
 * How finishing the approved draft `draft` of the employee `key` goes on this computer
 * (isoplan-app#341), for a job that says what happens after approval (JobSchema's `afterApproval`):
 * `running`, a fork of the employee's trunk has the approved draft, as its owner changed it where
 * they did, with only the job's after-approval brief and tools; `finished`; or `failed`, with `why`,
 * secret-checked on this computer (a match sends only that its log there says why). Sent at each
 * state, and again after each listing on a new connection until its last state went. The same state
 * again is the same message.
 */
export const EmployeeDraftAfterApprovalMessageSchema = z.discriminatedUnion("state", [
  z.object({ ...employeeDraftAfterApproval, state: z.enum(["running", "finished"]) }),
  z.object({ ...employeeDraftAfterApproval, state: z.literal("failed"), why: Detail }),
]);

/** The rhythm a job was started on by hand: on `days` of the last 7, or in each of the last `weeks` weeks. */
const Rhythm = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("days"), days: z.number().int().min(1).max(7) }),
  z.object({ kind: z.literal("weeks"), weeks: z.number().int().min(2).max(52) }),
]);

/**
 * This computer's person keeps doing the same job by hand: they started it with the same skill
 * (`skill`, where it was one) or the same first prompt on `rhythm`, and a job written from those
 * sessions waits on this computer (isoplan-app#341, ADR 0013): an employee creation suggestion,
 * `id`, made at `at`. Sent to one office only, the one the employee would be published to, once, and
 * again after each new connection's first directory there until it ended. Never any of the job.
 */
export const EmployeeCreationSuggestionMessageSchema = z.object({
  type: z.literal("employee-creation-suggestion"),
  v: Version,
  id: EmployeeCreationSuggestionId,
  rhythm: Rhythm,
  skill: SkillName.optional(),
  at: Time,
});

/**
 * The job this computer wrote from its person's sessions for the employee creation suggestion `id`,
 * in answer to `employee-creation-suggestion-job-wanted` under its `request` (isoplan-app#341),
 * carried as an expert creation suggestion carries its definition: the employee's `key`, `subject`,
 * `project` and `model` where it has them, and its `job`, checked again on this computer against the
 * secret and personal-data patterns first; or only `gone`, when a pattern matched or the job is
 * gone. The server relays it to its person's browser and keeps none of it.
 */
export const EmployeeCreationSuggestionJobMessageSchema = z
  .object({
    type: z.literal("employee-creation-suggestion-job"),
    v: Version,
    request: RequestId,
    id: EmployeeCreationSuggestionId,
    key: ExpertNameSchema.optional(),
    subject: Subject.optional(),
    project: ProjectWithARemote.optional(),
    model: Model.optional(),
    job: JobSchema.optional(),
    gone: z.literal(true).optional(),
  })
  .superRefine((message, context) => {
    if (message.gone) {
      for (const field of ["key", "subject", "project", "model", "job"] as const) {
        if (message[field] !== undefined) context.addIssue({ code: "custom", path: [field], message: "nothing of the job when it is gone" });
      }
      return;
    }
    for (const field of ["key", "subject", "job"] as const) {
      if (message[field] === undefined) context.addIssue({ code: "custom", path: [field], message: "the employee's key, subject and job, or gone" });
    }
  });

/**
 * How a `make-an-employee` goes on this computer, under its `request` (isoplan-app#341), at each
 * state: `cloning`, it finds this computer's checkout of the project or clones it;
 * `setting-up-experts`, it sets up here each expert of the job this computer keeps no instance of;
 * `grounding`; `ready`, grounded, and its first run starts now; or `failed`, with why in `detail`,
 * secret-checked on this computer (for a definition the personal-data patterns matched, the field).
 * A making that failed leaves nothing behind: its runner removes the job file it wrote, and the
 * server deletes the record it made of `key` for this making.
 */
export const MakingAnEmployeeStateSchema = z.enum(["cloning", "setting-up-experts", "grounding", "ready", "failed"]);
export const MakingAnEmployeeMessageSchema = z.object({
  type: z.literal("making-an-employee"),
  v: Version,
  request: RequestId,
  key: ExpertNameSchema,
  state: MakingAnEmployeeStateSchema,
  detail: Detail.optional(),
});

const driven = { type: z.literal("driven"), v: Version };

/**
 * Why a runner won't do what a `drive` request asked, sent in place of its answer (protocol 0.5.0).
 * `not-owner`: the acting person isn't the session's owner, this runner's person. `not-found`: this
 * machine has no driven session by that id that it would act on, or, for a release, holds nothing
 * withheld under that id (it was dropped, or the runner restarted since). `bypass-off`: the start asked for
 * `bypassPermissions` in a project whose office doesn't allow it (`drive-policy`). `no-folder`: this
 * machine has no folder for the room's project, or a start named a folder it didn't list in `folders` for that project, or that is no longer in it, or a branch it didn't list for it. `no-claude`: it has no claude binary. `busy`: the
 * session can't take this now, such as while a turn runs, or an install or sign-in of Claude Code runs already. `no-prompt`: an answer names a prompt the
 * session isn't waiting on (never raised by this runner, answered already, timed out or cancelled).
 * `cap-reached`: the project already has `limit` driven sessions running on this machine.
 * `unavailable` is anything else, saying what in `detail`. A runner never refuses `offline`: that is
 * the server's own (FloorDriveRefusalReason).
 */
const DrivenRefusedSchema = z.discriminatedUnion("reason", [
  z.object({
    ...driven,
    kind: z.literal("refused"),
    id: DriveId,
    reason: z.enum(["not-owner", "not-found", "bypass-off", "no-folder", "no-claude", "busy", "no-prompt"]),
    detail: Detail.optional(),
  }),
  z.object({ ...driven, kind: z.literal("refused"), id: DriveId, reason: z.literal("cap-reached"), limit: z.number().int().positive(), detail: Detail.optional() }),
  z.object({ ...driven, kind: z.literal("refused"), id: DriveId, reason: z.literal("unavailable"), detail: Detail }),
]);

/**
 * What a runner says of the driven sessions it holds (protocol 0.5.0), sent only by a runner that said
 * `drive`. `started`, `output` (for an output request or a release) and `handed-back` answer a `drive`
 * request by its `id`, and `refused` is sent in place of any answer; the rest are the sessions' own
 * events, in the order they happened. A turn is named by the instruction that started it (`turn`): a
 * start's first instruction by the start's `id`, and a driven take's first turn by the handoff
 * message's `session`, the bare uuid. A driven take is answered by `taken`, as every take is (its
 * failures say why no session opened), and then by `held` with why `started`. A turn that ends with no
 * reply text sends no `reply`.
 *
 * Every `driven` message is live-only: it goes only while the runner's link is up and never waits in
 * the link's reply outbox, so a long turn can't push the replies to the server's requests out of it,
 * and a prompt that has timed out isn't shown again. The runner sends none on a connection until the
 * server's first `drive-policy` on it has come, so a server from before driven sessions, which sends
 * no drive-policy, is never sent one. With that first drive-policy, `holding` says where each session
 * stands, and right after it the runner sends `prompt` again for each prompt still waiting, with the
 * same `prompt` id and `expires`, so one raised while the link was down, or before the server
 * restarted, can still be answered. A later drive-policy on the same connection sends neither again.
 *
 * The runner keeps every field within its limit (the MAX_* constants), cutting what it doesn't pick
 * itself, such as a tool name, to fit: the server refuses a message over any limit and closes the
 * runner's link.
 *
 * Nothing from a session leaves the machine without the runner's secret scan. A reply or output it
 * matched has a `text` that only says so, and `withheld.id` for the owner to release it (drive
 * `release`); a tool summary it matched isn't sent, and a prompt description it matched only says so,
 * both marked `withheld`.
 */
export const DrivenMessageSchema = z.discriminatedUnion("kind", [
  // The session a start asked for is running, in `room`; `permissions` is the mode it runs in.
  z.object({ ...driven, kind: z.literal("started"), id: DriveId, session: DrivenSessionId, room: Room, permissions: DrivePermissionsSchema }),
  // The agent took the instruction `turn`.
  z.object({ ...driven, kind: z.literal("turn-started"), session: DrivenSessionId, turn: DriveId }),
  // The agent used a tool in the turn: its name, and a short summary of what for, which one the scan
  // matched (`withheld`) doesn't carry.
  z
    .object({ ...driven, kind: z.literal("tool"), session: DrivenSessionId, turn: DriveId, tool: ToolName, summary: z.string().min(1).max(MAX_SUMMARY_LENGTH).optional(), withheld: z.literal(true).optional() })
    .superRefine((message, context) => {
      if (message.withheld && message.summary !== undefined) context.addIssue({ code: "custom", path: ["summary"], message: "no summary when the secret scan withheld it" });
    }),
  // The agent's own reply to the turn's instruction, what it said as the turn ended.
  z.object({ ...driven, kind: z.literal("reply"), session: DrivenSessionId, turn: DriveId, text: z.string().min(1).max(MAX_REPLY_LENGTH), cut: Cut, withheld: Withheld }),
  // The turn is over: `done`; `failed`, when Claude Code said it failed or its process ended mid-turn;
  // or `stopped`, when the session was stopped or handed back mid-turn, or the reply interrupted.
  z.object({ ...driven, kind: z.literal("turn-ended"), session: DrivenSessionId, turn: DriveId, outcome: z.enum(["done", "failed", "stopped"]) }),
  // A start with a `mode` other than `driven` opened its session there (protocol 0.10.0): `session`,
  // in a room of its own, `room:<session>`. The runner doesn't hold it: it is reported as any session
  // the person opened, by its own data layer. `note`: what still needs the person, in the runner's own
  // words, such as a session the Claude app didn't open by itself.
  z.object({ ...driven, kind: z.literal("opened"), id: DriveId, session: DrivenSessionId, room: Room, mode: StartModeSchema, note: Detail.optional() }),
  // Something went wrong in the session, in the runner's own words: never the model's output.
  z.object({ ...driven, kind: z.literal("error"), session: DrivenSessionId, turn: DriveId.optional(), text: Detail }),
  // The full output asked for, as plain text: of `turn`, or of the whole session without one; empty
  // when there was none. In answer to a release, under the release's `id`: the released text, with
  // `turn` for a reply.
  z.object({ ...driven, kind: z.literal("output"), id: DriveId, session: DrivenSessionId, turn: DriveId.optional(), text: z.string().max(MAX_OUTPUT_LENGTH), cut: Cut, withheld: Withheld }),
  // The session asks permission for a tool use (`--permission-prompts host`), under the runner's own
  // `prompt` id, which an answer must name. With no answer by `expires` the runner denies it.
  z.object({ ...driven, kind: z.literal("prompt"), session: DrivenSessionId, turn: DriveId.optional(), prompt: DriveId, tool: ToolName, description: z.string().min(1).max(MAX_PROMPT_LENGTH), withheld: z.literal(true).optional(), expires: z.iso.datetime({ offset: true }) }),
  // How a prompt ended. `id`: the answer request that ended it, when one did.
  z.object({ ...driven, kind: z.literal("prompt-ended"), session: DrivenSessionId, prompt: DriveId, outcome: z.enum(["allowed", "denied", "timed-out", "cancelled"]), id: DriveId.optional() }),
  // A process of the runner's holds the session now, so resuming it in a terminal as well would make
  // two writers: just `started`, `reopened` for an instruction after it was closed, or `restored`
  // after the runner itself restarted.
  z.object({ ...driven, kind: z.literal("held"), session: DrivenSessionId, room: Room, why: z.enum(["started", "reopened", "restored"]), permissions: DrivePermissionsSchema }),
  // No process holds the session now: `stopped`, `handed-back`, `idle-closed` (nothing happened in it
  // for the runner's idle time) or `crashed`. `id`: the stop or hand-back request it answers, if any.
  // `removed` (protocol 0.12.0): ended and removed, by a stop with `remove` or from the machine's own
  // menu: the runner has forgotten it and never opens it again, so its agent can leave the floor.
  z.object({ ...driven, kind: z.literal("released"), session: DrivenSessionId, why: z.enum(["stopped", "handed-back", "idle-closed", "crashed", "removed"]), id: DriveId.optional() }),
  // The session is back in its person's hands: `command` (`claude --resume <id>`) continues it in a
  // terminal opened in `folder`, a path on the runner's machine.
  z.object({ ...driven, kind: z.literal("handed-back"), id: DriveId, session: DrivenSessionId, command: z.string().min(1).max(MAX_COMMAND_LENGTH), folder: Folder }),
  DrivenRefusedSchema,
  // Claude Code for the terminal here (protocol 0.7.0, #180), sent to every office whenever it
  // changes: as the runner finds it again, and through an `install-claude` or `sign-in-claude`, whose
  // messages carry that request's `id`. `doing`: the install or sign-in running now; one with no
  // `doing` and an `id` is the request's last. `progress`: the installer's latest line, through the
  // secret scan. `url`: the sign-in page `claude auth login` opened in the browser on this machine,
  // for the floor to offer if no browser came up. `failed`: why the request ended without Claude
  // Code ready, in the runner's own words.
  z.object({
    ...driven,
    kind: z.literal("claude"),
    claude: ClaudeCliSchema,
    doing: z.enum(["installing", "signing-in"]).optional(),
    progress: Detail.optional(),
    url: z.url({ protocol: /^https$/ }).max(MAX_SIGN_IN_URL_LENGTH).optional(),
    failed: Detail.optional(),
    id: DriveId.optional(),
  }),
  // Sent once per connection, after its first drive-policy: the driven sessions the runner holds, or
  // would reopen for an instruction, at most MAX_HOLDING of them, held ones first, then the most
  // recently active. `held`: a process holds it now. `turn`: the turn running now, if any. The server
  // takes it in place of what it knew of this runner's driven sessions and forgets any it doesn't
  // list, so the floor's held state survives a reconnect. Right after it the runner sends `prompt`
  // again for each prompt still waiting.
  z.object({
    ...driven,
    kind: z.literal("holding"),
    sessions: z
      .array(z.object({ session: DrivenSessionId, room: Room, held: z.boolean(), permissions: DrivePermissionsSchema, turn: DriveId.optional() }))
      .max(MAX_HOLDING),
  }),
  // Where on this machine a new session can start, for a start with a `folder` (#67): for each repo
  // the office takes, by its project id, lower-cased, the folders a Claude Code session here ran in
  // that a session there reports as that repo (its checkout, or a folder above several repos, under
  // the first the office takes), still there, the most recently used first, at most MAX_REPO_FOLDERS of them,
  // for at most MAX_FOLDER_REPOS repos. A repo with none isn't listed. Sent with each connection's
  // first drive-policy, after `holding`, and again whenever it changes; each one replaces the
  // last. Every folder has passed the secret scan: one it matched, or one too long to send, is left
  // out. Only these are folders a start may name.
  // From protocol 0.9.0 (isoplan-plugin#84) a runner lists each repo once, by its main checkout, and
  // with `branches`: the branches on the remote the project id comes from (`git ls-remote --heads`),
  // by name, at most MAX_REPO_BRANCHES, each passed by the secret scan. A newer runner lists the
  // remote's default branch (its HEAD) first, where the remote names one. Absent when the runner is older,
  // the repo has no remote or isn't a git checkout, or its remote couldn't be reached; empty when the
  // remote has no branches. It is
  // also sent unasked every few minutes when the list changed. Only these are branches a start may name.
  z.object({
    ...driven,
    kind: z.literal("folders"),
    repos: z
      .array(z.object({ project: z.string().min(1), folders: z.array(Folder).min(1).max(MAX_REPO_FOLDERS), branches: z.array(BranchName).max(MAX_REPO_BRANCHES).optional() }))
      .max(MAX_FOLDER_REPOS),
  }),
]);

// Employee builder (isoplan-app#449): a builder-made employee's job is a flowchart
// (FlowchartJobSchema), made and changed in the employee builder and saved on the office server,
// which sends each save to the computer the employee runs on. Such an employee has no expert record,
// so the family needs no listing first, and its job never rides in `expert-definition`, where
// JobSchema refuses it. Every message names the employee by the office's id for it (EmployeeIdSchema).
// The flag: a runner that does says `employeeBuilder` in its hello, only beside `expertInstances`,
// `employees` and `drive`, and the server says it in the `expert-directory` it sends such a runner;
// the first directory on a connection decides it for that connection. The server sends none of the
// family to a runner whose hello didn't say it. A runner sends none on a connection whose first
// directory didn't say it, and only while its link is up. The server takes a repeat as the same
// message. Every `type` of the family goes one way only.
// Size: every message of the family is at most MAX_RUN_MESSAGE_LENGTH characters of JSON, a refine
// on each that can carry a value, a job or a record. Each side parses a message of the family with
// its schema, length included, before it first sends it or keeps it to send again, and never sends
// one that fails, so none can pass the office server's 4 MiB frame and close a link.
// Isoplan's own words: every `Detail` a runner sends in the family is Isoplan's own words, never an
// operating system's or a library's error message; a disk or unexpected error becomes a fixed line
// naming the runner log on that computer. Each is secret-checked there, and a match is replaced by a
// line naming that computer's log.
// Checks before anything leaves (isoplan-app ADR 0004, "Secret check"): the runner checks everything
// of the family on the computer before it leaves, as each message says. While the pattern files
// can't be read, nothing that needs them is sent.
// An older side: a released runner doesn't say the flag, so it is sent none of the family, and the
// office keeps a save for an employee on that computer and tells the builder to update the Isoplan
// plugin there. A released server drops the hello's flag and its directory never says it, so a
// runner sends it none of the family; a released runner refuses a job file of `version: 2` in words.
// Card-made employees and experts are unchanged.

/** Adds an issue when the message is longer than MAX_RUN_MESSAGE_LENGTH characters of JSON. */
const fitsInOneMessage = (message: object, context: z.RefinementCtx) => {
  if (JSON.stringify(message).length > MAX_RUN_MESSAGE_LENGTH) context.addIssue({ code: "custom", path: [], message: `at most ${MAX_RUN_MESSAGE_LENGTH} characters of JSON` });
};

/**
 * The answer to `employee-job` (see "Employee builder"), once the job file of save `save` is written
 * on this computer: `on`, as the file now has it, and `nextRunAt` when it is on and scheduled; or
 * `refused`, why not in words: the check's first problem with this computer's tools, a key that
 * differs from the one this computer holds for the employee, a card-made employee or an expert with
 * that key here, or the disk. Exactly one of `on` and `refused`.
 */
export const EmployeeJobAppliedMessageSchema = z
  .object({
    type: z.literal("employee-job-applied"),
    v: Version,
    employee: EmployeeIdSchema,
    save: EmployeeSaveIdSchema,
    on: z.boolean().optional(),
    nextRunAt: Time.optional(),
    refused: Detail.optional(),
  })
  .superRefine((message, context) => {
    if ((message.on === undefined) === (message.refused === undefined)) context.addIssue({ code: "custom", path: ["on"], message: "on or refused: one of the two" });
    if (message.nextRunAt !== undefined && message.on !== true) context.addIssue({ code: "custom", path: ["nextRunAt"], message: "only for a job that is on" });
  });

/**
 * The tools connected on this computer (see "Employee builder", isoplan-app ADR 0004), the whole list
 * each time: after the first directory on a connection and on each change. Each name once, and
 * JOB_BUILT_IN_TOOLS among them. Each entry is secret-checked whole, `name` and `from`, and one with
 * any match is left out.
 */
export const ConnectedToolsMessageSchema = z
  .object({
    type: z.literal("connected-tools"),
    v: Version,
    tools: z.array(ConnectedToolSchema).max(MAX_CONNECTED_TOOLS),
  })
  .superRefine((message, context) => {
    const names = message.tools.map((tool) => tool.name);
    checkEachOnce((i) => ["tools", i, "name"], names, context);
    const missing = JOB_BUILT_IN_TOOLS.filter((tool) => !names.includes(tool));
    if (missing.length > 0) context.addIssue({ code: "custom", path: ["tools"], message: `the built-in tools among them: ${missing.join(", ")}` });
  });

/**
 * The defaults a computer gives a builder-made employee's job, from its runner.json: limits a job
 * leaves out (`runMinutes`, `dayMinutes`, `runTokens`, `dayTokens`), the tries of a step that leaves
 * them out (`stepTries`) and the hours a review step waits when it says none (`reviewWaitsForHours`),
 * so the builder shows each as a number. The last two keep to the bounds of a step's own `tries`
 * and `waitsForHours`, since they stand in for them.
 */
export const ComputerJobDefaultsSchema = z.object({
  runMinutes: z.number().int().positive(),
  dayMinutes: z.number().int().positive(),
  runTokens: z.number().int().positive(),
  dayTokens: z.number().int().positive(),
  stepTries: StepTriesSchema,
  reviewWaitsForHours: z.number().int().min(1).max(MAX_REVIEW_WAITS_FOR_HOURS),
});

/**
 * This computer's defaults for a builder-made employee's job (see "Employee builder",
 * ComputerJobDefaultsSchema). Sent after the first directory on a connection and when runner.json
 * changes.
 */
export const ComputerJobDefaultsMessageSchema = z.object({
  type: z.literal("computer-job-defaults"),
  v: Version,
  ...ComputerJobDefaultsSchema.shape,
});

/** The most items of each list a trial run goes through. */
export const MAX_TRIAL_RUN_FIRST_OF_EACH_LIST = 50;

/** The answers a run can be refused with (see `employee-run-started`). */
export const EmployeeRunRefusalSchema = z.enum(["run-under-way", "not-yours", "no-job-here", "cannot-run"]);

/**
 * The answer to `employee-run-now` or `employee-trial-run` (see "Employee builder"), by its `id`:
 * the run started as `run` (a trial run's `run` is its own `id`), or `refused`: `run-under-way`, a
 * run of the employee is under way; `not-yours`, `by` isn't this runner's person; `no-job-here`,
 * this computer has no job file for it (to `employee-run-now` only); or `cannot-run`, with the
 * check's first problem with this computer's tools in `says`. Exactly one of `run` and `refused`.
 */
export const EmployeeRunStartedMessageSchema = z
  .object({
    type: z.literal("employee-run-started"),
    v: Version,
    id: z.uuid(),
    employee: EmployeeIdSchema,
    run: RunId.optional(),
    refused: EmployeeRunRefusalSchema.optional(),
    says: Detail.optional(),
  })
  .superRefine((message, context) => {
    if ((message.run === undefined) === (message.refused === undefined)) context.addIssue({ code: "custom", path: ["run"], message: "run or refused: one of the two" });
    if (message.says !== undefined && message.refused === undefined) context.addIssue({ code: "custom", path: ["says"], message: "only with refused" });
    if (message.refused === "cannot-run" && message.says === undefined) context.addIssue({ code: "custom", path: ["says"], message: "the check's first problem, with cannot-run" });
  });

/**
 * Which one of each list a line of a run is on (see RunRecordStepSchema), outermost first. Each entry
 * is a different for each of the job, so no job that passes the check nests deeper than its steps.
 */
const WhichOfEachList = z.array(z.object({ forEach: FlowchartIdSchema, n: z.number().int().nonnegative() })).max(MAX_FLOWCHART_STEPS);

/**
 * One line of a run's record: one step, run once (see "Employee builder").
 * - `of`: which one of each list it ran for, outermost first, `n` counting from 0 in the list's
 *   order. A for each's line for its item k ends with its own `{ forEach, n: k }` and gives its
 *   `each` variable's value; its `done` line has no entry for itself. Every line on that item's path
 *   carries the same entry.
 * - `startedAt`, and `endedAt` unless the line `waits`: a review step's first line, while its path
 *   waits; its second has `endedAt` and `wayOut`, when it is answered or its time passes.
 * - `tookIn` and `gaveOut`: the values it was given and gave, each cut to
 *   MAX_RUN_RECORD_VALUE_LENGTH or withheld by the secret check on its computer.
 * - `wayOut` it took; `tries` it took; `failed`, why, in Isoplan's words, secret-checked.
 * - `onlyShown`: a trial run's step that did nothing outside; `tookIn` is what it would have sent.
 * - `cutShortByARestart`: the runner stopped while this step ran, so it has no `wayOut`; a later line
 *   for the same step and `of` is it run again.
 */
export const RunRecordStepSchema = z
  .object({
    step: FlowchartIdSchema,
    of: WhichOfEachList.optional(),
    startedAt: Time,
    endedAt: Time.optional(),
    waits: z.literal(true).optional(),
    tookIn: z.array(RunRecordValueSchema).max(MAX_STEP_VARIABLES * 2),
    gaveOut: z.array(RunRecordValueSchema).max(MAX_STEP_VARIABLES * 2),
    wayOut: FlowchartIdSchema.optional(),
    tries: z.number().int().positive().max(MAX_STEP_TRIES).optional(),
    failed: Detail.optional(),
    onlyShown: z.literal(true).optional(),
    cutShortByARestart: z.literal(true).optional(),
  })
  .superRefine((line, context) => {
    if ((line.endedAt === undefined) !== (line.waits === true)) context.addIssue({ code: "custom", path: ["endedAt"], message: "when the line ended: on every line but one that waits" });
    if (line.wayOut !== undefined && (line.waits || line.cutShortByARestart)) context.addIssue({ code: "custom", path: ["wayOut"], message: "none on a line that waits or was cut short by a restart" });
  });

/** How a run ended, as admins see it: `why` is its owner's alone. */
const runEndedAsAdminsSeeIt = {
  at: Time,
  how: z.enum(["ran", "failed", "stopped", "missed", "held-back"]),
  limit: JobLimitSchema.optional(),
  nextRunAt: Time.optional(),
};

const limitOnlyWhenStopped = (ended: { how: string; limit?: unknown }, context: z.RefinementCtx) => {
  if (ended.limit !== undefined && ended.how !== "stopped") context.addIssue({ code: "custom", path: ["limit"], message: "only on a stopped run" });
};

const RunEnded = z.object({ ...runEndedAsAdminsSeeIt, why: Detail.optional() }).superRefine(limitOnlyWhenStopped);

/**
 * One piece of the record of run `run` of a builder-made employee (see "Employee builder"), at most
 * MAX_RUN_RECORD_PIECE_LENGTH characters of JSON. Pieces are numbered `n` from 0; each never changes
 * once sent, each line goes in exactly one, and the runner keeps each until
 * `employee-run-record-received` names it.
 * - Piece 0 goes as the run starts, or is due for one that never started. After that the runner
 *   sends a piece with the lines that ended since the last, at each step's end or at most every
 *   `recordPieceSeconds` (runner.json) while lines wait, and starts a new piece before a line would
 *   take one past its cap.
 * - Exactly one of `save` (the save it ran) and `trial` (a trial run: `run` is its id).
 * - Only piece 0 has `scheduledFor` and `started`. A run that started has `started` there; one due by
 *   its schedule has `scheduledFor`, a trial run never. A run that never started (`missed`,
 *   `held-back`) is piece 0 alone with `scheduledFor`, no `started`, no steps, and `ended`.
 * - `ended` says the run is over; later pieces still come for paths that waited. `limit` only on a
 *   stopped run. A run restarted part-way resumes (see `cutShortByARestart`) or ends `failed`.
 * - Admins see only `run`, `trial`, `scheduledFor`, `started` and `ended`'s `at`, `how`, `limit` and
 *   `nextRunAt`; the rest is the owner's alone.
 * - Before a piece leaves, every value and every `failed` is secret-checked on the computer, and a
 *   match is replaced by `withheld` or by a line naming that computer's log.
 */
export const EmployeeRunRecordMessageSchema = z
  .object({
    type: z.literal("employee-run-record"),
    v: Version,
    employee: EmployeeIdSchema,
    run: RunId,
    trial: z.literal(true).optional(),
    save: EmployeeSaveIdSchema.optional(),
    n: z.number().int().nonnegative(),
    scheduledFor: Time.optional(),
    started: z.object({ at: Time, by: z.enum(["schedule", "person"]) }).optional(),
    steps: z.array(RunRecordStepSchema).max(200),
    ended: RunEnded.optional(),
  })
  .superRefine((piece, context) => {
    if ((piece.save === undefined) === (piece.trial === undefined)) context.addIssue({ code: "custom", path: ["save"], message: "save or trial: one of the two" });
    const neverStarted = piece.ended?.how === "missed" || piece.ended?.how === "held-back";
    if (piece.n > 0) {
      if (piece.scheduledFor !== undefined) context.addIssue({ code: "custom", path: ["scheduledFor"], message: "only on piece 0" });
      if (piece.started !== undefined) context.addIssue({ code: "custom", path: ["started"], message: "only on piece 0" });
      if (neverStarted) context.addIssue({ code: "custom", path: ["n"], message: "a run that never started is piece 0 alone" });
    } else {
      if (neverStarted && piece.started !== undefined) context.addIssue({ code: "custom", path: ["started"], message: "none on a run that never started" });
      if (!neverStarted && piece.started === undefined) context.addIssue({ code: "custom", path: ["started"], message: "on piece 0 of a run that started" });
      if (neverStarted && piece.steps.length > 0) context.addIssue({ code: "custom", path: ["steps"], message: "none on a run that never started" });
      if (piece.trial) {
        if (piece.scheduledFor !== undefined) context.addIssue({ code: "custom", path: ["scheduledFor"], message: "none on a trial run" });
        if (neverStarted) context.addIssue({ code: "custom", path: ["ended", "how"], message: "a trial run is never missed or held back" });
        else if (piece.started?.by === "schedule") context.addIssue({ code: "custom", path: ["started", "by"], message: "a person starts a trial run" });
      } else if ((neverStarted || piece.started?.by === "schedule") !== (piece.scheduledFor !== undefined)) {
        context.addIssue({ code: "custom", path: ["scheduledFor"], message: "on piece 0 of a run due by its schedule, and only then" });
      }
    }
    if (JSON.stringify(piece).length > MAX_RUN_RECORD_PIECE_LENGTH) context.addIssue({ code: "custom", path: [], message: `at most ${MAX_RUN_RECORD_PIECE_LENGTH} characters of JSON` });
  });

/** The most review steps whose paths wait on one computer, as `employee-reviews-still-waiting` lists them. */
export const MAX_REVIEWS_WAITING = 1000;

/**
 * A variable as what waits at a review step shows it: its `name`, `type` and a one-of's `options` as
 * the job had them when the run started, and its `value` where this path has set one (absent: not
 * set on this path), which fits its type.
 */
const ShownVariable = z
  .object({
    variable: FlowchartIdSchema,
    name: FlowchartVariableSchema.shape.name,
    type: FlowchartVariableSchema.shape.type,
    options: FlowchartVariableSchema.shape.options,
    value: FlowchartValueSchema.optional(),
  })
  .superRefine((shown, context) => {
    if (shown.options !== undefined && shown.type !== "one-of") context.addIssue({ code: "custom", path: ["options"], message: "only a one-of variable has choices" });
    const why = shown.value === undefined ? null : whyAValueDoesNotFit(shown, shown.value);
    if (why !== null) context.addIssue({ code: "custom", path: ["value"], message: why });
  });

/**
 * What waits at review step `step` of run `run` for its owner (see "Employee builder"), flowchart
 * jobs only, by the runner's `id` for it: the step's `title`, `of` (which one of each list, as a
 * run's record has it), `as` a draft or a question, the variables it `shows` and those it lets its
 * owner change (`canChange`, each among `shows`), its own answers (`waysOut`, never `no-answer`,
 * each marked `asksForACorrection` where it asks for one), and `expiresAt`, when its time passes
 * and the path takes `no-answer`. With the step's title, the card reads and edits without the job, which a later
 * save may change.
 * - Exactly one of `save` and `trial`; a trial run's goes to the builder page, never the floor.
 * - Secret-checked on the computer first: a match fails that path and nothing is sent. Its values
 *   are whole, so a review step whose message would pass MAX_RUN_MESSAGE_LENGTH fails its path in
 *   words.
 * - Sent again until `employee-review-waiting-received` names its id.
 * - While one `as: "draft"` from the last run waits, no new run starts, unless the job's schedule
 *   says `startsARunWhileADraftWaits`. A question holds none back.
 */
export const EmployeeReviewWaitingMessageSchema = z
  .object({
    type: z.literal("employee-review-waiting"),
    v: Version,
    id: z.uuid(),
    employee: EmployeeIdSchema,
    run: RunId,
    trial: z.literal(true).optional(),
    save: EmployeeSaveIdSchema.optional(),
    step: FlowchartIdSchema,
    title: everyStepHolds.title,
    of: WhichOfEachList.optional(),
    as: z.enum(["draft", "question"]),
    shows: z.array(ShownVariable).max(MAX_STEP_VARIABLES),
    canChange: z.array(FlowchartIdSchema).max(MAX_STEP_VARIABLES),
    waysOut: z
      .array(z.object({ id: FlowchartIdSchema, label: FlowchartWayOutSchema.shape.label, asksForACorrection: z.literal(true).optional() }))
      .min(1)
      .max(MAX_WAYS_OUT - 1),
    expiresAt: Time,
  })
  .superRefine((message, context) => {
    if ((message.save === undefined) === (message.trial === undefined)) context.addIssue({ code: "custom", path: ["save"], message: "save or trial: one of the two" });
    const shown = message.shows.map((variable) => variable.variable);
    checkEachOnce((i) => ["shows", i, "variable"], shown, context);
    checkEachOnce((i) => ["canChange", i], message.canChange, context);
    message.canChange.forEach((variable, i) => {
      if (!shown.includes(variable)) context.addIssue({ code: "custom", path: ["canChange", i], message: "among shows" });
    });
    checkEachOnce((i) => ["waysOut", i, "id"], message.waysOut.map((wayOut) => wayOut.id), context);
    message.waysOut.forEach((wayOut, i) => {
      if (wayOut.id === WAY_OUT.noAnswer) context.addIssue({ code: "custom", path: ["waysOut", i, "id"], message: "its own answers only, never no-answer" });
    });
    fitsInOneMessage(message, context);
  });

/**
 * Every review step's `id` that waits on this computer (see "Employee builder"), each once: the whole
 * list on each link and on each change. The office drops what it holds for this computer that isn't
 * listed.
 * - At most MAX_REVIEWS_WAITING wait on one computer, across all its employees: a path that reaches
 *   a review step while that many wait fails in words, and nothing is sent for it.
 */
export const EmployeeReviewsStillWaitingMessageSchema = z
  .object({
    type: z.literal("employee-reviews-still-waiting"),
    v: Version,
    ids: z.array(z.uuid()).max(MAX_REVIEWS_WAITING),
  })
  .superRefine((message, context) => checkEachOnce((i) => ["ids", i], message.ids, context));

/**
 * The answer to `employee-review-answered` (see "Employee builder"), by its `id`: applied; applied
 * `tooLate`, its time had passed and the path took `no-answer`; or `refused`: `unknown`, this computer
 * has nothing waiting by that id; `not-yours`, `by` isn't this runner's person; or `does-not-fit`, a
 * change that doesn't fit its variable or a way out the step doesn't have, with why in `says`, so
 * the floor shows it and the office stops sending it. `says` exactly with `does-not-fit`.
 */
export const EmployeeReviewAnswerAppliedMessageSchema = z
  .object({
    type: z.literal("employee-review-answer-applied"),
    v: Version,
    id: z.uuid(),
    employee: EmployeeIdSchema,
    tooLate: z.literal(true).optional(),
    refused: z.enum(["unknown", "not-yours", "does-not-fit"]).optional(),
    says: Detail.optional(),
  })
  .superRefine((message, context) => {
    if (message.tooLate && message.refused !== undefined) context.addIssue({ code: "custom", path: ["tooLate"], message: "tooLate or refused, never both" });
    if ((message.refused === "does-not-fit") !== (message.says !== undefined)) context.addIssue({ code: "custom", path: ["says"], message: "why, with does-not-fit and only then" });
  });

/**
 * A run's request to its employee's storage on the office (see "Employee builder"), by its `id`,
 * answered `employee-storage-answer`. It names exactly one of `key` (a get, set or remove step's,
 * joined) and `learnedBy` (what that step learned: a space of its own, which no key reaches).
 * - With `key`: `op` `get` and `remove` carry no value; `set` carries `value`; `add` a number
 *   `value`, added to the one kept as one act on the office; `keptForDays` only on `set` and `add`.
 *   A trial run only gets: the runner keeps its set, add and remove for that trial run.
 * - With `learnedBy`: `get`, or `set` with `learned` and `ifRevision`, the revision it read, so a
 *   change made meanwhile is refused `changed-meanwhile`. It is written for real in a trial run too.
 * - The runner checks `key` and `value` against the secret patterns, and `learned` against the
 *   secret and personal-data patterns: on a match nothing is sent and the step fails in words naming
 *   this computer's log. While a pattern file can't be read nothing is sent, and the step fails
 *   after `storageWaitSeconds`. A joined key past MAX_STORAGE_KEY_LENGTH, or a request past
 *   MAX_RUN_MESSAGE_LENGTH, fails the step in words before anything is sent.
 */
export const EmployeeStorageRequestMessageSchema = z
  .object({
    type: z.literal("employee-storage-request"),
    v: Version,
    id: z.uuid(),
    employee: EmployeeIdSchema,
    run: RunId,
    trial: z.literal(true).optional(),
    op: z.enum(["get", "set", "add", "remove"]),
    key: z.string().min(1).max(MAX_STORAGE_KEY_LENGTH).optional(),
    learnedBy: FlowchartIdSchema.optional(),
    value: FlowchartValueSchema.optional(),
    learned: WhatAStepLearnedSchema.optional(),
    ifRevision: z.number().int().nonnegative().optional(),
    keptForDays: z.number().int().min(1).max(MAX_KEPT_FOR_DAYS).optional(),
  })
  .superRefine((request, context) => {
    const issue = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
    if ((request.key === undefined) === (request.learnedBy === undefined)) issue("key", "key or learnedBy: one of the two");
    if (request.key !== undefined) {
      if (request.op === "set" && request.value === undefined) issue("value", "the value a set keeps");
      if (request.op === "add" && typeof request.value !== "number") issue("value", "the number an add adds");
      if ((request.op === "get" || request.op === "remove") && request.value !== undefined) issue("value", `none on a ${request.op}`);
      if (request.keptForDays !== undefined && request.op !== "set" && request.op !== "add") issue("keptForDays", "only on a set or an add");
      if (request.trial && request.op !== "get") issue("op", "a trial run only gets by key");
      if (request.learned !== undefined) issue("learned", "only with learnedBy");
      if (request.ifRevision !== undefined) issue("ifRevision", "only with learnedBy");
    }
    if (request.learnedBy !== undefined) {
      if (request.op !== "get" && request.op !== "set") issue("op", "get or set what a step learned");
      if (request.op === "set" && request.learned === undefined) issue("learned", "what the step learned, on a set");
      if (request.op === "set" && request.ifRevision === undefined) issue("ifRevision", "the revision it read, on a set");
      if (request.op !== "set" && request.learned !== undefined) issue("learned", "only on a set");
      if (request.op !== "set" && request.ifRevision !== undefined) issue("ifRevision", "only on a set");
      if (request.value !== undefined) issue("value", "only with key");
      if (request.keptForDays !== undefined) issue("keptForDays", "only with key");
    }
    fitsInOneMessage(request, context);
  });

/**
 * The answer to `employee-builder-session-start`, by its `id` (see "Employee builder"): the builder's
 * session started as `session`, or `refused`, why not in words. Exactly one of the two. From then on
 * `drive` `instruct`, `stop`, `interrupt`, `output`, `answer` and `release`, and the `driven`
 * messages, work by `session` as for any driven session, with no project.
 */
export const EmployeeBuilderSessionStartedMessageSchema = z
  .object({
    type: z.literal("employee-builder-session-started"),
    v: Version,
    id: DriveId,
    employee: EmployeeIdSchema,
    session: DrivenSessionId.optional(),
    refused: Detail.optional(),
  })
  .superRefine((message, context) => {
    if ((message.session === undefined) === (message.refused === undefined)) context.addIssue({ code: "custom", path: ["session"], message: "session or refused: one of the two" });
  });

/**
 * How the work of a builder's session started from an employee creation suggestion's click ended (see
 * "Employee builder", isoplan-app#458), by the start's `id`, once: `saved`; `left-unsaved-changes`,
 * the job can't run yet, so the employee is off with unsaved changes and no save; or `failed`, with
 * `why` in words. The one thing an owner is told that only the computer knows: the office makes
 * every other notice from what it already has.
 */
export const EmployeeCreationSuggestionBuildEndedMessageSchema = z.object({
  type: z.literal("employee-creation-suggestion-build-ended"),
  v: Version,
  id: DriveId,
  employee: EmployeeIdSchema,
  how: z.enum(["saved", "left-unsaved-changes", "failed"]),
  why: Detail.optional(),
});

/** One person's unsaved changes to a job, by the number the office gives each version of them. */
const Rev = z.number().int().nonnegative();

/** The most job templates `list-job-templates` lists. */
export const MAX_JOB_TEMPLATES = 50;
/** The most stages a job template has, and `say-stage` lists. */
export const MAX_JOB_TEMPLATE_STAGES = 20;
/** The most offices `list-employees` names. */
export const MAX_OFFICES = 100;

/**
 * What an employee builder's agent asks with one of its tools (see `employee-builder-request`), by
 * `tool`:
 * - `list-employees`: the employees the person may change, and the offices they may make one in.
 * - `make-employee`: a new employee named `name` in office `office`.
 * - `list-job-templates`: the job templates the office has.
 * - `start-from-job-template`: replace the person's unsaved changes at `rev` with job template
 *   `template`'s flowchart.
 * - `read-job`: the job as the person has it.
 * - `change-job`: apply `operation` to the person's unsaved changes at `rev`.
 * - `check-job`: the check, with the tools of the computer the employee runs on.
 * - `list-tools`: the tools connected on that computer.
 * - `save`: save the person's unsaved changes, `over` the latest save when they started from an
 *   older one.
 * - `set-on`: turn the employee on or off.
 * - `start-trial-run`: a trial run of the unsaved changes, through each list's first
 *   `firstOfEachList`, with what each AI and tool step does (absent: whatAStepDoesInATrialRun).
 * - `run-now`: run the saved job now.
 * - `read-run-record`: run `run`'s record (absent: the latest), piece `n` (absent: 0).
 * - `say-stage`: the whole list of a job template's stages as the agent has it now, for the person
 *   to see beside the conversation.
 */
export const EmployeeBuilderAskSchema = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("list-employees") }),
  z.object({ tool: z.literal("make-employee"), name: FlowchartJobSettingsSchema.shape.name, office: z.string().min(1).max(100) }),
  z.object({ tool: z.literal("list-job-templates") }),
  z.object({ tool: z.literal("start-from-job-template"), rev: Rev, template: FlowchartIdSchema }),
  z.object({ tool: z.literal("read-job") }),
  z.object({ tool: z.literal("change-job"), rev: Rev, operation: FlowchartJobOperationSchema }),
  z.object({ tool: z.literal("check-job") }),
  z.object({ tool: z.literal("list-tools") }),
  z.object({ tool: z.literal("save"), over: EmployeeSaveIdSchema.optional() }),
  z.object({ tool: z.literal("set-on"), on: z.boolean() }),
  z.object({
    tool: z.literal("start-trial-run"),
    firstOfEachList: z.number().int().min(1).max(MAX_TRIAL_RUN_FIRST_OF_EACH_LIST).optional(),
    stepsInTrialRun: z.record(FlowchartIdSchema, z.enum(IN_A_TRIAL_RUN)).optional(),
  }),
  z.object({ tool: z.literal("run-now") }),
  z.object({ tool: z.literal("read-run-record"), run: RunId.optional(), n: z.number().int().nonnegative().optional() }),
  z.object({
    tool: z.literal("say-stage"),
    stages: z.array(z.object({ stage: JobTemplateStageSchema.shape.stage, state: z.enum(["on", "settled"]), says: Detail.optional() })).max(MAX_JOB_TEMPLATE_STAGES),
  }),
]);

/** The asks that name no employee: every other ask is about the employee its request names. */
const ASKS_ABOUT_NO_EMPLOYEE = ["list-employees", "make-employee", "list-job-templates"];

/**
 * An employee builder's agent's ask with one of its tools (see "Employee builder",
 * EmployeeBuilderAskSchema), by the runner's `id` for it, answered `employee-builder-answer`. The
 * tools are served from the runner's local MCP endpoint, and the office knows who asks from the
 * runner's link: that runner's person. `session`: the session that asked, so the office marks what
 * its agent changed. `employee`: the employee it is about, on every ask but `list-employees`,
 * `make-employee` and `list-job-templates`. Each tool runs only when the person tells the agent to.
 * Before it leaves, the runner secret-checks every text in `change-job`'s operation, `make-employee`'s
 * name and `say-stage`'s stages: on a match nothing is sent, and the tool tells the agent in words
 * which field matched.
 */
export const EmployeeBuilderRequestMessageSchema = z
  .object({
    type: z.literal("employee-builder-request"),
    v: Version,
    id: z.uuid(),
    session: DrivenSessionId.optional(),
    employee: EmployeeIdSchema.optional(),
    ask: EmployeeBuilderAskSchema,
  })
  .superRefine((message, context) => {
    if (message.employee === undefined && !ASKS_ABOUT_NO_EMPLOYEE.includes(message.ask.tool)) context.addIssue({ code: "custom", path: ["employee"], message: `the employee ${message.ask.tool} is about` });
    fitsInOneMessage(message, context);
  });

/**
 * A runner's session sharing choice now (isoplan-app#466): config.json's `sessionSharing`, true,
 * false or null for the office's default. Sent when it changes, so the floor's Settings show it;
 * every hello says it too. Only from a runner whose hello says `sessionSharing`.
 */
export const SessionSharingChoiceMessageSchema = z.object({
  type: z.literal("session-sharing-choice"),
  v: Version,
  on: z.boolean().nullable(),
});

/**
 * The runner rejects the handover `id` for its person, its receiver (isoplan-app#469): the band's
 * Reject in Claude Code. The server checks the runner's person is the receiver, as the floor's Reject
 * does, and tells their runners their handovers again. Only to a server whose `handovers` says `rejected`.
 */
export const HandoverRejectMessageSchema = z.object({
  type: z.literal("handover-reject"),
  v: Version,
  id: HandoffId,
});

/**
 * A session of the runner's person showed that the handover `id` they made was rejected
 * (isoplan-app#469): the server marks it told, and leaves it out of their `handovers` from then on,
 * so no other session shows it. Only to a server whose `handovers` says `rejected`.
 */
export const HandoverRejectionSeenMessageSchema = z.object({
  type: z.literal("handover-rejection-seen"),
  v: Version,
  id: HandoffId,
});

/**
 * This computer's person can be offered an Isoplan profile (isoplan-app#531, ADR 0013), a page on
 * their own Isoplan account, for their floor alone to offer. Only to a server whose `session-sharing`
 * says `profileOffers`: sent once it has, after each hello, while the offer stands, and as it opens; it holds until `profile-offer-ended`, or until this runner's link has
 * closed. It says nothing of how much they use their agents: no number, no day, no repo (ADR 0004).
 */
export const ProfileOfferedMessageSchema = z.object({
  type: z.literal("profile-offered"),
  v: Version,
});

/** The offer on this link has ended, for good on this computer; only where `profile-offered` was sent. Not how: that is the person's own business. */
export const ProfileOfferEndedMessageSchema = z.object({
  type: z.literal("profile-offer-ended"),
  v: Version,
});

export const DataLayerMessageSchema = z.discriminatedUnion("type", [
  HelloMessageSchema,
  RunnerHelloMessageSchema,
  FullMessageSchema,
  ChangesMessageSchema,
  ReplyMessageSchema,
  RefusalMessageSchema,
  HandOverMessageSchema,
  HandOverCheckMessageSchema,
  TakeMessageSchema,
  TakenMessageSchema,
  AskRoomMessageSchema,
  AskCheckMessageSchema,
  AskedAckMessageSchema,
  DrivenMessageSchema,
  SessionSharingChoiceMessageSchema,
  HandoverRejectMessageSchema,
  HandoverRejectionSeenMessageSchema,
  ProfileOfferedMessageSchema,
  ProfileOfferEndedMessageSchema,
  AskExpertMessageSchema,
  ExpertCreationSuggestionMessageSchema,
  RunnerExpertCreationSuggestionEndedMessageSchema,
  ExpertCreationProgressMessageSchema,
  ExpertDefinitionMessageSchema,
  ExpertRecordWantedMessageSchema,
  ExpertInstanceStatesMessageSchema,
  ExpertQuestionMessageSchema,
  ExpertSetUpOfferedMessageSchema,
  ExpertProofFailedMessageSchema,
  ExpertInstanceLearnedMessageSchema,
  ExpertLearnedWantedAfterMessageSchema,
  TaskCreateMessageSchema,
  AttemptStartMessageSchema,
  TaskMessageSchema,
  TaskCancelMessageSchema,
  TaskReportAckMessageSchema,
  TaskStartMessageSchema,
  AskLeadMessageSchema,
  LeadQuestionAckMessageSchema,
  LeadReplyMessageSchema,
  MessageSessionMessageSchema,
  LeadMessageAckMessageSchema,
  TaskEscalationAckMessageSchema,
  TaskGateMessageSchema,
  GateAckMessageSchema,
  EmployeeRunsMessageSchema,
  EmployeeDraftsMessageSchema,
  EmployeeDraftDecisionAppliedMessageSchema,
  EmployeeDraftAfterApprovalMessageSchema,
  EmployeeCreationSuggestionMessageSchema,
  EmployeeCreationSuggestionJobMessageSchema,
  MakingAnEmployeeMessageSchema,
  EmployeeJobAppliedMessageSchema,
  ConnectedToolsMessageSchema,
  ComputerJobDefaultsMessageSchema,
  EmployeeRunStartedMessageSchema,
  EmployeeRunRecordMessageSchema,
  EmployeeReviewWaitingMessageSchema,
  EmployeeReviewsStillWaitingMessageSchema,
  EmployeeReviewAnswerAppliedMessageSchema,
  EmployeeStorageRequestMessageSchema,
  EmployeeBuilderSessionStartedMessageSchema,
  EmployeeCreationSuggestionBuildEndedMessageSchema,
  EmployeeBuilderRequestMessageSchema,
  MultiplayerInviteMessageSchema,
  MultiplayerBriefMessageSchema,
  MultiplayerSendPointMessageSchema,
  MultiplayerGiveOutcomeMessageSchema,
  MultiplayerPointShownMessageSchema,
  MultiplayerSaidMessageSchema,
  MultiplayerHeardTakenMessageSchema,
  MultiplayerEndMessageSchema,
  MultiplayerInvitationAnswerMessageSchema,
  ConflictCheckMessageSchema,
  ConflictCheckedMessageSchema,
  ConflictOutcomeMessageSchema,
  ConflictToldShownMessageSchema,
  ConflictChangedMessageSchema,
]);

// Office server → data layer.

/** Asks the data layer to send its facts in full. */
export const RepairMessageSchema = z.object({
  type: z.literal("repair"),
  v: Version,
  reason: z.string().optional(),
});

/**
 * A note for the later editor of `file`, which the data layer adds to `agent`'s next tool result.
 * With `key` (isoplan-app#480), from a server that reads file facts by key: `file` is the file's own
 * name, and `text` writes the file as `{file}`, which the data layer fills in with the path of
 * `agent`'s latest edit with that key, or with `file` when it has none, so the agent reads the
 * path it knows and the server never had.
 * With `between` (isoplan-app#490), only to a session whose fact says `agreesOnConflicts`: the server
 * opened a conflict with the other session (conflict-between-agents.ts), so the two changes are compared
 * before the agent is given `text`.
 */
export const ConflictMessageSchema = z.object({
  type: z.literal("conflict"),
  v: Version,
  agent: z.string().min(1),
  file: z.string().min(1),
  key: z.string().min(1).optional(),
  text: z.string().min(1),
  between: ConflictBetweenSchema.optional(),
});

/**
 * Sent after a hello is let in, by a server that reads where an edit or command lands (#74): the
 * projects of the session's office it may report work in, lower-cased: every one with a remote, and
 * of those with none (`local:`), only the hello's own machine's. A data layer reports a file,
 * command or worktree outside the session's own project only for one of these, and one that hasn't
 * had a welcome on its connection keeps them on the machine, as an older server would read them as
 * the session's own.
 */
export const WelcomeMessageSchema = z.object({
  type: z.literal("welcome"),
  v: Version,
  projects: z.array(z.string().min(1)),
  // `fileKeys` (isoplan-app#480): this server reads file facts only by `key` and `name`
  // (FileFactSchema). A data layer sends it edits and reads with a key, and no path anywhere in
  // them or in `doing`; to a server without it, it sends no edits or reads and no `doing.file`.
  fileKeys: z.literal(true).optional(),
  // `agreesOnConflicts` (isoplan-app#490): this server takes the messages of conflict-between-agents.ts.
  // A session sends none on a connection whose welcome didn't say it.
  agreesOnConflicts: z.literal(true).optional(),
});

/** Something the data layer should show. */
export const ErrorMessageSchema = z.object({
  type: z.literal("error"),
  v: Version,
  code: z.string().min(1),
  message: z.string(),
});

/**
 * Something for the machine to answer, with a reply or a refusal carrying the same id. `session` is
 * the session it concerns: the lead whose fork answers or writes the brief, or the session whose
 * agent asked its owner. `room` is the room the caps count against.
 */
export const RequestMessageSchema = z.discriminatedUnion("kind", [
  // Someone the room was handed to asks it a question.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("answer-question"),
    session: z.string().min(1),
    room: z.string().min(1),
    from: Account,
    question: z.string().min(1),
  }),
  // The sender handed the room over from the floor: write the brief and push, for this handoff.
  // `task` (protocol 0.10.0): a spin-off, so the brief is written for that task. The reply's handoff
  // doesn't repeat it: the server has it.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("write-brief"),
    session: z.string().min(1),
    room: z.string().min(1),
    handoff: HandoffId,
    to: Account,
    task: Task.optional(),
  }),
  // The owner answered their agent's question from the floor. `question` is the question fact's id,
  // and `answers` maps each question's text to its answer. `annotations` (protocol 0.11.0 on), keyed
  // by question text as `answers` is: the owner's notes on each answer, and the preview of the option
  // they chose, as Claude Code's own dialog gives them. `chat` (protocol 0.11.1 on): the owner chose
  // "Chat about this" instead of answering, which ends the call as Claude Code's own dialog does, with
  // the agent told the owner wants to clarify the questions; `answers` is then empty.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("owner-answer"),
    session: z.string().min(1),
    question: z.string().min(1),
    answers: z.record(z.string(), z.string()),
    annotations: z.record(z.string(), z.object({ notes: z.string().optional(), preview: z.string().optional() })).optional(),
    chat: z.literal(true).optional(),
  }),
  // The owner sends their session a message from the floor (protocol 0.8.0 on), sent only for a
  // session whose fact says `takesMessages`: the plugin in that session submits `text` as the owner's
  // own turn, or queues it behind the running one. `from` is the person sending, whom the data layer
  // checks is the session's owner (its hello's account), and refuses `not-owner` otherwise.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("owner-message"),
    session: z.string().min(1),
    from: Account,
    text: z.string().trim().min(1).max(MAX_OWNER_MESSAGE_LENGTH),
  }),
  // The receiver clicked Focus this session on the floor (protocol 0.3.8): the runner of the machine
  // that took this handoff into Orca brings its session to the front there.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("focus"),
    handoff: HandoffId,
  }),
  // The receiver pressed Accept on the handover's page (isoplan-app#466), opened from the status line
  // of `session`, a bare Claude Code session id: the runner submits `/isoplan:take <code>` as that
  // session's next turn, if the session is open on its machine. Sent to each of the receiver's runners
  // whose hello says `sessionSharing`.
  z.object({
    type: z.literal("request"),
    v: Version,
    id: RequestId,
    kind: z.literal("take-in-session"),
    session: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    code: z.string().min(1).max(20),
  }),
]);

/**
 * The request is over (its handoff was cancelled, dismissed or replaced): the machine drops what it
 * holds for it, and doesn't send or push what it was still writing. From protocol 0.4.0 `id` may be
 * a take's session id, to a runner taking a handoff from the floor that was cancelled or timed out:
 * the take opens nothing more (a take into the Claude app doesn't open the app).
 */
export const DropMessageSchema = z.object({
  type: z.literal("drop"),
  v: Version,
  id: RequestId,
});

/**
 * The owner released what the secret scan withheld, so the machine sends it now. On the runner's
 * link `id` is the request whose reply was withheld; on a session's link it is the withheld
 * report's `withheld.id`, and only that exact report is released.
 */
export const ReleaseMessageSchema = z.object({
  type: z.literal("release"),
  v: Version,
  id: RequestId,
});

/**
 * A handoff for the receiver to take: sent to their runner when they take it from the floor, or to
 * their session in answer to a take code.
 */
export const HandoffMessageSchema = z
  .object({
    type: z.literal("handoff"),
    v: Version,
    handoff: HandoffSchema,
    // To a runner: how to open the session (a terminal, by default, headless, with no window, in Orca,
    // sent only to a runner that said `orca`, in the Claude app, sent only to a runner that said
    // `desktop`, or, from protocol 0.5.0, as a session driven from the floor, sent only to a runner that
    // said `drive`), and the session id to open it under, which is the one the server will let join the room.
    mode: z.enum(["terminal", "headless", "orca", "desktop", "driven"]).optional(),
    session: z.string().uuid().optional(),
    // With mode `driven`, and then all required: the person taking it, whom the runner checks is its
    // own person, as for a drive request; the room it joins; and the permission mode they asked for.
    by: Account.optional(),
    room: Room.optional(),
    permissions: DrivePermissionsSchema.optional(),
  })
  .superRefine((message, context) => {
    if (message.mode !== "driven") return;
    for (const key of ["session", "by", "room", "permissions"] as const) {
      if (message[key] === undefined) context.addIssue({ code: "custom", path: [key], message: "required for a take as a driven session" });
    }
  });

/** A hand-over-check passed: `to` is the receiver the server found for the name given. */
export const HandOverReadyMessageSchema = z.object({
  type: z.literal("hand-over-ready"),
  v: Version,
  handoff: HandoffId,
  to: Account,
});

/**
 * The sender's hand-over reached the room: `to` is the receiver the server found for the name given.
 * `notice` (isoplan-app#466), from a server that sends it: how the receiver is told, or, when the
 * office couldn't email them, the take command to pass on, never the invite link itself. `invite`:
 * the link that invites them to join the office, while it is the sender's to pass on (the email
 * didn't go, or is still being sent), kept beside the notice so the command can keep it out of the
 * session's transcript. `code` (isoplan-app#466), from a server that sends it: the take code the
 * handover waits under now, which the command always prints, so the sender can pass it on whatever
 * the notice says, a handover to themselves included.
 */
export const HandedOverMessageSchema = z.object({
  type: z.literal("handed-over"),
  v: Version,
  handoff: HandoffId,
  to: Account,
  code: z.string().min(1).max(20).optional(),
  notice: z.string().min(1).max(2000).optional(),
  invite: z.string().min(1).max(2000).optional(),
});

/**
 * Where a question asked of the room stands (#49), sent in answer to ask-room and ask-check, and
 * down the asking session's own link when an answer arrives after it stopped polling. `queued`: the
 * owner's machine can't answer now (it is off, its runner is away, a cap is reached, or the fork
 * couldn't answer), and it is asked again later; `note` says why. `asking`: the owner's runner is
 * answering. `withheld`: the answer matched a secret pattern on the owner's machine, which keeps it
 * until they release it. `answered`, with `answer`. `dropped`: it won't be answered (the owner
 * turned asking off, the handoff was dismissed, or it ran out of tries or time); `note` says why.
 * `text` is the question as it was asked, `owner` the name of the person whose session answers, and
 * `key` the ask's own key.
 * An answered or dropped question is sent again down the session's own link until it is acked.
 * A question asked of an expert (protocol 0.13.0) has `expert`, and `owner` is the host's name; its
 * `code` says where it stands for ask_expert, and an answered one has the `commit` and `branch` its
 * answer describes. From 0.17.0 no office sends one for an expert's question, which the asker's own
 * runner answers, though an office from before 0.17.0 may still send a late end.
 * A question a session started for a task asked its lead (isoplan-app#361) has `lead`, the lead
 * session, and `owner` is the lead's person.
 */
export const AskedMessageSchema = z.object({
  type: z.literal("asked"),
  v: Version,
  question: RequestId,
  text: z.string().min(1),
  state: z.enum(["queued", "asking", "withheld", "answered", "dropped"]),
  answer: z.string().min(1).optional(),
  note: z.string().min(1).optional(),
  owner: z.string().optional(),
  /** The `key` the question was asked under, so the asking side knows which of its asks it was. */
  key: z.string().min(1).max(100).optional(),
  expert: ExpertNameSchema.optional(),
  code: ExpertCodeSchema.optional(),
  commit: Commit.optional(),
  branch: BranchName.optional(),
  lead: z.string().min(1).optional(),
});

/**
 * Whether this session may ask `room` now (#49), sent down its own link when it connects in a room
 * that was handed to its person, and whenever that changes: a take grants it, and the owner can
 * turn it off and on again.
 */
export const AskRightsMessageSchema = z.object({
  type: z.literal("ask-rights"),
  v: Version,
  room: z.string().min(1),
  owner: Account,
  granted: z.boolean(),
});

/**
 * The handovers of a runner's person (isoplan-app#466), the whole list each time: sent to each of
 * their runners after its hello, and whenever one of them changes. `waiting`: offered to them by
 * someone else, not taken yet, with the take code, the giver's name and the project (repo) it is in,
 * for the status line of their sessions, and `linkSecret`, from which the runner makes the key of
 * each session's link to the office's handover page (HMAC-SHA256 of the bare session id, base64url):
 * that key opens the page, and takes the handover there, for that session alone, while it waits;
 * and `repos`, the path and remote of each repo it checks out, so the runner refuses a take only for
 * changes in those (older servers leave it out); and `title` (protocol 0.25.0), the handoff's title, when
 * it has one. `given`: made from one of their sessions, open (being written, held or offered) or taken
 * (`takenAt`), so the runner keeps that session askable while its handover is open and for a while
 * after it is taken. `took`: taken into one of their sessions, with whether that session may ask the
 * room now, so a session the runner doesn't report (session sharing off) still hears its ask rights.
 * `rejected` (isoplan-app#469): made by them for someone else, rejected by its receiver (`by`, their
 * name), with any reason they gave, the repo's name, the giving session and when, until a runner says
 * one of their sessions showed it (`handover-rejection-seen`). A server that sends `rejected`, even
 * empty, takes `handover-reject` and `handover-rejection-seen`; one from before leaves it out.
 * Sent only to a runner whose hello says `sessionSharing`.
 */
export const HandoversMessageSchema = z.object({
  type: z.literal("handovers"),
  v: Version,
  waiting: z
    .array(
      z.object({
        id: HandoffId,
        from: z.string(),
        code: z.string().min(1).max(20),
        project: z.string().min(1).max(500),
        linkSecret: z.string().min(16).max(200),
        task: z.boolean(),
        repos: z.array(HandoffRepoSchema.pick({ path: true, remote: true })).max(100).optional(),
        title: HandoffTitle.optional(),
      }),
    )
    .max(500),
  given: z.array(z.object({ id: HandoffId, session: z.string().min(1), open: z.boolean(), takenAt: z.string().optional() })).max(500),
  took: z.array(z.object({ id: HandoffId, session: z.string().min(1), room: z.string().min(1), owner: Account, granted: z.boolean() })).max(500),
  rejected: z
    .array(z.object({ id: HandoffId, by: z.string(), reason: z.string().min(1).max(MAX_REJECT_REASON_LENGTH).optional(), repo: z.string().min(1).max(500), session: z.string().min(1), at: z.string() }))
    .max(500)
    .optional(),
});

/**
 * Session sharing for a runner's person on this office server (isoplan-app#466, ADR 0016): whether
 * their sessions go into its offices unless their machine says otherwise (`default`, from the plan),
 * and which offices an admin requires it on in: `requiredRepos`, the repos (project ids) of those
 * offices, and `required` when every office on the server requires it. Sent to each runner first,
 * at once after its hello, before anything else, so a runner that hears something else first, or
 * nothing, knows the server is from before; and again whenever it changes. With `set`, the person
 * chose it on the floor just now: the runner writes it to config.json's `sessionSharing`. Sent only
 * to a runner whose hello says `sessionSharing`; one from before goes on sharing.
 * `sources` (isoplan-app#489): the coding agents whose sessions this server takes, by their source.
 * Absent, it takes `claude-code` alone: it is from before other agents, and would refuse a whole
 * message that names one. So a session of another source, its hello and whatever it asks, hands over
 * or takes included, goes only to a server that lists that source on the runner's connection that is
 * up now: a server put back to an earlier version lists none on the next one. Strings, not
 * SourceSchema, so a source newer than the runner doesn't cost it the message.
 *
 * `profileOffers` (isoplan-app#531): this server takes `profile-offered` and `profile-offer-ended`. A
 * runner sends them only to a server that said so on its link, since one from before them writes what
 * it drops, with the computer's name, to its log.
 */
export const SessionSharingMessageSchema = z.object({
  type: z.literal("session-sharing"),
  v: Version,
  default: z.boolean(),
  required: z.boolean(),
  requiredRepos: z.array(z.string().min(1).max(500)).max(5000).optional(),
  set: z.boolean().optional(),
  sources: z.array(z.string().min(1).max(50)).max(20).optional(),
  profileOffers: z.literal(true).optional(),
});


/**
 * The experts this session may ask now (protocol 0.13.0), the whole list each time, sorted by name:
 * sent down the session's own link after its `full`, and whenever the list changes, only to a session
 * whose fact says `asksExperts`. An empty list means none.
 */
export const ExpertRightsMessageSchema = z.object({
  type: z.literal("expert-rights"),
  v: Version,
  experts: z.array(ExpertRightSchema).max(MAX_EXPERTS),
});

const drive = { type: z.literal("drive"), v: Version, id: DriveId, by: Account };

/**
 * A person acting on a driven session from the floor (protocol 0.5.0), sent only to a runner that said
 * `drive`, and only to the owner's own runner. `by` is the person acting, whom the runner checks is its
 * own person, and refuses `not-owner` otherwise. The runner answers by `id` (see `driven`). Nothing is
 * queued: the server refuses a request for a runner that isn't linked at once (`offline`, see
 * FloorDriveRefusalReason).
 */
export const DriveMessageSchema = z.discriminatedUnion("kind", [
  // Start a driven session for `room`, a room of `project` that `by` is in. It opens in the folder of
  // the first of `roomSessions` (the room's sessions on this machine, newest first) that the runner
  // has its own record of, still there and in a repo the office takes. With none, the start is
  // refused `no-folder`: the runner doesn't look for some other checkout of `project`, as a take does.
  // `instruction`, the first, is the turn named by this request's id. `permissions` is the mode
  // the person asked for; the runner runs `bypassPermissions` only where `drive-policy` allows it.
  // Or, with `folder` and no `room` or `roomSessions` (#67): a fresh session in a new room, in one of
  // the folders the runner's last `folders` listed for `project`, with nothing from any room passed
  // in. Its room is its own, `room:<session>`, the one a session that says hello alone is given,
  // which `started`, `held` and `holding` name. A folder it didn't list for that project, or that is no longer in it, is refused `no-folder`.
  // With `branch` too (protocol 0.9.0, only with `folder`): one of the `branches` the runner listed
  // for that repo. The branch the folder is on opens the folder; another opens in a git worktree of
  // that branch beside it, so the folder's own branch is never switched. A branch it didn't list is
  // refused `no-folder`. A runner from before 0.9.0 ignores `branch` and opens the folder as it is.
  // With `mode` (protocol 0.10.0, only with `folder` and `instruction`, and only to a runner whose
  // hello says it in `starts`): where the session opens, as a take's mode: `driven`, the default, as
  // above; or in Orca (in a worktree of the branch Orca makes in the repo's Orca workspace, when the
  // folder isn't on it), the Claude app, a terminal window or a background session, in the folder and
  // on the branch above, with `instruction` its first message. Such a start is answered `opened`, or
  // `refused`; `permissions` counts only for `driven`, and the runner's cap is for those alone.
  // With `hidden: true` (protocol 0.14.0, isoplan-app#315, only with `folder`, never with mode `orca`,
  // which would list it, and only to a runner whose hello says `hiddenStarts`): the session works in
  // a clone of the repo Isoplan keeps for itself, not in the folder named, so the person's other tools
  // (Orca, IDEs) don't list its folder; with `branch`, in a worktree of that clone on it.
  // Or, with `task` and none of `room`, `folder`, `roomSessions`, `mode` or `hidden` (protocol 0.19.0,
  // isoplan-app#253, only to a runner whose hello says `taskStarts`): a session for a lead's task,
  // run from the floor, under the bare uuid `task.session`, which the server gave its attempt. It
  // opens in a new worktree, on a new branch from where the lead's folder is, beside the folder of
  // the lead session `task.lead`, which the runner must have its own record of (`no-folder` without
  // one), in a room of its own. Its first instruction is the brief the runner writes for the task,
  // its attempt and the protocol's rules; `instruction` is left out.
  // Or, with `multiplayer` beside `folder`, and `branch` and `mode` if named (isoplan-app#530, only to a
  // runner whose hello says `multiplayer`): a colleague's session in a multiplayer session, under the
  // bare uuid `multiplayer.session`. It is there to read the code, not to change it, and its model and effort are
  // the runner's own settings. Its first instruction is the brief the runner writes for the role;
  // `instruction` is left out. Its mode is `driven`, `terminal` or `orca`: it can't be started that way
  // in the Claude app.
  z
    .object({
      ...drive,
      kind: z.literal("start"),
      room: Room.optional(),
      folder: Folder.optional(),
      branch: BranchName.optional(),
      project: ProjectSchema,
      roomSessions: z.array(DrivenSessionId).max(MAX_ROOM_SESSIONS).optional(),
      instruction: Instruction.optional(),
      permissions: DrivePermissionsSchema,
      mode: z.enum(["terminal", "headless", "orca", "desktop", "driven"]).optional(),
      hidden: z.boolean().optional(),
      task: z.object({ id: TaskIdSchema, attempt: TaskIdSchema, spec: z.string().trim().min(1).max(MAX_TASK_SPEC_LENGTH), lead: DrivenSessionId, session: z.uuid() }).optional(),
      multiplayer: MultiplayerStartSchema.optional(),
    })
    .superRefine((message, context) => {
      if (message.multiplayer !== undefined) {
        for (const key of ["room", "roomSessions", "hidden", "instruction", "task"] as const) {
          if (message[key] !== undefined) context.addIssue({ code: "custom", path: [key], message: "a colleague's session opens in a folder, with the runner's brief" });
        }
        if (message.folder === undefined) context.addIssue({ code: "custom", path: ["folder"], message: "a colleague's session names the folder it opens in" });
        if (message.mode === "desktop" || message.mode === "headless") context.addIssue({ code: "custom", path: ["mode"], message: "a colleague's session runs from the floor, in a terminal or in Orca" });
        return;
      }
      if (message.task !== undefined) {
        for (const key of ["room", "folder", "branch", "roomSessions", "mode", "hidden", "instruction"] as const) {
          if (message[key] !== undefined) context.addIssue({ code: "custom", path: [key], message: "a start for a task opens beside its lead's folder, with the runner's brief" });
        }
        return;
      }
      if (message.hidden && message.mode === "orca") context.addIssue({ code: "custom", path: ["hidden"], message: "a hidden start doesn't open in Orca, which would list its folder" });
      if (message.mode !== undefined && message.mode !== "driven") {
        if (message.folder === undefined) context.addIssue({ code: "custom", path: ["folder"], message: "a start that opens outside the floor names a folder" });
        if (message.instruction === undefined) context.addIssue({ code: "custom", path: ["instruction"], message: "a start that opens outside the floor names its first instruction" });
      }
      if (message.folder === undefined) {
        if (message.room === undefined) context.addIssue({ code: "custom", path: ["room"], message: "a start names a room, or a folder" });
        if (message.branch !== undefined) context.addIssue({ code: "custom", path: ["branch"], message: "a start names a branch only with a folder" });
        if (message.hidden) context.addIssue({ code: "custom", path: ["hidden"], message: "a start is hidden only with a folder" });
        return;
      }
      for (const key of ["room", "roomSessions"] as const) {
        if (message[key] !== undefined) context.addIssue({ code: "custom", path: [key], message: "a start in a folder opens a new room, with nothing from another" });
      }
    }),
  // The next instruction, `text`; this request's id names the turn it starts.
  z.object({ ...drive, kind: z.literal("instruct"), session: DrivenSessionId, text: Instruction }),
  // End the session's process, mid-turn or not; the next instruction opens it again. With `remove`
  // (protocol 0.12.0), the runner also forgets it, never to open it again, and answers `released`
  // `removed`. A runner from before 0.12.0 ignores `remove` and answers `released` `stopped`.
  z.object({ ...drive, kind: z.literal("stop"), session: DrivenSessionId, remove: z.literal(true).optional() }),
  // Stop the reply in progress (protocol 0.12.0), keeping the process and the session: the turn ends
  // `turn-ended` `stopped`. With no turn running it does nothing, and nothing is sent back.
  z.object({ ...drive, kind: z.literal("interrupt"), session: DrivenSessionId }),
  // Take it back to my terminal: end the process cleanly and answer `handed-back` with the command.
  z.object({ ...drive, kind: z.literal("hand-back"), session: DrivenSessionId }),
  // Send the full output of `turn`, or of the whole session without one.
  z.object({ ...drive, kind: z.literal("output"), session: DrivenSessionId, turn: DriveId.optional() }),
  // The owner's answer to the runner's prompt `prompt`.
  z.object({ ...drive, kind: z.literal("answer"), session: DrivenSessionId, prompt: DriveId, answer: z.enum(["allow", "deny"]) }),
  // The owner released the reply or output the secret scan withheld as `withheld`: the runner answers
  // `output` under this request's id, with the released text, or `refused` `not-found` when it holds
  // nothing withheld under that id.
  z.object({ ...drive, kind: z.literal("release"), session: DrivenSessionId, withheld: DriveId }),
  // Install Claude Code for the terminal on this machine (protocol 0.7.0, #180), sent only to a runner
  // that said `claude`, on its person's press, which is their consent: the runner runs Anthropic's
  // native installer (claude.ai/install.ps1 on Windows, claude.ai/install.sh elsewhere) with no
  // window, and answers with `claude` messages under this id. One while another install or sign-in
  // runs is refused `busy`.
  z.object({ ...drive, kind: z.literal("install-claude") }),
  // Sign Claude Code for the terminal in (protocol 0.7.0): the runner runs `claude auth login` with no
  // window, which opens the sign-in in the browser on this machine, and answers with `claude`
  // messages under this id once it is signed in, or it gave up. With no claude binary it is refused
  // `no-claude`; while another install or sign-in runs, `busy`.
  z.object({ ...drive, kind: z.literal("sign-in-claude") }),
]);

/**
 * Where people may skip permission prompts in driven sessions (protocol 0.5.0): `bypassAllowed` lists
 * the projects, lower-cased, whose office allows `bypassPermissions`; an admin can turn it off for the
 * whole office. A project id here is as long as it comes, as everywhere in the protocol, so any
 * project the server holds can be listed. Sent to a runner that said `drive` once its hello is let in,
 * before any drive request, and again whenever an admin changes it. The runner sends no `driven`
 * message on a connection before the first one has come on it. Until one arrives on a connection,
 * and in any project it doesn't list, the runner opens no session's process with `bypassPermissions`:
 * not to start, reopen or restore one. What a session already running does when its project leaves
 * the list is the runner's to decide (#42).
 *
 * It is a message of its own, not a field of each start, because the runner enforces it as a standing
 * rule: a change has to reach the runner while its sessions run, and a session the runner restores
 * after its own restart comes with no start. Kept apart from a start's `permissions`, which is the
 * person's own choice, a mistake in the server's start path alone can't skip prompts in a project
 * whose office hasn't allowed it. It is by project because one server can host several offices, and a
 * runner's link serves all of them.
 */
export const DrivePolicyMessageSchema = z.object({
  type: z.literal("drive-policy"),
  v: Version,
  bypassAllowed: z.array(z.string().min(1)).max(1000),
});

/**
 * Create the expert the expert creation suggestion `expertCreationSuggestionId` drafted (protocol
 * 0.15.0), as the person who confirmed it (`by`) set it on the floor, sent to the runner of the
 * computer they chose, one of their own, which checks `by` is its own person. The runner finds its
 * checkout of `project`, writes the expert file `key` with `subject`, `model`, `area` and `proof`, and
 * answers with `expert-creation-progress` under `request`. Nothing is queued: the server refuses at
 * once when that runner isn't linked.
 */
export const CreateExpertFromSuggestionMessageSchema = z.object({
  type: z.literal("create-expert-from-suggestion"),
  v: Version,
  request: RequestId,
  expertCreationSuggestionId: ExpertCreationSuggestionId,
  key: ExpertNameSchema,
  subject: Subject,
  model: Model,
  project: ProjectSchema,
  area: Area,
  proof: Proof,
  by: Account,
});

/**
 * Draft an office-wide expert creation suggestion on `folder` of `project` (protocol 0.15.0), which
 * several sessions searched within the period: sent to the runner of the latest of them. `sessions`:
 * those on this runner's machine, newest first, whose work in the folder the draft is made from; the
 * first is the suggestion's `session`. The runner answers with `expert-creation-suggestion`, scope
 * `office`, whose `id` is `request`, or with `expert-creation-suggestion-ended` `no-draft`.
 * `searchedBySessions` and `searchWindowDays` let the runner say why it is office-wide.
 */
export const DraftOfficeWideExpertCreationSuggestionMessageSchema = z.object({
  type: z.literal("draft-office-wide-expert-creation-suggestion"),
  v: Version,
  request: ExpertCreationSuggestionId,
  project: ProjectSchema,
  folder: AreaPathSchema,
  sessions: z.array(z.string().min(1)).min(1).max(MAX_EXPERT_CREATION_SUGGESTION_SESSIONS),
  /** How many sessions in the office, on any machine, searched the folder within the window. */
  searchedBySessions: z.number().int().positive(),
  /** The window, in days: the office's `officeWideSuggestionWindowDays`. */
  searchWindowDays: z.number().positive(),
});

/**
 * One area this runner's person dismissed: a folder of a project, by its id, lower-cased. "Not now"
 * lasts `until` a time, after which the same area may be suggested again; "Don't suggest this again"
 * lasts `forever`. Exactly one of the two.
 */
const ExpertCreationSuggestionDismissalSchema = z
  .object({
    project: z.string().min(1),
    folder: AreaPathSchema,
    until: z.iso.datetime({ offset: true }).optional(),
    forever: z.literal(true).optional(),
  })
  .superRefine((dismissal, context) => {
    if ((dismissal.until === undefined) === (dismissal.forever === undefined)) context.addIssue({ code: "custom", path: ["until"], message: "a dismissal lasts until a time, or forever: one of the two" });
  });

/**
 * The areas this runner's person dismissed (protocol 0.15.0), the whole list each time: sent to a
 * runner that said `canCreateExpertsFromSuggestions` once its hello is let in, even an empty one, and
 * whenever the list changes. The runner suggests no expert on an area it lists, and sends none of its
 * expert creation suggestion messages on a connection before the connection's first one (see
 * `expert-creation-suggestion`).
 */
export const ExpertCreationSuggestionDismissalsMessageSchema = z.object({
  type: z.literal("expert-creation-suggestion-dismissals"),
  v: Version,
  dismissals: z.array(ExpertCreationSuggestionDismissalSchema).max(MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS),
});

const expertCreationSuggestionEnded = { type: z.literal("expert-creation-suggestion-ended"), v: Version, id: ExpertCreationSuggestionId };

/**
 * How the expert creation suggestion `id` ended (protocol 0.15.0), sent to the runner that sent it:
 * `made`, once the expert `key` is created and ready (with the key the person set, which may differ
 * from the draft's), so the runner can tell the session that showed the need; `dismissed`, by a person
 * on the floor, and only that; `refused`, the office won't keep it (its repo isn't taken there, the
 * session is someone else's, it names an id the office didn't ask for, and the like); `expired`,
 * unopened or with no expert created for the period the server keeps expert creation suggestions.
 */
export const ServerExpertCreationSuggestionEndedMessageSchema = z.discriminatedUnion("why", [
  z.object({ ...expertCreationSuggestionEnded, why: z.literal("made"), key: ExpertNameSchema }),
  z.object({ ...expertCreationSuggestionEnded, why: z.enum(["dismissed", "refused", "expired"]) }),
]);

/**
 * Every expert record whose project an office on this server holds (protocol 0.17.0), the whole list
 * each time, each marked `yours` for this runner's person, and the caps of asks.json that the
 * asker's runner checks over its person's questions on all their computers (`asking`): open
 * questions per person per expert, questions per person in the last day, and the hours after which
 * a question still unanswered ends. Sent to a runner that said `expertInstances` once its hello is
 * let in, even an empty one, and whenever it changes; the first on a connection opens the family on
 * it (see "Expert records and instances"). Each key once. `sharesWhatExpertInstancesLearn` (protocol
 * 0.18.0): this server takes and sends the messages of "What instances learn", said only to a runner
 * whose hello said it; the first directory on a connection decides it for that connection.
 * `employees` (isoplan-app#341): this server takes employees and sends the messages of "Employees",
 * said only to a runner whose hello said it, and decided for a connection by its first directory too.
 * `employeeBuilder` (isoplan-app#449): this server takes builder-made employees and sends the
 * messages of "Employee builder", said and decided the same way.
 */
export const ExpertDirectoryMessageSchema = z
  .object({
    type: z.literal("expert-directory"),
    v: Version,
    experts: z.array(ExpertDirectoryEntrySchema).max(MAX_EXPERT_RECORDS),
    asking: z.object({
      openPerPersonPerExpert: z.number().int().positive(),
      perPersonPerDay: z.number().int().positive(),
      maxAgeHours: z.number().positive(),
    }),
    sharesWhatExpertInstancesLearn: z.literal(true).optional(),
    employees: z.literal(true).optional(),
    employeeBuilder: z.literal(true).optional(),
  })
  .superRefine((message, context) => checkEachKeyOnce("experts", message.experts, context));

/**
 * The expert record `expertRecordId` at `revision`, with its definition (protocol 0.17.0): in answer
 * to `expert-record-wanted`, and sent unasked when the revision changes to every linked runner whose
 * `expert-instance-states` has that record at `grounding` or `proof`, `ready`, or failed for a reason
 * other than `clone` or `key-used-here`; a runner still cloning asks once it has the project.
 * `owner` is the expert's owner, and `yours` marks it as this runner's person's own.
 */
export const ExpertRecordMessageSchema = z.object({
  type: z.literal("expert-record"),
  v: Version,
  expertRecordId: ExpertRecordIdSchema,
  revision: Revision,
  owner: Account,
  yours: z.literal(true).optional(),
  definition: ExpertDefinitionSchema,
});

const expertDefinitionResult = { type: z.literal("expert-definition-result"), v: Version, key: ExpertNameSchema };
const expertDefinitionRefused = { ...expertDefinitionResult, outcome: z.literal("refused") };

/**
 * The answer to `expert-definition` for the expert `key` (protocol 0.17.0): `published`, as the record
 * `expertRecordId` at `revision` (a definition unchanged keeps its revision); or `refused`, for its
 * `reason`: `edited-elsewhere`, the record changed since the revision `basedOn` named, so the runner
 * writes the record's `definition`, at `revision`, into the expert file; `key-taken`, another
 * person's expert has the key; `not-owner`, the record `basedOn` named is now another person's, its
 * owner changed; `project-not-in-an-office`, no office on this server holds its project; `deleted`,
 * the record `basedOn` named was deleted on the floor; `runs-elsewhere` (isoplan-app#341), for an
 * employee's definition only: the employee runs on another computer of its owner's, `machineName`,
 * the one it was first published from, so this one neither publishes nor runs it.
 */
export const ExpertDefinitionResultMessageSchema = z.discriminatedUnion("outcome", [
  z.object({ ...expertDefinitionResult, outcome: z.literal("published"), expertRecordId: ExpertRecordIdSchema, revision: Revision }),
  z.discriminatedUnion("reason", [
    z.object({ ...expertDefinitionRefused, reason: z.literal("edited-elsewhere"), expertRecordId: ExpertRecordIdSchema, revision: Revision, definition: ExpertDefinitionSchema }),
    z.object({ ...expertDefinitionRefused, reason: z.enum(["key-taken", "not-owner", "project-not-in-an-office", "deleted"]) }),
    z.object({ ...expertDefinitionRefused, reason: z.literal("runs-elsewhere"), machineName: z.string().min(1) }),
  ]),
]);

/**
 * The expert record `expertRecordId` of the expert `key` was deleted on the floor, by `by` (protocol
 * 0.17.0): sent to every linked runner then, and to each runner that links within the 30 days after.
 * A runner acts on it only where its files are tied to that record, never another record of the key.
 */
export const ExpertDeletedMessageSchema = z.object({
  type: z.literal("expert-deleted"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  by: Account,
});

/**
 * Set up this computer's instance of the expert `key` from the record `expertRecordId` (protocol
 * 0.17.0): its person's one click on the floor, or Try again after a failure (`again`, which grounds
 * it again now). Sent to that person's own runner on the computer they chose; `by` is the account
 * that runner said hello as, which the runner checks is its own, starting nothing otherwise. Nothing
 * is queued: the server refuses at once when that runner isn't linked. How the set-up goes, the
 * runner says in `expert-instance-states`. To a runner that runs employees (isoplan-app#341) it may
 * name an employee's key and record, with `again`: its owner's Try again after a failed grounding,
 * sent to the runner of the computer the employee runs on, which grounds it again now. No expert on
 * a computer shares a key with one of its employees, so that runner sends the key to its employee.
 */
export const SetUpExpertInstanceMessageSchema = z.object({
  type: z.literal("set-up-expert-instance"),
  v: Version,
  request: RequestId,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  by: Account,
  again: z.literal(true).optional(),
});

/**
 * The offer to set up the expert `key` on this computer, from the record `expertRecordId`, ended
 * (protocol 0.17.0): `dismissed` on the floor; `expired`; `set-up`, an instance of it is listed; or
 * `gone`, the record was deleted or its project left every office. Sent to that person's runner on
 * that computer when it ends, and on each link for every offer of that computer that ended in the 30
 * days after it was offered.
 */
export const ExpertSetUpOfferEndedMessageSchema = z.object({
  type: z.literal("expert-set-up-offer-ended"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  why: z.enum(["dismissed", "expired", "set-up", "gone"]),
});

/**
 * This runner's person's questions to experts on their other computers (protocol 0.17.0), from the
 * records those computers' runners sent (`expert-question`): `open`, how many are open per expert,
 * and `askedAtInTheLastDay`, when each of the last day's was asked. The runner adds its own and
 * checks the directory's `asking` caps against the total. Sent after the directory on each link, and
 * whenever those records change.
 */
export const ExpertQuestionsAskedOnYourOtherComputersMessageSchema = z.object({
  type: z.literal("expert-questions-asked-on-your-other-computers"),
  v: Version,
  open: z.array(z.object({ key: ExpertNameSchema, count: z.number().int().positive() })).max(MAX_EXPERT_RECORDS),
  askedAtInTheLastDay: z.array(z.iso.datetime({ offset: true })).max(MAX_EXPERT_QUESTION_TIMES_IN_THE_LAST_DAY),
});

const expertInstanceLearnedReceived = {
  type: z.literal("expert-instance-learned-received"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  id: WhatWasLearnedIdSchema,
};

/**
 * The answer to `expert-instance-learned`, by its `id` (protocol 0.18.0): `kept`, at `arrivalNumber`
 * in the record; `removed`, it was kept and removed on the card since; or `refused`, for its `reason`
 * (`not-an-instance-here`: the runner sends it again after its next listing, and on its timer). A
 * repeat of the same id gets the same answer. Only `kept` carries an arrival number.
 */
export const ExpertInstanceLearnedReceivedMessageSchema = z.discriminatedUnion("outcome", [
  z.object({ ...expertInstanceLearnedReceived, outcome: z.literal("kept"), arrivalNumber: ArrivalNumber }),
  z.object({ ...expertInstanceLearnedReceived, outcome: z.literal("removed"), arrivalNumber: NoArrivalNumber }),
  z.object({ ...expertInstanceLearnedReceived, outcome: z.literal("refused"), reason: WhatWasLearnedRefusal, arrivalNumber: NoArrivalNumber }),
]);

/**
 * Entries of the record `expertRecordId` after `afterArrivalNumber`, in arrival order (protocol
 * 0.18.0): in answer to `expert-learned-wanted-after`, in as many messages as it takes, each at most
 * MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE entries, each continuing from the one before, `more` on
 * all but the last; then pushed on that connection as entries arrive, each continuing from the last
 * sent. `chain` is the chain at its last entry, or at `afterArrivalNumber` when it carries none.
 * `lastArrivalNumber` is the server's last for the record, at or above every entry's. `startedAgain`,
 * on the first message of an answer only, which then starts from 0: the number asked after is beyond
 * the server's last, or the chain asked with isn't the server's at that number (a restored server).
 */
export const ExpertLearnedSinceMessageSchema = z
  .object({
    type: z.literal("expert-learned-since"),
    v: Version,
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    afterArrivalNumber: ArrivalNumberOrNone,
    entries: z.array(WhatWasLearnedEntrySchema).max(MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE),
    chain: ArrivalChain,
    lastArrivalNumber: ArrivalNumberOrNone,
    startedAgain: z.literal(true).optional(),
    more: z.literal(true).optional(),
  })
  .superRefine((message, context) => {
    let before = message.afterArrivalNumber;
    message.entries.forEach((entry, i) => {
      if (entry.arrivalNumber <= before) context.addIssue({ code: "custom", path: ["entries", i, "arrivalNumber"], message: `above ${before}: each entry's arrival number is above the one before it, the first above afterArrivalNumber` });
      if (entry.arrivalNumber > message.lastArrivalNumber) context.addIssue({ code: "custom", path: ["entries", i, "arrivalNumber"], message: `at most lastArrivalNumber, ${message.lastArrivalNumber}` });
      before = Math.max(before, entry.arrivalNumber);
    });
    if (message.startedAgain && message.afterArrivalNumber !== 0) context.addIssue({ code: "custom", path: ["startedAgain"], message: "only on an answer from 0: afterArrivalNumber 0" });
  });

/**
 * The answer to an `expert-learned-wanted-after` the server can't take (protocol 0.18.0), so the
 * runner is never left waiting: `record-gone`, and the runner deletes what it has of that record;
 * `not-an-instance-here`, and it asks again after its next listing, and on its timer.
 */
export const ExpertLearnedWantedAfterRefusedMessageSchema = z.object({
  type: z.literal("expert-learned-wanted-after-refused"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  reason: WhatWasLearnedRefusal,
});

/**
 * How a `task-start` went (isoplan-app#253): `started`, the session its attempt runs in, a driven
 * session of the lead's own Isoplan app; or `waiting`, as the lead has `running` sessions running
 * already, its person's `cap`: the start goes once one of them settles.
 */
export const TaskStartSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("started"), session: DrivenSessionId }),
  z.object({ state: z.literal("waiting"), running: z.number().int().nonnegative(), cap: z.number().int().positive().max(MAX_LEAD_CAP) }),
]);

/**
 * How a `message-session` went (isoplan-app#362): the message `id`, for `session`, on `attempt`.
 * `turn-end`: the attempt is working, so the session is given the message once its turn ends.
 * `follow-up`: the attempt had ended, so `attempt` is a new one at the task, in the same session,
 * which it reports once; the session is woken with the message.
 */
export const SessionMessageSentSchema = z.object({
  id: RequestId,
  delivery: z.enum(["turn-end", "follow-up"]),
  attempt: TaskIdSchema,
  session: z.string().min(1),
});

/**
 * The answer to a `task-create`, `attempt-start`, `task-message`, `task-cancel`, `task-start` or `message-session` under `key` (protocol 0.19.0):
 * the task as it stands now, with its attempts, oldest first; for a task-start, how it went (`start`); for a message-session, how it went (`message`).
 * `steered` (isoplan-app#364): sent on the lead's own link, under a key of the server's, when the lead's person took a step on its
 * task from the floor, so the lead is woken with it: `stopped` the attempt that owned it and its session, leaving it ready;
 * `cancelled` it, stopping the session of its open attempt; or `retried` it, with `start` saying the new session started.
 */
export const TaskAnswerMessageSchema = z.object({
  type: z.literal("task"),
  v: Version,
  key: TaskKey,
  task: TaskFactSchema,
  attempts: z.array(AttemptFactSchema),
  start: TaskStartSchema.optional(),
  message: SessionMessageSentSchema.optional(),
  steered: z.enum(["stopped", "cancelled", "retried"]).optional(),
});

/**
 * Why a task message was refused (protocol 0.19.0), by a stable code. unknown-session: the server
 * doesn't hold the sending session for its person yet. unknown-task: no task of this
 * session's has that id (or a dep's). not-lead: only the task's lead starts its attempts. settled: the
 * task is done, failed or cancelled. attempt-open: another attempt owns the task and hasn't ended.
 * deps-not-done: a task it depends on isn't done yet. dep-ended: a task it depends on, or would,
 * failed or was cancelled, so it can never be done. not-owner: the attempt isn't the one that owns
 * the task, or isn't the sending session's. attempt-ended: the attempt already reported or was cancelled.
 * For a task-start (isoplan-app#253): not-allowed: the session's person hasn't allowed it to start
 * sessions; no-machine: the lead's Isoplan app isn't connected, or can't start a session for a task;
 * start-failed: it couldn't start one, and the attempt was cancelled.
 * For a lead-reply (isoplan-app#361): unknown-question: no question of that id was asked of the sending session.
 * For a message-session (isoplan-app#362): session-gone: the office no longer holds the session, so it can't take a follow-up;
 * at-cap: a follow-up would take the lead past the sessions its person lets it have running at once. Its attempt-open also
 * means a session waits to start for the task, and its settled a done task that a task started since depends on.
 * For a task-gate (isoplan-app#363): gate-open: a gate of the same attempt, or the lead's for sessions, is open;
 * within-cap: the lead's cap allows that many sessions already.
 */
export const TaskRefusalSchema = z.enum(["unknown-session", "unknown-task", "not-lead", "settled", "attempt-open", "deps-not-done", "dep-ended", "not-owner", "attempt-ended", "not-allowed", "no-machine", "start-failed", "unknown-question", "session-gone", "at-cap", "gate-open", "within-cap"]);

/** A `task-create`, `attempt-start`, `task-message`, `task-cancel` or `task-start` under `key` was refused: `instead` says, in one sentence, what to do instead. */
export const TaskRefusedMessageSchema = z.object({
  type: z.literal("task-refused"),
  v: Version,
  key: TaskKey,
  code: TaskRefusalSchema,
  instead: Detail,
});

/**
 * Whether a session may start sessions for its tasks (isoplan-app#253, ADR 0013, ADR 0014), sent on
 * its own link whenever that changes, to a session that was offered it or may: `allowed`, its person
 * allowed it, or always allows their leads; `offer`, while it isn't allowed, that Isoplan offers it
 * on the floor, as the lead's todo list has `open` items not done, until its person allows or
 * dismisses it; `cap`, how many sessions it may have running at once. A session from before reads
 * no such message and drops it.
 */
export const LeadRightsMessageSchema = z.object({
  type: z.literal("lead-rights"),
  v: Version,
  allowed: z.boolean(),
  offer: z.object({ open: z.number().int().positive() }).nullable(),
  cap: z.number().int().positive().max(MAX_LEAD_CAP),
});

/**
 * The session works on `attempt` of `task`, for the lead session `lead` (isoplan-app#360), sent on
 * its own link once while that attempt owns the task and hasn't ended: it may report, once.
 */
export const AttemptRightsMessageSchema = z.object({
  type: z.literal("attempt-rights"),
  v: Version,
  task: TaskIdSchema,
  attempt: TaskIdSchema,
  lead: z.string().min(1),
});

/**
 * A report from the session of one of the lead's attempts (isoplan-app#360), sent on the lead's own
 * link once the server took it, so a lead that has ended its turn is woken with it: the task as it
 * stands after it, the attempt that reported, and the report's `text`, `files` and `pr`. It is sent
 * again when the lead next links, and every few minutes, until the lead acks it (`task-report-ack`)
 * or its text is deleted, so the same report may come more than once.
 */
export const TaskReportMessageSchema = z.object({
  type: z.literal("task-report"),
  v: Version,
  task: TaskFactSchema,
  attempt: AttemptFactSchema.extend({ outcome: OutcomeSchema }),
  text: z.string().min(1).max(MAX_TASK_MESSAGE_LENGTH),
  files: z.array(z.string().min(1).max(MAX_REPORT_PATH_LENGTH)).max(MAX_REPORT_FILES).optional(),
  pr: z.url({ protocol: /^https?$/ }).max(MAX_REPORT_PATH_LENGTH).optional(),
});

/**
 * A question from `session`, which works on `attempt` of `task`, one of the lead's (isoplan-app#361),
 * sent on the lead's own link so a lead that has ended its turn is woken with it. The lead answers it
 * by its id with `lead-reply`. It is sent again every few minutes until the lead acks it
 * (`lead-question-ack`), and whenever the lead links again until it answers it, acked or not, so a
 * lead whose hooks module started again can still reply; the same question may come more than once.
 */
export const LeadQuestionMessageSchema = z.object({
  type: z.literal("lead-question"),
  v: Version,
  question: RequestId,
  task: TaskIdSchema,
  attempt: TaskIdSchema,
  session: z.string().min(1),
  text: z.string().min(1).max(MAX_QUESTION_LENGTH),
});

/**
 * A message to this session from its lead, or from the lead's person on the floor (`from`), on
 * `attempt` of `task` (isoplan-app#362), sent on the session's own link. With `followUp`, `attempt`
 * is a new attempt at the task, started by the message, which the session reports once; without, it
 * steers the attempt the session works on, and is given to its agent once its turn ends. It is sent
 * again when the session links, and every few minutes, until it acks it (`lead-message-ack`), so the
 * same message may come more than once.
 */
export const LeadMessageSchema = z.object({
  type: z.literal("lead-message"),
  v: Version,
  message: RequestId,
  task: TaskIdSchema,
  attempt: TaskIdSchema,
  lead: z.string().min(1),
  from: z.enum(["lead", "person"]),
  followUp: z.boolean(),
  text: z.string().min(1).max(MAX_LEAD_MESSAGE_LENGTH),
});

/**
 * Why a session started for a task stopped without reporting (isoplan-app#363): `exited`, its
 * Isoplan app said its process ended (it crashed, or was stopped or removed); `lost`, its Isoplan app
 * no longer lists it, so it can't be opened again. Silence alone is never taken for either.
 */
export const TaskStopSchema = z.enum(["exited", "lost"]);

/**
 * An escalation from the session of one of the lead's attempts (isoplan-app#363), sent on the lead's
 * own link so a lead that has ended its turn is woken with it: the task as it stands after it (it
 * waits), the attempt, and its `reason` and `details`. With `stop`, Isoplan raised it itself, as the
 * session stopped without reporting, which counts as a failed attempt; the lead may then start another
 * attempt at the task, which replaces this one, unless that made MAX_FAILED_ATTEMPTS, when the attempt
 * and the task come failed. It is sent again when the lead links, and every few minutes, until the lead
 * acks it (`task-escalation-ack`) or the attempt ends, as a failed one with `stop` doesn't, so the same
 * escalation may come more than once.
 */
export const TaskEscalationMessageSchema = z.object({
  type: z.literal("task-escalation"),
  v: Version,
  escalation: RequestId,
  task: TaskFactSchema,
  attempt: AttemptFactSchema,
  reason: z.string().min(1).max(MAX_TASK_MESSAGE_LENGTH),
  details: z.string().min(1).max(MAX_TASK_MESSAGE_LENGTH).optional(),
  stop: TaskStopSchema.optional(),
});

/**
 * A decision gate as it stands (isoplan-app#363): the answer to a `task-gate` under `key`, and, once
 * it ended, sent on the asking session's own link until it acks it (`gate-ack`). `open` while it
 * waits for a person; `opened` once `by`, the person, picked `choice`, one of its options' labels;
 * `dropped` when its words were deleted first, as `note` says. For a lead's gate for sessions, `sessions`
 * is how many it asked for, and `cap` its cap once the gate ended.
 */
export const GateMessageSchema = z.object({
  type: z.literal("gate"),
  v: Version,
  key: TaskKey,
  gate: RequestId,
  state: z.enum(["open", "opened", "dropped"]),
  task: TaskIdSchema.optional(),
  attempt: TaskIdSchema.optional(),
  sessions: z.number().int().min(2).max(MAX_LEAD_CAP).optional(),
  choice: z.string().min(1).max(MAX_GATE_LABEL_LENGTH).optional(),
  by: z.string().min(1).optional(),
  cap: z.number().int().positive().max(MAX_LEAD_CAP).optional(),
  note: Detail.optional(),
});

/**
 * The answer to `employee-drafts` (isoplan-app#341): `kept`, the drafts of the run `run` the server
 * keeps for their owner; `refused`, each other one and why: `record-gone`, the office holds no
 * record of that id under the key; `not-this-computer`, the employee isn't its owner's on the
 * computer it runs on. Each draft once. A repeat gets the same answer.
 */
export const EmployeeDraftsReceivedMessageSchema = z
  .object({
    type: z.literal("employee-drafts-received"),
    v: Version,
    key: ExpertNameSchema,
    expertRecordId: ExpertRecordIdSchema,
    run: RunId,
    kept: z.array(DraftId).max(MAX_DRAFTS_PER_RUN),
    refused: z.array(z.object({ id: DraftId, reason: z.enum(["record-gone", "not-this-computer"]) })).max(MAX_DRAFTS_PER_RUN),
  })
  .superRefine((message, context) => {
    const kept = message.kept.length;
    checkEachOnce((i) => (i < kept ? ["kept", i] : ["refused", i - kept, "id"]), [...message.kept, ...message.refused.map((refused) => refused.id)], context);
  });

const employeeDraftDecided = {
  type: z.literal("employee-draft-decided"),
  v: Version,
  key: ExpertNameSchema,
  expertRecordId: ExpertRecordIdSchema,
  draft: DraftId,
  by: Account,
  at: Time,
};

/**
 * The owner of the employee `key` decided its draft `draft` on the floor, at `at` (isoplan-app#341):
 * `approved`, as the run left it or, with `edited`, as its owner changed it on the floor first (its
 * text, and its subject where it has one, as they then stood): approved after an edit, whose change
 * becomes what the employee learned, as a correction does, and which is the draft that what happens
 * after approval is given; `rejected`, with the `correction` they typed, `repeat` when they marked
 * it as a mistake made before, and `teach`, the draft's `askedExperts` they chose to teach as well
 * (each once); or `skipped`. `by` is the account that runner said hello as, which the runner checks
 * is its own person, refusing `not-yours` otherwise. Sent at once to every linked runner of the
 * computer the employee runs on, and again after each new connection's first directory until
 * `employee-draft-decision-applied` came.
 */
export const EmployeeDraftDecidedMessageSchema = z.discriminatedUnion("decision", [
  z.object({ ...employeeDraftDecided, decision: z.literal("approved"), edited: z.object({ text: DraftText, subject: DraftSubject.optional() }).optional() }),
  z
    .object({
      ...employeeDraftDecided,
      decision: z.literal("rejected"),
      correction: z.string().trim().min(1).max(MAX_CORRECTION_LENGTH),
      repeat: z.literal(true).optional(),
      teach: z.array(ExpertNameSchema).max(MAX_EXPERTS),
    })
    .superRefine((message, context) => checkEachOnce((i) => ["teach", i], message.teach, context)),
  z.object({ ...employeeDraftDecided, decision: z.literal("skipped") }),
]);

const employeeCreationSuggestionEnded = { type: z.literal("employee-creation-suggestion-ended"), v: Version, id: EmployeeCreationSuggestionId };

/**
 * How the employee creation suggestion `id` ended (isoplan-app#341): `made`, an employee was made
 * from it; `dismissed` by its person on the floor, `until` a time, after which the same job may be
 * suggested again, or `forever` ("Don't suggest this again"), exactly one of the two; `expired`; or
 * `refused`, the server keeps no record of it from this runner. Sent to the runner that sent it when
 * it ends, and on each link for every suggestion of that computer that ended in the last 30 days.
 */
export const EmployeeCreationSuggestionEndedMessageSchema = z.discriminatedUnion("why", [
  z
    .object({ ...employeeCreationSuggestionEnded, why: z.literal("dismissed"), until: Time.optional(), forever: z.literal(true).optional() })
    .superRefine((message, context) => {
      if ((message.until === undefined) === (message.forever === undefined)) context.addIssue({ code: "custom", path: ["until"], message: "a dismissal lasts until a time, or forever: one of the two" });
    }),
  z.object({ ...employeeCreationSuggestionEnded, why: z.enum(["made", "expired", "refused"]) }),
]);

/**
 * The person `by` opened the employee creation suggestion `id` on the floor (isoplan-app#341): send
 * the job written from their sessions, `employee-creation-suggestion-job` under `request`. `by` is
 * the account that runner said hello as, which it checks is its own person, sending nothing
 * otherwise. Nothing is queued: the server refuses the browser at once when that runner isn't linked.
 */
export const EmployeeCreationSuggestionJobWantedMessageSchema = z.object({
  type: z.literal("employee-creation-suggestion-job-wanted"),
  v: Version,
  request: RequestId,
  id: EmployeeCreationSuggestionId,
  by: Account,
});

/**
 * The person `by` pressed Make employee on the floor, choosing this computer (isoplan-app#341): make
 * the employee `definition` says, which has a `job`, from the employee creation suggestion
 * `employeeCreationSuggestionId` when it came from one. `by` is the account that runner said hello
 * as, which it checks is its own person, making nothing otherwise. The runner writes the job file,
 * publishes it, grounds it and starts its first run, answering `making-an-employee` under `request`
 * at each state. Nothing is queued: the server refuses at once when that runner isn't linked.
 */
export const MakeAnEmployeeMessageSchema = z
  .object({
    type: z.literal("make-an-employee"),
    v: Version,
    request: RequestId,
    by: Account,
    employeeCreationSuggestionId: EmployeeCreationSuggestionId.optional(),
    definition: ExpertDefinitionSchema,
  })
  .superRefine((message, context) => {
    if (message.definition.job === undefined) context.addIssue({ code: "custom", path: ["definition", "job"], message: "the employee's job" });
  });

// Employee builder: office server to runner (the family's rules are with its runner's messages).

/**
 * Every builder-made employee of this server that runs on this computer, saved or not (see "Employee
 * builder"), each once: on each link and on each change. The runner removes the job file and the
 * folder of every builder-made employee of this server that isn't listed, a never-saved one's trial
 * run state included, so a computer that was offline at a removal heals itself.
 */
export const EmployeesOnThisComputerMessageSchema = z
  .object({
    type: z.literal("employees-on-this-computer"),
    v: Version,
    employees: z.array(EmployeeIdSchema).max(MAX_EMPLOYEES),
  })
  .superRefine((message, context) => checkEachOnce((i) => ["employees", i], message.employees, context));

/**
 * The saved job of the builder-made employee `employee` (see "Employee builder"), for the computer it
 * runs on to write as its job file: the save `save`, whether it is `on`, and the `job`. On each save,
 * each change of on or off, and each link; the same save and `on` again is the same message. `key`
 * is the same on every one for an employee: the office works it out once from the name the employee
 * was made with, and a save that renames the job keeps it. A runner refuses one whose key differs
 * from the one it holds for that employee. Answered `employee-job-applied`.
 */
export const EmployeeJobMessageSchema = z
  .object({
    type: z.literal("employee-job"),
    v: Version,
    employee: EmployeeIdSchema,
    key: ExpertNameSchema,
    save: EmployeeSaveIdSchema,
    on: z.boolean(),
    job: FlowchartJobSchema,
  })
  .superRefine(fitsInOneMessage);

/**
 * Asks the computer of builder-made employee `employee` to run its saved job now, for its owner
 * `by` (see "Employee builder"), by the office's `id` for the ask. Answered `employee-run-started`.
 */
export const EmployeeRunNowMessageSchema = z.object({
  type: z.literal("employee-run-now"),
  v: Version,
  id: z.uuid(),
  employee: EmployeeIdSchema,
  by: Account,
});

/**
 * Asks the computer of builder-made employee `employee` for a trial run of `job`, the unsaved changes
 * of `by` (see "Employee builder"; CONTEXT.md: Trial run). `id` is the trial run's own id, made by
 * the office, and its record's `run`. It needs no job file: it runs in the employee's folder by
 * `key`, which the runner makes if need be, and keeps there what its set and remove steps would have
 * stored and what waits at its review steps. `stepsInTrialRun` says what each AI and tool step of
 * `job` does, and names those steps and no other, so none is left to a default on the computer.
 * Each list's first `firstOfEachList` items are gone through. Answered `employee-run-started`.
 */
export const EmployeeTrialRunMessageSchema = z
  .object({
    type: z.literal("employee-trial-run"),
    v: Version,
    id: RunId,
    employee: EmployeeIdSchema,
    key: ExpertNameSchema,
    by: Account,
    job: FlowchartJobSchema,
    stepsInTrialRun: z.record(FlowchartIdSchema, z.enum(IN_A_TRIAL_RUN)),
    firstOfEachList: z.number().int().min(1).max(MAX_TRIAL_RUN_FIRST_OF_EACH_LIST),
  })
  .superRefine((message, context) => {
    const aiAndToolSteps = message.job.steps.filter((step) => step.kind === "ai" || step.kind === "tool").map((step) => step.id);
    for (const step of aiAndToolSteps) {
      if (!(step in message.stepsInTrialRun)) context.addIssue({ code: "custom", path: ["stepsInTrialRun", step], message: "what this AI or tool step does in the trial run" });
    }
    for (const step of Object.keys(message.stepsInTrialRun)) {
      if (!aiAndToolSteps.includes(step)) context.addIssue({ code: "custom", path: ["stepsInTrialRun", step], message: "only the job's AI and tool steps" });
    }
    fitsInOneMessage(message, context);
  });

/** Tells the runner the office has piece `n` of run `run`'s record, so it stops keeping it (see `employee-run-record`). */
export const EmployeeRunRecordReceivedMessageSchema = z.object({
  type: z.literal("employee-run-record-received"),
  v: Version,
  employee: EmployeeIdSchema,
  run: RunId,
  n: z.number().int().nonnegative(),
});

/**
 * The answer to `employee-review-waiting`, by its `id` (see "Employee builder"): received, or
 * `refused`: `employee-gone`, the office no longer has the employee; or `not-this-computer`, it runs
 * on another computer.
 */
export const EmployeeReviewWaitingReceivedMessageSchema = z.object({
  type: z.literal("employee-review-waiting-received"),
  v: Version,
  id: z.uuid(),
  refused: z.enum(["employee-gone", "not-this-computer"]).optional(),
});

/**
 * An owner's answer to what waits at a review step, by its `id` (see "Employee builder"): the way out
 * `by` picked (one of the step's own answers, never `no-answer`), what they `changed`, only among its
 * `canChange` variables and each checked by the office first with whyAValueDoesNotFit, and their
 * `correction` where the answer asks for one. At most MAX_RUN_MESSAGE_LENGTH: the floor refuses a
 * change that would pass it, in words. Sent at once, and again after each connection's first
 * directory, until `employee-review-answer-applied` names it.
 */
export const EmployeeReviewAnsweredMessageSchema = z
  .object({
    type: z.literal("employee-review-answered"),
    v: Version,
    id: z.uuid(),
    employee: EmployeeIdSchema,
    wayOut: FlowchartIdSchema,
    changed: z.record(FlowchartIdSchema, FlowchartValueSchema).optional(),
    correction: z.string().trim().min(1).max(MAX_CORRECTION_LENGTH).optional(),
    by: Account,
    at: Time,
  })
  .superRefine((message, context) => {
    if (message.wayOut === WAY_OUT.noAnswer) context.addIssue({ code: "custom", path: ["wayOut"], message: "one of the step's own answers, never no-answer" });
    fitsInOneMessage(message, context);
  });

/**
 * The answer to `employee-storage-request`, by its `id` (see "Employee builder"): `found` and the
 * `value` kept under a key (an add's new number, found or not), or what a step learned (`learned`,
 * found or not) with its `revision` (0 when nothing is kept; every change bumps it, an edit on the
 * floor included); or `refused`: `full`, the employee's storage is full (a set or add); `not-a-number`,
 * an add found something else kept; `changed-meanwhile`, what the step learned has a revision other
 * than `ifRevision`, so the runner reads it again and works the correction in once more;
 * `employee-gone`; or `not-this-computer`. A refusal carries nothing else.
 */
export const EmployeeStorageAnswerMessageSchema = z
  .object({
    type: z.literal("employee-storage-answer"),
    v: Version,
    id: z.uuid(),
    found: z.literal(true).optional(),
    value: FlowchartValueSchema.optional(),
    learned: WhatAStepLearnedSchema.optional(),
    revision: z.number().int().nonnegative().optional(),
    refused: z.enum(["full", "not-a-number", "changed-meanwhile", "employee-gone", "not-this-computer"]).optional(),
  })
  .superRefine((answer, context) => {
    if (answer.refused !== undefined) {
      for (const field of ["found", "value", "learned", "revision"] as const) {
        if (answer[field] !== undefined) context.addIssue({ code: "custom", path: [field], message: "a refusal carries nothing else" });
      }
    }
    fitsInOneMessage(answer, context);
  });

/**
 * Starts an employee builder's session for `employee` on the computer of the person who asked, `by`
 * (see "Employee builder"), by the office's `id` for the start. It runs in a folder of Isoplan's own,
 * in no repo, and only `by` sees it. `instruction`: what they typed. `employeeCreationSuggestion`: the
 * employee creation suggestion whose click started it; how its work ends comes back once as
 * `employee-creation-suggestion-build-ended`. A job template's stages reach the agent through
 * `start-from-job-template`, so none rides here. Answered `employee-builder-session-started`.
 */
export const EmployeeBuilderSessionStartMessageSchema = z.object({
  type: z.literal("employee-builder-session-start"),
  v: Version,
  id: DriveId,
  employee: EmployeeIdSchema,
  by: Account,
  instruction: Instruction.optional(),
  employeeCreationSuggestion: EmployeeCreationSuggestionId.optional(),
});

/** An office, as the office server names it. */
const Office = z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(100) });
/** The latest save of a job: which, who saved it and when. */
const LatestSave = z.object({ save: EmployeeSaveIdSchema, by: Account, at: Time });
const Problems = z.array(FlowchartJobProblemSchema).max(MAX_FLOWCHART_JOB_PROBLEMS);

/**
 * What a tool of an employee builder's agent gives back (see `employee-builder-answer`), by `tool`,
 * one for each ask of EmployeeBuilderAskSchema. Everything is what the person who asked may see in the
 * builder.
 * - `list-employees`: those they may change, in every office of this server, and the offices they
 *   may make one in.
 * - `make-employee`: the new employee, its `key`, and `rev` of the person's unsaved changes. The
 *   office makes it off, with no save, owned by the person, on their computer, with
 *   newFlowchartJob(name) as their unsaved changes at `rev` 0.
 * - `list-job-templates`: each job template's id, name and what it does.
 * - `start-from-job-template`: `rev` of the person's unsaved changes, now the job template's
 *   flowchart with every field a stage `fills` cleared; its `stages`; and the check's `problems`,
 *   which name each cleared field until its stage settles it.
 * - `read-job`: `rev` and the `job` (the person's unsaved changes, else the latest save), whether it
 *   is `on`, `basedOn` (the save their unsaved changes started from), the `latest` save, the check's
 *   `problems`, and the `defaults` of the computer the employee runs on, when the office has them.
 * - `change-job`: the new `rev`, the steps it `changed`, and the check's `problems`.
 * - `check-job`: the check's `problems`, with the tools of the computer the employee runs on.
 * - `list-tools`: the tools connected on that computer.
 * - `save`: the new save.
 * - `set-on`: whether it is on now.
 * - `start-trial-run` and `run-now`: the run.
 * - `read-run-record`: `run`, what admins see (no `why`), and `ownerOnly`, only to its owner: the
 *   save it ran, `ended.why`, and piece `n`'s lines (`more`: later pieces exist).
 * - `say-stage`: nothing. The office keeps the latest list in memory while the session lasts, and
 *   shows it only to the person who started the session.
 */
export const EmployeeBuilderAnswerSchema = z.discriminatedUnion("tool", [
  z.object({
    tool: z.literal("list-employees"),
    employees: z
      .array(z.object({ employee: EmployeeIdSchema, key: ExpertNameSchema, name: FlowchartJobSettingsSchema.shape.name, office: Office, on: z.boolean() }))
      .max(MAX_EMPLOYEES),
    offices: z.array(Office).max(MAX_OFFICES),
  }),
  z.object({ tool: z.literal("make-employee"), employee: EmployeeIdSchema, key: ExpertNameSchema, rev: Rev }),
  z.object({
    tool: z.literal("list-job-templates"),
    templates: z
      .array(z.object({ template: FlowchartIdSchema, name: FlowchartJobSettingsSchema.shape.name, whatItDoes: FlowchartJobSettingsSchema.shape.whatItDoes }))
      .max(MAX_JOB_TEMPLATES),
  }),
  z.object({ tool: z.literal("start-from-job-template"), rev: Rev, stages: z.array(JobTemplateStageSchema).max(MAX_JOB_TEMPLATE_STAGES), problems: Problems }),
  z.object({
    tool: z.literal("read-job"),
    rev: Rev,
    job: FlowchartJobSchema,
    on: z.boolean(),
    basedOn: EmployeeSaveIdSchema.optional(),
    latest: LatestSave.optional(),
    problems: Problems,
    defaults: ComputerJobDefaultsSchema.optional(),
  }),
  z.object({ tool: z.literal("change-job"), rev: Rev, changed: z.array(FlowchartIdSchema).max(MAX_FLOWCHART_STEPS), problems: Problems }),
  z.object({ tool: z.literal("check-job"), problems: Problems }),
  z.object({ tool: z.literal("list-tools"), tools: z.array(ConnectedToolSchema).max(MAX_CONNECTED_TOOLS) }),
  z.object({ tool: z.literal("save"), save: EmployeeSaveIdSchema }),
  z.object({ tool: z.literal("set-on"), on: z.boolean() }),
  z.object({ tool: z.literal("start-trial-run"), run: RunId }),
  z.object({ tool: z.literal("run-now"), run: RunId }),
  z.object({
    tool: z.literal("read-run-record"),
    run: z.object({
      run: RunId,
      trial: z.literal(true).optional(),
      scheduledFor: Time.optional(),
      started: z.object({ at: Time, by: z.enum(["schedule", "person"]) }).optional(),
      ended: z.object(runEndedAsAdminsSeeIt).superRefine(limitOnlyWhenStopped).optional(),
    }),
    ownerOnly: z
      .object({
        save: EmployeeSaveIdSchema.optional(),
        why: Detail.optional(),
        n: z.number().int().nonnegative(),
        steps: z.array(RunRecordStepSchema).max(200),
        more: z.literal(true).optional(),
      })
      .optional(),
  }),
  z.object({ tool: z.literal("say-stage") }),
]);

/**
 * Why the office refused an employee builder's ask, in words (`says`):
 * - `not-yours`: the person may not do this, as an admin's agent may not start a trial run;
 * - `employee-gone`; `cannot`: in words, such as a key that is taken, a job template the office
 *   doesn't have, or the applier's refusal of an operation;
 * - `stale`, with the current `rev`: the ask's `rev` isn't the latest;
 * - `cannot-run`, with the check's `problems` where the office has them: the job can't run;
 * - `run-under-way`; `computer-not-linked`: the computer the employee runs on isn't linked;
 * - `saved-since`, with the `latest` save: the person's unsaved changes started from an older save
 *   and `over` doesn't name the latest, so nothing is overwritten unseen.
 */
export const EmployeeBuilderRefusalSchema = z
  .object({
    reason: z.enum(["not-yours", "employee-gone", "stale", "cannot", "cannot-run", "run-under-way", "computer-not-linked", "saved-since"]),
    says: Detail,
    rev: Rev.optional(),
    problems: Problems.optional(),
    latest: LatestSave.optional(),
  })
  .superRefine((refused, context) => {
    if ((refused.reason === "stale") !== (refused.rev !== undefined)) context.addIssue({ code: "custom", path: ["rev"], message: "the current rev, with stale and only then" });
    if ((refused.reason === "saved-since") !== (refused.latest !== undefined)) context.addIssue({ code: "custom", path: ["latest"], message: "the latest save, with saved-since and only then" });
    if (refused.problems !== undefined && refused.reason !== "cannot-run") context.addIssue({ code: "custom", path: ["problems"], message: "only with cannot-run" });
  });

/**
 * The answer to `employee-builder-request`, by its `id` (see "Employee builder"): the tool's
 * `answer` (EmployeeBuilderAnswerSchema) or `refused` (EmployeeBuilderRefusalSchema). Exactly one of
 * the two, and at most MAX_RUN_MESSAGE_LENGTH characters of JSON.
 */
export const EmployeeBuilderAnswerMessageSchema = z
  .object({
    type: z.literal("employee-builder-answer"),
    v: Version,
    id: z.uuid(),
    answer: EmployeeBuilderAnswerSchema.optional(),
    refused: EmployeeBuilderRefusalSchema.optional(),
  })
  .superRefine((message, context) => {
    if ((message.answer === undefined) === (message.refused === undefined)) context.addIssue({ code: "custom", path: ["answer"], message: "answer or refused: one of the two" });
    fitsInOneMessage(message, context);
  });

/**
 * The person answered the profile's offer on their floor (isoplan-app#531), with either choice, so
 * it ends on this computer too. Sent to each of their runners that sent `profile-offered` on its
 * link; the runner answers `profile-offer-ended`.
 */
export const EndProfileOfferMessageSchema = z.object({
  type: z.literal("end-profile-offer"),
  v: Version,
});

export const OfficeServerMessageSchema = z.discriminatedUnion("type", [
  RepairMessageSchema,
  WelcomeMessageSchema,
  ConflictMessageSchema,
  ErrorMessageSchema,
  RequestMessageSchema,
  ReleaseMessageSchema,
  HandoffMessageSchema,
  HandedOverMessageSchema,
  HandOverReadyMessageSchema,
  DropMessageSchema,
  AskedMessageSchema,
  AskRightsMessageSchema,
  HandoversMessageSchema,
  SessionSharingMessageSchema,
  DriveMessageSchema,
  DrivePolicyMessageSchema,
  ExpertRightsMessageSchema,
  CreateExpertFromSuggestionMessageSchema,
  DraftOfficeWideExpertCreationSuggestionMessageSchema,
  ExpertCreationSuggestionDismissalsMessageSchema,
  ServerExpertCreationSuggestionEndedMessageSchema,
  ExpertDirectoryMessageSchema,
  ExpertRecordMessageSchema,
  ExpertDefinitionResultMessageSchema,
  ExpertDeletedMessageSchema,
  SetUpExpertInstanceMessageSchema,
  ExpertSetUpOfferEndedMessageSchema,
  ExpertQuestionsAskedOnYourOtherComputersMessageSchema,
  ExpertInstanceLearnedReceivedMessageSchema,
  ExpertLearnedSinceMessageSchema,
  ExpertLearnedWantedAfterRefusedMessageSchema,
  TaskAnswerMessageSchema,
  TaskRefusedMessageSchema,
  LeadRightsMessageSchema,
  AttemptRightsMessageSchema,
  TaskReportMessageSchema,
  LeadQuestionMessageSchema,
  LeadMessageSchema,
  TaskEscalationMessageSchema,
  GateMessageSchema,
  EmployeeDraftsReceivedMessageSchema,
  EmployeeDraftDecidedMessageSchema,
  EmployeeCreationSuggestionEndedMessageSchema,
  EmployeeCreationSuggestionJobWantedMessageSchema,
  MakeAnEmployeeMessageSchema,
  EmployeesOnThisComputerMessageSchema,
  EmployeeJobMessageSchema,
  EmployeeRunNowMessageSchema,
  EmployeeTrialRunMessageSchema,
  EmployeeRunRecordReceivedMessageSchema,
  EmployeeReviewWaitingReceivedMessageSchema,
  EmployeeReviewAnsweredMessageSchema,
  EmployeeStorageAnswerMessageSchema,
  EmployeeBuilderSessionStartMessageSchema,
  EmployeeBuilderAnswerMessageSchema,
  MultiplayerStateMessageSchema,
  MultiplayerPointMessageSchema,
  MultiplayerHeardMessageSchema,
  MultiplayerAnswerMessageSchema,
  MultiplayerInvitationsMessageSchema,
  MultiplayerJoinedMessageSchema,
  EndProfileOfferMessageSchema,
  ConflictCheckPassedOnMessageSchema,
  ConflictCheckedMessageSchema,
  ConflictCompareMessageSchema,
  ConflictOutcomeAnswerMessageSchema,
  ConflictToldMessageSchema,
]);

export type AskLeadMessage = z.infer<typeof AskLeadMessageSchema>;
export type LeadQuestionAckMessage = z.infer<typeof LeadQuestionAckMessageSchema>;
export type LeadReplyMessage = z.infer<typeof LeadReplyMessageSchema>;
export type LeadQuestionMessage = z.infer<typeof LeadQuestionMessageSchema>;
export type MessageSessionMessage = z.infer<typeof MessageSessionMessageSchema>;
export type LeadMessageAckMessage = z.infer<typeof LeadMessageAckMessageSchema>;
export type LeadMessage = z.infer<typeof LeadMessageSchema>;
export type SessionMessageSent = z.infer<typeof SessionMessageSentSchema>;
export type TaskEscalationAckMessage = z.infer<typeof TaskEscalationAckMessageSchema>;
export type TaskGateMessage = z.infer<typeof TaskGateMessageSchema>;
export type GateAckMessage = z.infer<typeof GateAckMessageSchema>;
export type TaskStop = z.infer<typeof TaskStopSchema>;
export type TaskEscalationMessage = z.infer<typeof TaskEscalationMessageSchema>;
export type GateMessage = z.infer<typeof GateMessageSchema>;
export type TaskCreateMessage = z.infer<typeof TaskCreateMessageSchema>;
export type AttemptStartMessage = z.infer<typeof AttemptStartMessageSchema>;
export type TaskMessage = z.infer<typeof TaskMessageSchema>;
export type TaskCancelMessage = z.infer<typeof TaskCancelMessageSchema>;
export type TaskReportAckMessage = z.infer<typeof TaskReportAckMessageSchema>;
export type TaskStartMessage = z.infer<typeof TaskStartMessageSchema>;
export type TaskStart = z.infer<typeof TaskStartSchema>;
export type LeadRightsMessage = z.infer<typeof LeadRightsMessageSchema>;
export type AttemptRightsMessage = z.infer<typeof AttemptRightsMessageSchema>;
export type TaskReportMessage = z.infer<typeof TaskReportMessageSchema>;
export type TaskAnswerMessage = z.infer<typeof TaskAnswerMessageSchema>;
export type TaskRefusal = z.infer<typeof TaskRefusalSchema>;
export type TaskRefusedMessage = z.infer<typeof TaskRefusedMessageSchema>;
export type HandoffRepo = z.infer<typeof HandoffRepoSchema>;
export type Handoff = z.infer<typeof HandoffSchema>;
export type HelloMessage = z.infer<typeof HelloMessageSchema>;
export type RunnerHelloMessage = z.infer<typeof RunnerHelloMessageSchema>;
export type FullMessage = z.infer<typeof FullMessageSchema>;
export type ChangesMessage = z.infer<typeof ChangesMessageSchema>;
export type ReplyMessage = z.infer<typeof ReplyMessageSchema>;
export type RefusalMessage = z.infer<typeof RefusalMessageSchema>;
export type OwnerMessageRefusal = z.infer<typeof OwnerMessageRefusalSchema>;
export type HandOverMessage = z.infer<typeof HandOverMessageSchema>;
export type TakeMessage = z.infer<typeof TakeMessageSchema>;
export type TakenMessage = z.infer<typeof TakenMessageSchema>;
export type DataLayerMessage = z.infer<typeof DataLayerMessageSchema>;
export type RepairMessage = z.infer<typeof RepairMessageSchema>;
export type ConflictMessage = z.infer<typeof ConflictMessageSchema>;
export type ErrorMessage = z.infer<typeof ErrorMessageSchema>;
export type RequestMessage = z.infer<typeof RequestMessageSchema>;
export type RequestKind = RequestMessage["kind"];
export type ReleaseMessage = z.infer<typeof ReleaseMessageSchema>;
export type HandoffMessage = z.infer<typeof HandoffMessageSchema>;
export type HandedOverMessage = z.infer<typeof HandedOverMessageSchema>;
export type HandOverCheckMessage = z.infer<typeof HandOverCheckMessageSchema>;
export type HandOverReadyMessage = z.infer<typeof HandOverReadyMessageSchema>;
export type DropMessage = z.infer<typeof DropMessageSchema>;
export type AskRoomMessage = z.infer<typeof AskRoomMessageSchema>;
export type AskCheckMessage = z.infer<typeof AskCheckMessageSchema>;
export type AskedMessage = z.infer<typeof AskedMessageSchema>;
export type AskedAckMessage = z.infer<typeof AskedAckMessageSchema>;
export type AskRightsMessage = z.infer<typeof AskRightsMessageSchema>;
export type HandoversMessage = z.infer<typeof HandoversMessageSchema>;
export type SessionSharingMessage = z.infer<typeof SessionSharingMessageSchema>;
export type SessionSharingChoiceMessage = z.infer<typeof SessionSharingChoiceMessageSchema>;
export type HandoverRejectMessage = z.infer<typeof HandoverRejectMessageSchema>;
export type HandoverRejectionSeenMessage = z.infer<typeof HandoverRejectionSeenMessageSchema>;
export type OfficeServerMessage = z.infer<typeof OfficeServerMessageSchema>;
export type WelcomeMessage = z.infer<typeof WelcomeMessageSchema>;
export type DrivePermissions = z.infer<typeof DrivePermissionsSchema>;
export type StartMode = z.infer<typeof StartModeSchema>;
export type DriveMessage = z.infer<typeof DriveMessageSchema>;
export type DriveKind = DriveMessage["kind"];
export type DrivePolicyMessage = z.infer<typeof DrivePolicyMessageSchema>;
export type ClaudeCli = z.infer<typeof ClaudeCliSchema>;
export type DrivenMessage = z.infer<typeof DrivenMessageSchema>;
export type DrivenKind = DrivenMessage["kind"];
export type DriveRefusal = Extract<DrivenMessage, { kind: "refused" }>;
export type DriveRefusalReason = DriveRefusal["reason"];
export type ExpertRight = z.infer<typeof ExpertRightSchema>;
export type ExpertCode = z.infer<typeof ExpertCodeSchema>;
export type AskExpertMessage = z.infer<typeof AskExpertMessageSchema>;
export type ExpertRightsMessage = z.infer<typeof ExpertRightsMessageSchema>;
export type ExpertDefinition = z.infer<typeof ExpertDefinitionSchema>;
export type ExpertInstanceState = z.infer<typeof ExpertInstanceStateSchema>;
export type ExpertDirectoryEntry = z.infer<typeof ExpertDirectoryEntrySchema>;
export type ExpertDefinitionMessage = z.infer<typeof ExpertDefinitionMessageSchema>;
export type ExpertRecordWantedMessage = z.infer<typeof ExpertRecordWantedMessageSchema>;
export type ExpertInstanceStatesMessage = z.infer<typeof ExpertInstanceStatesMessageSchema>;
export type ExpertQuestionMessage = z.infer<typeof ExpertQuestionMessageSchema>;
export type ExpertSetUpOfferedMessage = z.infer<typeof ExpertSetUpOfferedMessageSchema>;
export type ExpertProofFailedMessage = z.infer<typeof ExpertProofFailedMessageSchema>;
export type ExpertDirectoryMessage = z.infer<typeof ExpertDirectoryMessageSchema>;
export type ExpertRecordMessage = z.infer<typeof ExpertRecordMessageSchema>;
export type ExpertDefinitionResultMessage = z.infer<typeof ExpertDefinitionResultMessageSchema>;
export type ExpertDeletedMessage = z.infer<typeof ExpertDeletedMessageSchema>;
export type SetUpExpertInstanceMessage = z.infer<typeof SetUpExpertInstanceMessageSchema>;
export type ProfileOfferedMessage = z.infer<typeof ProfileOfferedMessageSchema>;
export type ProfileOfferEndedMessage = z.infer<typeof ProfileOfferEndedMessageSchema>;
export type EndProfileOfferMessage = z.infer<typeof EndProfileOfferMessageSchema>;
export type ExpertSetUpOfferEndedMessage = z.infer<typeof ExpertSetUpOfferEndedMessageSchema>;
export type ExpertQuestionsAskedOnYourOtherComputersMessage = z.infer<typeof ExpertQuestionsAskedOnYourOtherComputersMessageSchema>;
export type FileWhatWasLearnedRestsOn = z.infer<typeof FileWhatWasLearnedRestsOnSchema>;
export type WhatWasLearnedEntry = z.infer<typeof WhatWasLearnedEntrySchema>;
export type ExpertInstanceLearnedMessage = z.infer<typeof ExpertInstanceLearnedMessageSchema>;
export type ExpertLearnedWantedAfterMessage = z.infer<typeof ExpertLearnedWantedAfterMessageSchema>;
export type ExpertInstanceLearnedReceivedMessage = z.infer<typeof ExpertInstanceLearnedReceivedMessageSchema>;
export type ExpertLearnedSinceMessage = z.infer<typeof ExpertLearnedSinceMessageSchema>;
export type ExpertLearnedWantedAfterRefusedMessage = z.infer<typeof ExpertLearnedWantedAfterRefusedMessageSchema>;
export type JobTool = z.infer<typeof JobToolSchema>;
export type JobSchedule = z.infer<typeof JobScheduleSchema>;
export type JobAfterApproval = z.infer<typeof JobAfterApprovalSchema>;
export type Job = z.infer<typeof JobSchema>;
export type JobLimit = z.infer<typeof JobLimitSchema>;
export type EmployeeDraft = z.infer<typeof EmployeeDraftSchema>;
export type EmployeeRunsMessage = z.infer<typeof EmployeeRunsMessageSchema>;
export type EmployeeDraftsMessage = z.infer<typeof EmployeeDraftsMessageSchema>;
export type EmployeeDraftDecisionAppliedMessage = z.infer<typeof EmployeeDraftDecisionAppliedMessageSchema>;
export type EmployeeDraftAfterApprovalMessage = z.infer<typeof EmployeeDraftAfterApprovalMessageSchema>;
export type EmployeeCreationSuggestionMessage = z.infer<typeof EmployeeCreationSuggestionMessageSchema>;
export type EmployeeCreationSuggestionJobMessage = z.infer<typeof EmployeeCreationSuggestionJobMessageSchema>;
export type MakingAnEmployeeState = z.infer<typeof MakingAnEmployeeStateSchema>;
export type MakingAnEmployeeMessage = z.infer<typeof MakingAnEmployeeMessageSchema>;
export type EmployeeDraftsReceivedMessage = z.infer<typeof EmployeeDraftsReceivedMessageSchema>;
export type EmployeeDraftDecidedMessage = z.infer<typeof EmployeeDraftDecidedMessageSchema>;
export type EmployeeCreationSuggestionEndedMessage = z.infer<typeof EmployeeCreationSuggestionEndedMessageSchema>;
export type EmployeeCreationSuggestionJobWantedMessage = z.infer<typeof EmployeeCreationSuggestionJobWantedMessageSchema>;
export type MakeAnEmployeeMessage = z.infer<typeof MakeAnEmployeeMessageSchema>;
export type ExpertCreationSuggestionMessage = z.infer<typeof ExpertCreationSuggestionMessageSchema>;
export type ExpertCreationSuggestionRepetition = z.infer<typeof ExpertCreationSuggestionRepetitionSchema>;
export type RunnerExpertCreationSuggestionEndedMessage = z.infer<typeof RunnerExpertCreationSuggestionEndedMessageSchema>;
export type ExpertCreationProgressState = z.infer<typeof ExpertCreationProgressStateSchema>;
export type ExpertCreationProgressMessage = z.infer<typeof ExpertCreationProgressMessageSchema>;
export type CreateExpertFromSuggestionMessage = z.infer<typeof CreateExpertFromSuggestionMessageSchema>;
export type DraftOfficeWideExpertCreationSuggestionMessage = z.infer<typeof DraftOfficeWideExpertCreationSuggestionMessageSchema>;
export type ExpertCreationSuggestionDismissalsMessage = z.infer<typeof ExpertCreationSuggestionDismissalsMessageSchema>;
export type ExpertCreationSuggestionDismissal = ExpertCreationSuggestionDismissalsMessage["dismissals"][number];
export type ServerExpertCreationSuggestionEndedMessage = z.infer<typeof ServerExpertCreationSuggestionEndedMessageSchema>;
export type EmployeeJobAppliedMessage = z.infer<typeof EmployeeJobAppliedMessageSchema>;
export type ConnectedToolsMessage = z.infer<typeof ConnectedToolsMessageSchema>;
export type ComputerJobDefaultsMessage = z.infer<typeof ComputerJobDefaultsMessageSchema>;
export type EmployeesOnThisComputerMessage = z.infer<typeof EmployeesOnThisComputerMessageSchema>;
export type EmployeeJobMessage = z.infer<typeof EmployeeJobMessageSchema>;
export type EmployeeRunRefusal = z.infer<typeof EmployeeRunRefusalSchema>;
export type RunRecordStep = z.infer<typeof RunRecordStepSchema>;
export type EmployeeRunNowMessage = z.infer<typeof EmployeeRunNowMessageSchema>;
export type EmployeeTrialRunMessage = z.infer<typeof EmployeeTrialRunMessageSchema>;
export type EmployeeRunStartedMessage = z.infer<typeof EmployeeRunStartedMessageSchema>;
export type EmployeeRunRecordMessage = z.infer<typeof EmployeeRunRecordMessageSchema>;
export type EmployeeRunRecordReceivedMessage = z.infer<typeof EmployeeRunRecordReceivedMessageSchema>;
export type EmployeeReviewWaitingMessage = z.infer<typeof EmployeeReviewWaitingMessageSchema>;
export type EmployeeReviewWaitingReceivedMessage = z.infer<typeof EmployeeReviewWaitingReceivedMessageSchema>;
export type EmployeeReviewsStillWaitingMessage = z.infer<typeof EmployeeReviewsStillWaitingMessageSchema>;
export type EmployeeReviewAnsweredMessage = z.infer<typeof EmployeeReviewAnsweredMessageSchema>;
export type EmployeeReviewAnswerAppliedMessage = z.infer<typeof EmployeeReviewAnswerAppliedMessageSchema>;
export type EmployeeStorageRequestMessage = z.infer<typeof EmployeeStorageRequestMessageSchema>;
export type EmployeeStorageAnswerMessage = z.infer<typeof EmployeeStorageAnswerMessageSchema>;
export type ComputerJobDefaults = z.infer<typeof ComputerJobDefaultsSchema>;
export type EmployeeBuilderSessionStartMessage = z.infer<typeof EmployeeBuilderSessionStartMessageSchema>;
export type EmployeeBuilderSessionStartedMessage = z.infer<typeof EmployeeBuilderSessionStartedMessageSchema>;
export type EmployeeCreationSuggestionBuildEndedMessage = z.infer<typeof EmployeeCreationSuggestionBuildEndedMessageSchema>;
export type EmployeeBuilderAsk = z.infer<typeof EmployeeBuilderAskSchema>;
export type EmployeeBuilderRequestMessage = z.infer<typeof EmployeeBuilderRequestMessageSchema>;
export type EmployeeBuilderAnswer = z.infer<typeof EmployeeBuilderAnswerSchema>;
export type EmployeeBuilderRefusal = z.infer<typeof EmployeeBuilderRefusalSchema>;
export type EmployeeBuilderAnswerMessage = z.infer<typeof EmployeeBuilderAnswerMessageSchema>;
/**
 * The reasons the floor shows for a refused drive request: a runner's, and `offline`, the server's
 * own, for a request it refused at once because the owner's runner isn't linked (nothing is queued).
 */
export type FloorDriveRefusalReason = DriveRefusalReason | "offline";

/**
 * A parsed message, or why it was refused: `unsupported-version` when it carries a protocol
 * version this side doesn't speak, `invalid` for anything else wrong with it.
 */
export type ParseResult<T> =
  | { ok: true; message: T }
  | { ok: false; kind: "invalid" | "unsupported-version"; error: string };

/** Validates a message an office server received from a data layer. */
export function parseDataLayerMessage(value: unknown): ParseResult<DataLayerMessage> {
  return parse(DataLayerMessageSchema, value);
}

/** Validates a message a data layer received from an office server. */
export function parseOfficeServerMessage(value: unknown): ParseResult<OfficeServerMessage> {
  return parse(OfficeServerMessageSchema, value);
}

function parse<T>(schema: z.ZodType<T>, value: unknown): ParseResult<T> {
  // The version is checked first, so a newer peer is told so rather than given a field-by-field
  // list of what changed.
  if (typeof value === "object" && value !== null && "v" in value && typeof value.v === "number" && value.v !== PROTOCOL_VERSION) {
    return {
      ok: false,
      kind: "unsupported-version",
      error: `protocol version ${JSON.stringify(value.v)} is not supported; this side speaks version ${PROTOCOL_VERSION}`,
    };
  }
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, message: result.data };
  return { ok: false, kind: "invalid", error: z.prettifyError(result.error) };
}
