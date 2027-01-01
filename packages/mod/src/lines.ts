// What the runner sends a session's hooks module, one JSON object per line: down the runner's pipe
// (src/pipe), and on to the hooks module on the stdout of the pipe's end it spawned (`dist/pipe.js`).
// The hooks module can't write to that process once it has started (its stdin closes at launch), so
// anything it sends back goes through a file the line names, which the runner reads. "The data
// layer" below is the runner reporting the session (src/data-layer/report-session.ts).

import type { AskedMessage, AskRightsMessage, AttemptRightsMessage, ConflictMessage, ErrorMessage, ExpertCreationSuggestionMessage, ExpertCreationSuggestionRepetition, ExpertRightsMessage, GateMessage, LeadMessage, LeadQuestionMessage, LeadRightsMessage, TaskAnswerMessage, TaskRefusedMessage, TaskEscalationMessage, TaskReportMessage } from "@isoplan/protocol";
import type { ConflictReport } from "./hooks/conflict-notice.js";
import type { ConflictsLine } from "./conflicts/lines.js";
import type { MultiplayerLine } from "./multiplayer/lines.js";
import type { HeldKind } from "./task/text.js";
import type { VersionsOnDisk } from "./update/version-text.js";

/**
 * The link to the office server. `waiting`: nothing to report yet, so not connected.
 * `not-wanted`: the server holds this project in no office, so it isn't reported. `not-approved`: the
 * office's list of repos (approved.ts) hasn't this one, so nothing is sent. `no-list`: that list can't be
 * had yet, so nothing is sent. `pairing`: the
 * machine's link to pair it (the last `pair` line) waits to be clicked. `taken`: the session belongs to
 * someone else on the office, so it isn't reported. `insecure`: the server is plain ws:// to another
 * machine, so nothing is sent to it. `not-shared`: session sharing is off for this office
 * (isoplan-app#466), so nothing is sent to it. `source-not-taken`: the office is from before sessions of
 * this one's coding agent, and needs updating to take them, so nothing is sent to it (isoplan-app#489);
 * never said of a Claude Code session.
 */
export interface StatusLine {
  type: "status";
  server: string;
  state: "waiting" | "connecting" | "connected" | "disconnected" | "not-wanted" | "not-approved" | "no-list" | "pairing" | "taken" | "insecure" | "not-shared" | "source-not-taken";
  /** The office's short name from config.json (#105), for the status line. */
  label?: string;
  /** With `insecure`: there is no list of this office's to tell whether it takes the session's repo. */
  unchecked?: true;
  /** With `not-approved`: the session's folder is a workspace, none of whose repos the office takes. */
  workspace?: true;
  /** With `pairing`: the office ended the pairing this computer had. Never said of a Claude Code session. */
  ended?: true;
  /** With `disconnected`: when the next try is. */
  retryInMs?: number;
}

/**
 * A room title to write: the hooks module asks `model` and writes `{ key, text }` (the reply's
 * text) as JSON to `file`, which the data layer reads back.
 */
export interface TitleAskLine {
  type: "title-ask";
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  key: string;
  file: string;
}

/**
 * The office server wants this machine paired (src/data-layer/pairing.ts): its person clicks `url`
 * on this computer, before `expires`, and approves it on the floor.
 */
export interface PairLine {
  type: "pair";
  server: string;
  /** The office's short name, as on its status line. */
  label?: string;
  url: string;
  expires: string;
}

/**
 * The owner answered a question from the floor: `question` is the AskUserQuestion call's id, and
 * `answers` maps each question's text to its answer, `annotations` its notes and the chosen option's
 * preview, as Claude Code's dialog gives them. With `chat` the owner chose "Chat about this" in place
 * of answering. The hooks module ends the call with them if it is still waiting for it. One it isn't
 * waiting for, asked before it loaded, comes with `late`: the hooks module ends the running turn,
 * which closes the dialog, if the process still runs `session`, and submits `text` as the owner's
 * own message. It writes an AnswerTaken as JSON to `file` either way.
 */
export interface OwnerAnswerLine {
  type: "owner-answer";
  question: string;
  answers: Record<string, string>;
  annotations?: Record<string, { notes?: string; preview?: string }>;
  chat?: true;
  late?: { session: string; text: string };
  file: string;
}

/**
 * The owner sent this session a message from the floor (#77): the hooks module submits `text` as a
 * turn of its own, after any it was given before, if the process still runs `session` (the data
 * layer's own id; another means a /clear or a resume moved it on), and writes a MessageTaken as JSON
 * to `file`.
 */
export interface OwnerMessageLine {
  type: "owner-message";
  session: string;
  text: string;
  file: string;
}

/**
 * What an owner-message's file holds: whether the message entered the session, `queued` when it
 * waits for the running turn (or an earlier message) to end, or why it didn't: `no-submit`, this
 * Claude Code build can't take one from a plugin; `ended`, the session has moved on; `dropped`,
 * Claude Code didn't let it in, with its own words for why (`why`) when it gave any, for the log.
 */
export type MessageTaken = { taken: true; queued?: true } | { taken: false; reason: "no-submit" | "ended" | "dropped"; why?: string };

/**
 * The handovers waiting for this session's person from one office (isoplan-app#466), the whole list
 * each time, an empty one when none: for the status line. Each has its take code, the name of the
 * repo it is in (`repo`), and whether this session's folder is in that repo (`here`), with, when it
 * is, the link to the office's page that takes it in this session (`link`, runner/take-in-session.ts),
 * which a brand-new session shows. The runner sends it to every session with a hooks module, shared
 * or not, when the office says. `rejectable`: the office takes a reject from the runner (isoplan-app#469).
 */
export interface HandoversWaitingLine {
  type: "handovers-waiting";
  server: string;
  /** `id` is the handover's; none from a runner before it was sent. `title`: the handover's, when its office has one (isoplan-app#469). */
  waiting: { id?: string; title?: string; from: string; code: string; repo: string; here: boolean; link?: string; rejectable?: true }[];
}

/**
 * A handover this session's person made was rejected by its receiver (isoplan-app#469), with any
 * reason they gave: sent once, to one session alone, which shows it in its band until its person
 * clicks OK, and tells its lead on its next tool result. The runner sends it only to a hooks module
 * whose hello says `rejections`.
 */
export interface HandoverRejectedLine {
  type: "handover-rejected";
  server: string;
  id: string;
  by: string;
  reason?: string;
  repo: string;
}

/**
 * One of this session's notices (isoplan-app#469): something for this person, this folder or this
 * repo that the band above the prompt shows from the session's start, by `kind`. A hooks module
 * passes over a kind it doesn't know. The first kind is a handover waiting, as a HandoversWaitingLine
 * lists them, with the office it waits in.
 */
export type SessionNotice = { kind: "handover-waiting"; server: string } & HandoversWaitingLine["waiting"][number];

/**
 * All of this session's notices, from what the offices already sent the runner, never asking one:
 * the runner's answer to the pipe's end's `notices` ask as the session starts, and what it sends a
 * hooks module as it connects. Every office's whole list, so it replaces what the hooks module had.
 */
export interface NoticesLine {
  type: "notices";
  notices: SessionNotice[];
}

/**
 * The band's remind-me-later choices (isoplan-app#469), from config.json, which the pipe's end sends
 * as it starts: minutes from the press, and tomorrow's hour, local time. A hooks module without them
 * offers no `0: later`.
 */
export interface RemindLaterChoicesLine {
  type: "remind-later-choices";
  minutes: number[];
  tomorrowHour: number;
}

/**
 * Where the hooks module marks the questions it waits on: `<dir>/<call id>.json`, a WaitMark, written
 * as it starts to wait for a floor answer and again when it stops. The data layer marks a question
 * answerable only while its mark says it waits. Sent once each time the data layer starts.
 */
export interface WaitsLine {
  type: "waits";
  dir: string;
}

/**
 * Where the hooks module writes the session's context window, a ContextWindow, whenever the size
 * Claude Code gives the status line changes. Sent once each time the data layer starts.
 */
export interface WindowLine {
  type: "window";
  file: string;
}

/** What a window line's file holds: the context window in tokens. */
export interface ContextWindow {
  contextWindow: number;
}

/** A question's wait mark. */
export interface WaitMark {
  question: string;
  waiting: boolean;
}

/**
 * What an owner-answer's file holds: whether the answer reached the call waiting for it, or, for a
 * `late` one, went in as the owner's message. A late one that didn't says why: `ended`, the session
 * has moved on; `no-turn`, the running turn couldn't be ended; `no-submit`, this Claude Code build
 * can't take a message from a plugin; `dropped`, Claude Code didn't let it in.
 */
export interface AnswerTaken {
  question: string;
  taken: boolean;
  reason?: "ended" | "no-turn" | "no-submit" | "dropped";
}

/**
 * A newer version of the plugin is in Claude Code's plugin cache than the one this session loaded
 * (src/update): it loads at /reload-plugins, or the next session.
 */
export interface UpdatedLine {
  type: "updated";
}

/**
 * Which versions of the plugin are on this computer's disk, from the pipe's end itself (src/update/
 * plugin-versions.ts): as it starts, and each time one changes.
 */
export interface PluginVersionsLine extends VersionsOnDisk {
  type: "plugin-versions";
}

/**
 * Another has this session now, and this hooks module's link to the runner ends (src/pipe/
 * server.ts): `newer`, a newer version's hooks module (a /reload-plugins); `window`, this version's in
 * a window that started later; or `earlier`, the data layer process of an earlier version of the
 * plugin, still running for the session, which the runner can't take it over from
 * (src/data-layer/report-session.ts) or, finding it held, won't report it from (src/runner/reporting.ts).
 * The hooks module tries again SUPERSEDED_RECHECK_MS later.
 */
export interface SupersededLine {
  type: "superseded";
  reason: "newer" | "window" | "earlier";
}

/** How long after a `superseded` line its hooks module tries again (src/hooks/register.ts). */
export const SUPERSEDED_RECHECK_MS = 60000;

/**
 * Said by the pipe's end itself (src/pipe/client.ts): the runner can't be reached (`down`), so the
 * session isn't reaching the office while it starts the runner and tries again; or it is through
 * again (`up`). With `held`, the runner won't start: it is `held-off` for now (the office server
 * didn't want it, or it kept crashing), or `not-installed`.
 */
export interface RunnerLine {
  type: "runner";
  state: "down" | "up";
  held?: "held-off" | "not-installed";
}

/**
 * The key a change to an office's settings from this session's band carries (isoplan-app#513): the
 * runner gives it to the session's registered hooks module alone, down its pipe, and takes a change
 * only with it (pipe/server.ts), so nothing the agent runs can change the office's settings.
 */
export interface SettingsKeyLine {
  type: "settings-key";
  key: string;
}

/**
 * Whether this computer has an office to report to (pipe/office-wait.ts): false from a pipe's end
 * that found none, which waits for one instead of reaching the runner; true once one is set up.
 */
export interface ConnectionLine {
  type: "connection";
  connected: boolean;
}

/**
 * The first session this person's Claude Code reports to an office (data-layer/introduced.ts): its
 * status line says once how to hand work over and change the office's settings from a session. The
 * first of another coding agent's is told so too, for its footer.
 */
export interface IntroduceLine {
  type: "introduce";
}

/**
 * An expert creation suggestion is open for this session in one office (protocol 0.15.0, src/runner/expert-creation-suggestions.ts): an
 * expert named `name` (expertDisplayName of `key`) could help with `folder`, a folder of the repo,
 * relative to its root. `url` opens the suggestion's review on that office's floor (its http address and
 * `/?expert-creation-suggestion=<id>`). Sent by the runner itself, not the data layer, once the office has kept the suggestion
 * (it went there and the office didn't end it within the runner's KEPT_MS, as it ends one it won't
 * keep), and again each time a hooks module connects for the session while it is open: one line per
 * office it is open in. `server` is the office's data-layer address, `label` its short name, as on
 * its status line. `why` is the signals that passed, as the suggestion gives them. The hooks module shows
 * it until an ExpertCreationSuggestionEndedLine for the same `id` and `server` comes (the status line's link, and
 * one transcript line, once per id).
 */
export interface ExpertCreationSuggestionLine {
  type: "expert-creation-suggestion";
  server: string;
  label?: string;
  id: string;
  key: string;
  name: string;
  folder: string;
  url: string;
  why: ExpertCreationSuggestionMessage["why"];
  /** An office-wide suggestion's: why it is office-wide, which its transcript line says. */
  officeWideReason?: OfficeWideReason;
  /** A session's: what was done in its area again, which its transcript line says. */
  repetition?: ExpertCreationSuggestionRepetition;
}

/** What was done in an expert creation suggestion's area again, which suggested it (isoplan-app#338): the protocol's, its file read most being its folder. */
export type { ExpertCreationSuggestionRepetition };

/** Why an office-wide suggestion was made: how many sessions in the office, on any machine, searched its folder within the last `searchWindowDays` days. */
export interface OfficeWideReason {
  searchedBySessions: number;
  searchWindowDays: number;
}

/**
 * The suggestion `id` is no longer open in the office `server`: an expert was `made` from it, someone
 * `dismissed` it, it `expired`, that office `refused` to keep it (no dismissal: it may stay open in
 * others), or the runner `withdrawn` it (it was made or dismissed in another office). The hooks
 * module takes its link away.
 */
export interface ExpertCreationSuggestionEndedLine {
  type: "expert-creation-suggestion-ended";
  server: string;
  id: string;
  why: "made" | "dismissed" | "refused" | "expired" | "withdrawn";
}

/**
 * The expert suggested to this session as `id` is made and ready, in the office `server`: `key` is its
 * name as whoever made it set it (it may differ from the suggestion's), `name` how people read it. The
 * hooks module tells the agent once, after a later tool's result, as it tells a late expert answer:
 * it may ask it now, with ask_expert. Sent once to a connected hooks module; while none is
 * connected it waits for the next one, in the runner's memory and expert-creation-suggestions.json.
 */
export interface ExpertReadyLine {
  type: "expert-ready";
  server: string;
  id: string;
  key: string;
  name: string;
  folder: string;
}

/**
 * What became of a message the runner held while the office couldn't be reached (isoplan-app#356,
 * runner/outbox.ts), when the office refused it: a note for the agent, which wakes it once its turn
 * has ended, as an answer does. `forPerson`: a line for the session's person instead, who asked for it
 * themselves (isoplan-app#530). `what` was held; for a multiplayer session's, with the message an outcome was
 * for (`point`), the invitation as it was asked for (the request's `key`), or the one that was to end.
 */
export interface HeldEndedLine {
  type: "held-ended";
  what: HeldKind;
  text: string;
  forPerson?: true;
  point?: string;
  key?: string;
  multiplayer?: string;
  /** The message has an outcome already, so none is owed any more. */
  settled?: true;
}

/**
 * This computer has no instance of the expert `key` of the office `server`, which this session's
 * agent asked, so its set-up is offered (isoplan-app#340, runner/expert-instance-set-up-offer.ts):
 * `name` is how people read it, and `url` opens its card on that office's floor, with its set-up.
 * Sent by the runner itself to the session whose agent asked, and again when its pipe's end connects
 * afresh, while the offer is open. The hooks module shows it in the status line until an
 * ExpertSetUpOfferEndedLine for the same `server` and `key` comes.
 */
export interface ExpertSetUpOfferLine {
  type: "expert-set-up-offer";
  server: string;
  key: string;
  name: string;
  url: string;
}

/** The offer to set up the expert `key` from `server` ended: set up, dismissed, expired, or gone. */
export interface ExpertSetUpOfferEndedLine {
  type: "expert-set-up-offer-ended";
  server: string;
  key: string;
}

/**
 * The runner suggests making an employee from a job this session's person started by hand on a
 * rhythm (isoplan-app#341, runner/employee-creation-suggestions.ts): `skill`, when the job was
 * started with one, and `url`, which opens the suggestion on the floor of `server`, the office the
 * employee would be published to. Sent by the runner itself to the newest matching session, and again
 * when its pipe's end connects afresh, while the suggestion is open. The hooks module shows it in the
 * status line until an EmployeeCreationSuggestionEndedLine for the same `server` and `id` comes.
 */
export interface EmployeeCreationSuggestionLine {
  type: "employee-creation-suggestion";
  server: string;
  id: string;
  skill?: string;
  url: string;
}

/**
 * The offices that give this session's agent the employee builder's tools (isoplan-app#456): those its
 * own link is connected to, so they take its repo, whose directory says `employeeBuilder`, in
 * config.json's order; the whole list each time it changes, empty once none does. The builder's own
 * session is sent none: it has the tools from the runner's local MCP endpoint.
 */
export interface EmployeeBuilderToolsLine {
  type: "employee-builder-tools";
  servers: string[];
}

/** The employee creation suggestion `id` on `server` ended. */
export interface EmployeeCreationSuggestionEndedLine {
  type: "employee-creation-suggestion-ended";
  server: string;
  id: string;
}

/** A conflict that a subagent of the session settled (runner/conflict-settled-by-subagent.ts), for its person: sent only to a session of an agent other than Claude Code, whose subagents run in processes of their own. */
export interface ConflictSettledLine {
  type: "conflict-settled";
  report: ConflictReport;
}

/**
 * A note waits for the session's agent, which may be started for it only while the session is open on a
 * screen: sent only to a session of an agent other than Claude Code, whose footer Isoplan doesn't see
 * drawn. Its MCP server answers with an `agent-window` where it can tell that it is.
 */
export interface IsWindowOpenLine {
  type: "is-window-open";
}

/**
 * Its person can be offered a profile (isoplan-app#531, pipe/profile-offer.ts): `sessions`, how many
 * this computer has counted, which goes no further than this session, and the page to open.
 */
export interface ProfileOfferLine {
  type: "profile-offer";
  sessions: number;
  url: string;
}

/** The profile's offer ended, or another session showed it first. */
export interface ProfileOfferEndedLine {
  type: "profile-offer-ended";
}

/** A problem worth a line in the debug log. */
export interface LogLine {
  type: "log";
  text: string;
}

/** The reply a title-ask's file holds. */
export interface TitleReply {
  key: string;
  text: string;
}

/**
 * Office server messages are passed on as the server sent them (repair is the data layer's own); an
 * `asked` is the end of a question the session's agent asked the room, arriving after it stopped
 * waiting, and `ask-rights` whether the session may ask its room (#49), each with the office server
 * it came from (#105), which the room is asked through. An `asked` with `expert` is the end of a
 * question the agent asked an expert, sent by this computer's runner, which answers it from this
 * computer's instance of the expert (isoplan-app#340): `text` the question, `note` the end's
 * words; and `expert-rights` the experts the session may ask through that office (protocol 0.13.0).
 * `lead-rights` says whether the session may start sessions for its tasks, or is offered it
 * (isoplan-app#253), with the office's label as the status line names it; a `task` or
 * `task-refused` on the session's own link is how a start that waited went, once it did.
 * `attempt-rights` says the session works on an attempt at a task, through that office, so it may
 * report it once; `task-report` is a report from a session this one started (isoplan-app#360), and
 * `lead-question` a question one of them asked this one, with the office it came through (isoplan-app#361);
 * `lead-message` a message to this session from its lead, with the office it came through (isoplan-app#362).
 * The lines about multiplayer sessions are in multiplayer/lines.ts (isoplan-app#530).
 */
export type DataLayerLine = StatusLine | SettingsKeyLine | TitleAskLine | PairLine | WaitsLine | HandoversWaitingLine | HandoverRejectedLine | NoticesLine | RemindLaterChoicesLine | WindowLine | OwnerAnswerLine | UpdatedLine | PluginVersionsLine | SupersededLine | RunnerLine | ConnectionLine | IntroduceLine | OwnerMessageLine | LogLine | HeldEndedLine | ExpertCreationSuggestionLine | ExpertCreationSuggestionEndedLine | ExpertReadyLine | ExpertSetUpOfferLine | ExpertSetUpOfferEndedLine | EmployeeCreationSuggestionLine | EmployeeCreationSuggestionEndedLine | EmployeeBuilderToolsLine | ConflictSettledLine | IsWindowOpenLine | ProfileOfferLine | ProfileOfferEndedLine | ConflictMessage | ErrorMessage | FromOffice<AskedMessage> | FromOffice<AskRightsMessage> | FromOffice<ExpertRightsMessage> | LeadRightsLine | TaskAnswerMessage | TaskRefusedMessage | FromOffice<AttemptRightsMessage> | TaskReportMessage | FromOffice<LeadQuestionMessage> | FromOffice<LeadMessage> | FromOffice<TaskEscalationMessage> | FromOffice<GateMessage> | MultiplayerLine | ConflictsLine;

/** A server's `lead-rights`, with the office it came from and that office's label (isoplan-app#253). */
export type LeadRightsLine = FromOffice<LeadRightsMessage> & { label?: string };

/** A server's message, with the data-layer address of the office server that sent it; none from a data layer before #105. */
export type FromOffice<M> = M & { server?: string };
