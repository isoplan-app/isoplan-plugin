// The runner: one per machine, answering the office server's requests for any of the machine's
// rooms from a fork of the room's lead (src/runner/runner.ts).
//
//   node <claude dir>/isoplan/runner/app/dist/runner.mjs --claude-dir <claude dir>             the supervisor
//   node <claude dir>/isoplan/runner/app/dist/runner.mjs --claude-dir <claude dir> --worker    the worker, which the supervisor starts
//
// Without --claude-dir the config folder is $CLAUDE_CONFIG_DIR or ~/.claude, as Claude Code's own.
// A folder other than ~/.claude is set as CLAUDE_CONFIG_DIR, so the fork finds its sessions there.
//
// It runs from a copy install makes (src/install), not from the plugin's own folder, which a
// plugin update deletes. The copy holds the defaults it reads beside it: config.json, runner.json,
// secret-patterns.json and prompts/.
//
// Install, a session's hooks module (through its end of the pipe, src/pipe) and the wake hook start the supervisor, detached (start.ts). It
// takes <claude dir>/isoplan/runner/lock.json, so a second one exits at once, writes the code it
// runs into it and keeps it fresh, and runs the worker, starting it again after a crash
// (lifecycle.ts). After MAX_FAST_FAILURES quick crashes in a row it gives up and lets the lock go.
// The worker holds one link to each office server in config.json (#105), opened with a runner hello
// carrying the machine's pairing token with that server when it signs people in, under the machine's
// Claude account or, after a change of login, the one it was paired under (src/data-layer/pairing.ts; a link to approve goes to the log, and to the status
// line of each session waiting for it, through its hooks module, pair-links.ts), and stays up while any session on the machine is inside its
// lights-off window. Each office's link answers for that office alone: only for sessions in a repo
// it takes, from the same list the data layers read (src/data-layer/approved.ts). The forks, their
// cap (`maxForks`, one for the machine), the ledger and its caps are shared by every office. When a
// server doesn't want this machine's runner, or says its pairing has ended, only that office's link
// closes, and opens again later (offices.ts); a runner none wants holds off starting again for
// HOLD_OFF_MS. The worker exits when its supervisor has gone too, since its stdin closes then, and
// ends its forks as it goes.
//
// Its settings are runner.json, overridden per key by ~/.claude/isoplan/runner.json; the secret
// patterns are secret-patterns.json plus ~/.claude/isoplan/secret-patterns.json. Its ledger of
// answers is <claude dir>/isoplan/runner/ledger.json, and it logs to
// <claude dir>/isoplan/logs/runner.log.
//
// The worker reports every Claude Code session on the machine (reporting.ts, ADR 0007): headless
// ones, those it drives, those without the plugin, and those whose hooks module is connected to its
// pipe (src/pipe/server.ts), each on a link of its own to each office, sharing the runner's pairing
// and list. A hooks module gets its session's lines down the pipe, and the ask_earlier_session script asks the
// room through it (src/ask/machine.ts), only for a session whose hooks module is connected. Its
// address and token are in <claude dir>/isoplan/runner/pipe.json, which the worker writes as it starts.
// Each office's link, and the links waiting to pair the machine, go to <claude dir>/isoplan/runner/status.json
// as they change (status.ts), for the desktop app's menu (packages/app), with the email each office's
// pairing belongs to and, every `trayRefreshSeconds`, the sessions it reports or runs. The menu's Close
// of a headless one comes down the pipe: the worker ends its process tree, and forgets a driven one so
// it isn't opened again. A driven session or a take's first turn stops being reported, so its links to
// the offices close; a fork shares its lead's session, whose report goes on.
//
// Codex's sessions are told of by its hooks, over the same pipe, and reported beside those
// (agent-sessions.ts, joined-reporting.ts, isoplan-app#489); the office's notes go back the same way.
// It also keeps the plugin up to date in Codex (update/codex-updates.ts), with no office too; Claude Code's
// is checked for with each of its sessions.
//
// The worker also drives its person's sessions from the floor (session.ts; its hello says `drive`),
// for every office through one driver, and records every process it starts for that, and every
// fork and take into the Claude app's first turn, in <claude dir>/isoplan/runner/processes.json
// (registry.ts). As it starts, under the runner's lock, it ends what an earlier run left there that
// is verifiably Isoplan's, keeping driven sessions to open again. It doesn't stop for lights-off
// while a driven session's process runs, or while `startAtLogin` is on: then a person who works only
// on the floor keeps a runner up.
//
// It keeps this computer's instance of each expert its sessions ask (experts.ts, expert-instance.ts,
// isoplan-app#340), and says so in its hello (`expertInstances`): an owner's expert files in
// <claude dir>/isoplan/experts, published to each office as expert records, and instance files in
// <claude dir>/isoplan/expert-instances, set up from those records with one click on the floor or
// offered (expert-instance-set-up-offer.ts), each office over its own link (expert-record-link.ts).
// The sessions' ask_expert questions are answered here, from this computer's own instance
// (expert-questions-asked-here.ts): nothing of a question leaves the computer but a record with no
// words. Their trunks are never reported; a question or a grounding running keeps the runner up.
// What an instance's forks learn goes to its expert records, checked for secrets and personal data
// first, and what other instances learned comes back from them (what-was-learned-link.ts,
// isoplan-app#366); its hello says `sharesWhatExpertInstancesLearn`.
//
// Apart from all that, it counts its person's own usage and sends the totals to their Isoplan account
// once they connect it (profile/profile-job.ts, isoplan-app#531), with no office too (without-office.ts).
//
// It suggests creating experts where a session it reports would have been helped by one (expert-creation-suggestions.ts; its hello
// says `canCreateExpertsFromSuggestions`): from each session's areas, drafted by a local model (expert-creation-suggestion-model-calls.ts), and it creates
// the expert an office's `create-expert-from-suggestion` asks for, writing its file in <claude dir>/isoplan/experts.

import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROTOCOL_VERSION, type RefusalMessage, type ReplyMessage, type TakenMessage } from "@isoplan/protocol";
import { bareId, sessionId as idOf, type Source } from "@isoplan/protocol/session-id";
import { builderToolUnreachableText, NO_OFFICE_GIVES_BUILDER_TOOLS } from "../builder-tool/text.js";
import { loadConfig, loadSettings, officesOf, type Config, type Office } from "../data-layer/config.js";
import { approvedHome, candidatesOf, machineHomeIo, takesFrom } from "../data-layer/home.js";
import { askingRemoteNames } from "../data-layer/remote-names.js";
import { accountOf, claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { createLink, type LiveMessage } from "../data-layer/link.js";
import { pairingEntry, pairingPath, pairingWriteLockPath, readPairing } from "../data-layer/pairing.js";
import { commandPairing } from "../repos/repos.js";
import { changeAt } from "../settings/office.js";
import { HOLD_OFF_MS, alive, holdOff, refreshLock, releaseLock, takeLock } from "../wake/lock.js";
import { answererBySource } from "./answerer-by-source.js";
import { askOnOfficeSave } from "./approved-list-cue.js";
import { openLedger } from "./caps.js";
import { createClaudeAnswerer, forkEnv, killPid } from "./claude.js";
import { endStrays } from "./strays.js";
import { claudeBinary } from "./claude-binary.js";
import { createClaudeSetup } from "./claude-setup.js";
import { isReportedSession } from "./reported-session.js";
import { openSessionSharing } from "./session-sharing.js";
import { createSourcesOfficesTake } from "./sources-offices-take.js";
import { createTakeInSession } from "./take-in-session.js";
import { uncommittedFor, uncommittedHere } from "../handoff/take.js";
import { sharedTree } from "../handoff/in-use.js";
import { anyRoomSince, askableMs, NOT_WANTED_CODE, onEscapes, supervise, UNPAIRED_CODE } from "./lifecycle.js";
import { fill, loadPrompts } from "./prompts.js";
import { agentWords } from "../agent-words.js";
import { builderMcpFor, createBuilderSessions } from "./builder-session.js";
import { createRunGit, gitFailed, handoffBranch, handoffNote, HandoffGitError, prepare, pushHandoff, type Prepared } from "../handoff/git.js";
import { focusHandoff } from "../handoff/focus.js";
import { findOrca, orcaRunner } from "../handoff/orca.js";
import { CLOSED_FROM_MENU, desktopProblem, removeOldNoHooks, sessionFolders, takeHandoff, type TakeSettings } from "../handoff/take.js";
import { recordTakenOffice } from "../handoff/taken-office.js";
import { answerOffices } from "./offices.js";
import { createForkSlots, createRunner, PushFailed, type ForkSlots, type RunnerSettings } from "./runner.js";
import { errorText, loadPatterns, scan } from "./scan.js";
import { createRegistry, recordsLeftIn, registryPath } from "./registry.js";
import { branchFolder, createCheckouts, createRemoteBranches, orcaBranchFolder, taskFolder } from "./checkouts.js";
import { createIsoplanClones } from "./isoplan-clone.js";
import { readClonesFolders, repoFolders, useClonesFolder } from "./repo-folders.js";
import { createNamer, type NamingSettings } from "./naming.js";
import { createExpertCreationSuggestionModelCalls } from "./expert-creation-suggestion-model-calls.js";
import { createExpertCreationSuggestions, type ExpertCreationSuggestions, type ExpertCreationSuggestionsRunnerSettings } from "./expert-creation-suggestions.js";
import { createDriver, transcriptHasTurns, transcriptOf, type DriveOffice, type Driver, type DriveSettings } from "./session.js";
import { watchSessions } from "./reporting.js";
import { createAgentSessions } from "../data-layer/agent-events/sessions.js";
import { createAgentSessionsHere, type AgentSessionsHere } from "./agent-sessions.js";
import { createCodexAnswerer } from "./codex-answerer.js";
import { readCodexRecord } from "./codex-record.js";
import { createCodexQueue } from "./codex-queue.js";
import { PROMPT_CONTEXT_MAX_BYTES, TOOL_CONTEXT_MAX_BYTES } from "../codex/hook-tool/context-limit.js";
import { createOriginOf } from "../codex/interface/origin.js";
import { createSessionReader } from "../codex/interface/session-reader.js";
import { beganBy } from "../codex/prompt/typed-by.js";
import { openWaitingPopups } from "../codex/menus/popup/waiting-popup.js";
import { codexProcesses, isWindow } from "../codex/window/codex-processes.js";
import { createCodexTakeDelivery } from "./codex-take-delivery.js";
import { joinReporting } from "./joined-reporting.js";
import { managedDir, pluginDirsOf, pluginsDir } from "../install/state.js";
import { recordedState } from "../install/install.js";
import { lockFreshMs, reportSession, sessionLog } from "../data-layer/report-session.js";
import { askFromMachine } from "../ask/machine.js";
import { leadFromMachine } from "../ask/lead.js";
import { startSessionFromMachine } from "../lead/machine.js";
import { reportFromMachine } from "../task/machine.js";
import { createOutbox } from "./outbox.js";
import type { Woken } from "../pipe/pipe.js";
import { expertText } from "../ask/expert-text.js";
import { createExpertInstances } from "./expert-instance.js";
import { createExpertInstanceSetUpOffers } from "./expert-instance-set-up-offer.js";
import { createExpertQuestionsAskedHere, type ExpertQuestionsAskedHere, type ExpertQuestionsAskedHereSettings } from "./expert-questions-asked-here.js";
import { createExpertRecordLink, type ExpertRecordLink } from "./expert-record-link.js";
import { createExpertRecordsPerOffice, expertRecordsPerOfficePath } from "./expert-records-per-office.js";
import { createExpertRightsOnThisComputer, type ExpertRightsOnThisComputer } from "./expert-rights-on-this-computer.js";
import { createExperts, expertIgnored, type Experts } from "./experts.js";
import { createCheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";
import { createWhatWasLearnedLink, type WhatWasLearnedLink } from "./what-was-learned-link.js";
import { createBuilderEmployeeLink, computerJobDefaultsOf, type BuilderEmployeeLink } from "./builder-employee-link.js";
import { createBuilderEmployeeRuns } from "./builder-employee-runs.js";
import { createBuilderTools, type BuilderTools } from "./builder-tools.js";
import { createBuilderToolsOffered } from "./builder-tools-offered.js";
import { inEmployeeBuilderFolder } from "./employee-builder-folder.js";
import { createBuilderEmployees, type BuilderEmployees } from "./builder-employees.js";
import { createConnectedToolsHere } from "./connected-tools-here.js";
import { createEmployeeLink, type EmployeeLink } from "./employee-link.js";
import { createEmployeeTies } from "./employee-ties.js";
import { createEmployeeTools } from "./employee-tools.js";
import type { EmployeesSettings } from "./employee.js";
import { createEmployees, employeeIgnored, type Employees } from "./employees.js";
import { createJobsStartedByHand, type JobsStartedByHand } from "./jobs-started-by-hand.js";
import { createMakeAnEmployee } from "./make-an-employee.js";
import { createEmployeeCreationSuggestions, employeeDoesIt, type EmployeeCreationSuggestions } from "./employee-creation-suggestions.js";
import { bindWhatEmployeesLearned, whatWasLearnedOfExpertsAndEmployees } from "./what-was-learned-of-employees.js";
import { createPipeServer, notConnectedYetText, type Hooked } from "../pipe/server.js";
import { createPairLinks } from "./pair-links.js";
import { createSharedOffices } from "./shared-offices.js";
import { startDir, startPlaces, startWhere, tidyStarts } from "./start-where.js";
import { colleagueSessionsPath, createColleagueSessions, reportedAs } from "../multiplayer/colleague-sessions.js";
import { createColleagueStarts, onALine, type ColleagueModel } from "../multiplayer/colleague-start.js";
import { createEnds, heldEndsPath } from "../multiplayer/ends.js";
import { createComparisons } from "../conflicts/compare.js";
import { createEditedHere } from "../conflicts/edited-here.js";
import { createConflictsInSessions } from "../conflicts/in-sessions.js";
import { createKeptConflicts } from "../conflicts/kept-conflicts.js";
import { keepNoneBehind } from "../conflicts/left-behind.js";
import { createNotesForAgents } from "../conflicts/notes-for-agents.js";
import { createSessionsMultiplayer } from "../multiplayer/in-sessions.js";
import { recordCopy } from "../multiplayer/copies.js";
import { createForks } from "../multiplayer/forks.js";
import { createInvitations } from "../multiplayer/invitations.js";
import { createJoins, type JoiningSession } from "../multiplayer/join-from-session.js";
import { createOfficeOfSession } from "../multiplayer/office-of-session.js";
import { createTaskSessions } from "../multiplayer/task-sessions.js";
import { createOwnerSessions, ownerSessionsPath } from "../multiplayer/owner-sessions.js";
import { createMultiplayerRequests, exchange } from "../multiplayer/send.js";
import { createWatch, type WatchSettings } from "../multiplayer/watch.js";
import type { Answerer } from "./answerer.js";
import { runnerEnvPath } from "./environment.js";
import { applyClaudeDir, LOCK_REFRESH_MS, RUNNER_FRESH_MS, runnerCode, runnerLockPath } from "./start.js";
import { profileDir } from "../profile/folder.js";
import { startProfileJob } from "../profile/profile-job.js";
import { usageRecords } from "../profile/records.js";
import { createProfileOfferToTheFloor } from "./profile-offer-to-the-floor.js";
import { sessionWrittenSince } from "./session-written-since.js";
import { untilAnOffice } from "./without-office.js";
import { keepCodexPluginUpdated } from "../update/codex-updates.js";
import { closeProcess, createStatus, sessionsSeen, statusPath } from "./status.js";
import { watchForUninstalledPlugins } from "./uninstalled-plugins.js";

// The runner's log starts over once it is this big.
const LOG_CAP_BYTES = 256 * 1024;
// How often the worker checks whether any room is still lit.
const CHECK_MS = 60000;
// How often the runner checks again whether the Claude app can take handoffs here.
const DESKTOP_CHECK_MS = 3600000;
// Prepares kept for their pushes; past this the oldest goes.
const MAX_PREPARED = 20;
// Why a driven session's reporting ended when it was ended and removed.
const REMOVED = "it was ended and removed";

const self = fileURLToPath(import.meta.url);
const here = path.dirname(self);
const appDir = path.join(here, "..");
applyClaudeDir(process.argv, process.env, os.homedir());
const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
const isoplanDir = path.join(claudeDir, "isoplan");
const logFile = path.join(isoplanDir, "logs", "runner.log");

let logging = Promise.resolve();
function log(text: string) {
  const line = `${new Date().toISOString()} ${text}\n`;
  logging = logging.then(() => writeLog(line)).catch(() => {});
}

async function writeLog(text: string): Promise<void> {
  const size = (await fs.stat(logFile).catch(() => null))?.size ?? 0;
  await fs.mkdir(path.dirname(logFile), { recursive: true });
  if (size > LOG_CAP_BYTES) await fs.writeFile(logFile, text);
  else await fs.appendFile(logFile, text);
}

async function supervisor(): Promise<number> {
  const lock = runnerLockPath(claudeDir);
  const code = await runnerCode(self);
  if (!(await takeLock(lock, process.pid, alive, false, Date.now(), { freshMs: RUNNER_FRESH_MS, extra: { code } }).catch(() => false))) return 0;
  log(`runner ${process.pid} started`);
  if (process.argv.includes("--inherited-env")) log(`no environment is recorded in ${runnerEnvPath(claudeDir)}, so the runner runs with its starter's; run the plugin's install script to record one`);
  // Kept fresh, so a lock left by a crash or a reboot goes stale. One another runner took (a
  // newer version, say) ends this one; its worker follows, ending its forks, as its stdin closes.
  const refresh = setInterval(() => {
    void refreshLock(lock, process.pid).then((isHolder) => {
      if (isHolder) return;
      log(`runner ${process.pid} stopped: another runner took its lock`);
      process.exit(0);
    }, () => {});
  }, LOCK_REFRESH_MS);
  const stopped = await supervise({
    log,
    run: () =>
      new Promise((resolve) => {
        const child = spawn(process.execPath, [self, "--claude-dir", claudeDir, "--worker"], { cwd: claudeDir, stdio: ["pipe", "ignore", "pipe"], windowsHide: true });
        // A crash's stack trace goes to the log.
        let stderr = "";
        child.stderr.setEncoding("utf8").on("data", (piece: string) => (stderr = (stderr + piece).slice(-4000)));
        child.on("error", (err) => (log(`couldn't start the runner's worker: ${err.message}`), resolve(1)));
        child.on("close", (exit) => {
          if (stderr.trim()) log(`the runner's worker wrote: ${stderr.trim()}`);
          resolve(exit);
        });
      }),
  });
  clearInterval(refresh);
  if (stopped === "done" || stopped === "unpaired") {
    // Unpaired, it doesn't hold off: the sessions' links pair the machine again, and the next
    // start, from one of them, the wake hook or the login item, picks up the new credential. While
    // the worker reports sessions it doesn't end, and their shared pairing pairs the machine again.
    log(`runner ${process.pid} stopped: ${stopped === "done" ? "no session on this machine is lit" : "the office server says this machine's pairing has ended"}`);
    await releaseLock(lock, process.pid).catch(() => {});
  } else {
    // Neither goes away by starting again: it holds off, which a newer version ends for a crash loop.
    const why = stopped === "not-wanted" ? "the office server doesn't want this machine's runner" : "its worker kept crashing as it started";
    log(`runner ${process.pid} stopped: ${why}; it won't start again for ${HOLD_OFF_MS / 60000} minutes`);
    await holdOff(lock, process.pid, Date.now() + HOLD_OFF_MS, { reason: stopped, code }).catch(() => {});
  }
  return 0;
}

async function worker(): Promise<number> {
  // The patterns an error's text is checked against before the logs say it.
  const errorPatterns = () => loadPatterns(path.join(appDir, "secret-patterns.json"), path.join(isoplanDir, "secret-patterns.json"), () => {});
  onEscapes({
    on: (event, handler) => void process.on(event, handler),
    said: async (err) => errorText(err, await errorPatterns()),
    log,
    exit: () => void logging.then(() => process.exit(1)),
  });
  const io = nodeIo();
  const config = () => loadConfig(io, path.join(appDir, "config.json"), path.join(isoplanDir, "config.json"));
  const settings = () => loadSettings<RunnerSettings & TakeSettings & DriveSettings & NamingSettings & ExpertCreationSuggestionsRunnerSettings & ExpertQuestionsAskedHereSettings & { claudeModel: string; repoSearchDepth: number; startAtLogin: boolean; trayRefreshSeconds: number; expertJudgeModel: string; clonesFolder: string; employees: EmployeesSettings; multiplayer: ColleagueModel & WatchSettings }>(io, path.join(appDir, "runner.json"), path.join(isoplanDir, "runner.json"));
  // The supervisor holds stdin open; it closes when the supervisor has gone.
  const gone = new Promise<void>((resolve) => process.stdin.on("end", resolve).on("error", resolve).resume());
  // A person's own usage, counted and sent to their Isoplan account apart from everything below (profile/profile-job.ts).
  const profile = startProfileJob({ claudeDir, appDir, here, extension: path.extname(self), log });
  process.on("exit", profile.stop);
  const usage = usageRecords(claudeDir, config);
  const paths = { claudeDir, settings: path.join(claudeDir, "settings.json"), plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
  // Also with no office, where it may run for a person's profile alone and no agent's hook says that its plugin has gone.
  watchForUninstalledPlugins(paths, log);
  // Also with no office: the plugin updates itself for a person who has it for their profile alone.
  keepCodexPluginUpdated({ claudeDir, config, log });
  let first = await config();
  // Plain ws:// to another machine would send the machine's credential unencrypted.
  let offices = officesOf(first);
  for (const { server } of offices.filter((o) => o.plainRefused)) log(`the runner doesn't answer through ${server}: it is plain ws:// to another machine; use wss://, or set "allowPlainWs": true in config.json`);
  if (!offices.length) log("no office is set up on this computer yet: Connect Claude Code on an office's page adds one");
  const started = await settings(); // a broken runner.json of the plugin's is a crash to see at once
  if (offices.every((o) => o.plainRefused)) {
    // Left by earlier versions, or by sessions started outside the floor a week ago or more.
    void removeOldNoHooks(os.tmpdir());
    void tidyStarts(claudeDir, () => true); // each kept as long as a colleague's: with no office, whose it was isn't read here
    const alone = createStatus({ file: statusPath(claudeDir), offices: [] });
    const now = () => config().catch(() => first);
    const writtenSince = (ms: number) => sessionWrittenSince(io, claudeDir, Date.now() - ms);
    const why = await untilAnOffice({
      job: profile,
      hasOffice: async () => officesOf(await config()).some((o) => !o.plainRefused),
      startAtLogin: async () => (await settings()).startAtLogin,
      lit: async () => writtenSince(askableMs(await now())),
      inUse: async () => writtenSince((await now()).idleMinutes * 60000),
      gone,
    });
    if (why === "done") {
      profile.stop();
      await alone.written();
      return 0;
    }
    log("an office is set up on this computer now");
    first = await config();
    offices = officesOf(first);
  }
  // Where new clones and experts' copies go, read as the runner starts, and every folder it has
  // named, where those made earlier are still used (repo-folders.ts useClonesFolder).
  const clones = await useClonesFolder(claudeDir, started.clonesFolder, log).catch(async (err: Error) => {
    log(`couldn't record clonesFolder in runner.json, so new clones and experts' copies go under ${isoplanDir}: ${err.message}`);
    return { folder: "", folders: await readClonesFolders(claudeDir) };
  });
  // Left by earlier versions.
  void removeOldNoHooks(os.tmpdir());
  const answering = offices.filter((o) => !o.plainRefused);
  const account = await accountOf({ readText: (p) => fs.readFile(p, "utf8").catch(() => null), run: io.run }, claudeJson, os.homedir());
  // The machine's links to pair it, to the sessions waiting for them.
  const pairLinks = createPairLinks();
  // Each office's link and the links to pair the machine, for the desktop app's menu (status.ts).
  const status = createStatus({ file: statusPath(claudeDir), offices: answering.map(({ server, label }) => ({ server, label })) });
  // Which coding agents' sessions each office takes (isoplan-app#489): nothing of another agent's than Claude Code goes to one that doesn't.
  const sourcesOfficesTake = createSourcesOfficesTake({ log });
  const emitFor = ({ server, label }: Office): Parameters<typeof createLink>[0]["emit"] => (line) => {
    if (line.type === "log") log(line.text);
    // The runner's own link: what a session's says goes to that session.
    else if (line.type === "status" && line.state === "pairing") sourcesOfficesTake.unpaired(server);
    else if (line.type === "status" && line.state === "connecting") sourcesOfficesTake.connecting(server);
    else if (line.type === "error") log(`the office server at ${server} says: ${line.message} (${line.code})`);
    else if (line.type === "pair") {
      log(`to answer for this machine's sessions through ${line.server}, pair it: click ${line.url} on this computer and approve it in the office (it works until ${line.expires})`);
      // The machine's one pairing: its link is in the status line of each session waiting for it.
      pairLinks.pair({ ...line, ...(label && { label }) });
      status.pair({ ...line, ...(label && { label }) });
    }
  };
  // Each office's pairing and list of repos, one of each for the machine (shared-offices.ts).
  const shared = createSharedOffices({
    claudeDir,
    account,
    emitFor,
    onEmail: (server, email) => status.email(server, email),
    shownIn: (server) => {
      const waiting = pairLinks.waitingFor(server);
      return agentWords(waiting.length && waiting.every((session) => codex.has(session)) ? "codex" : "claude-code").name;
    },
    log,
  });
  for (const office of answering) shared(office, first);
  // Every session on the machine is reported from here (reporting.ts), started first, so a runner
  // started again has them on the floor again soon: those of hooks modules once they say hello, the
  // recent ones without once the first look's hold of twice runnerRetrySeconds has passed.
  const isOff = async (folder: string) => (await recordedState(paths, folder).catch(() => "enabled" as const)) !== "enabled";
  const scanText = async (text: string) => scan(text, await loadPatterns(path.join(appDir, "secret-patterns.json"), path.join(isoplanDir, "secret-patterns.json"), log));
  // Each session's hooks module reaches the runner here (src/pipe/server.ts), opened before the first
  // look, so the hooks modules of a runner started again can say hello before it. A worker that can't
  // serve the pipe still reports every session, without their hooks modules.
  let rehook = (_session: string) => {};
  let closeFor = async (_close: string, _remove: boolean) => false;
  // A message for a driven session's agent that has ended its turn (#359), once the driver is made.
  let wakeFor = async (_session: string, _text: string, _gone: AbortSignal): Promise<Woken> => "not-driven";
  // Whether a session has its own link to an office now, for the driver (isoplan-app#530), once it is made.
  let officeLinkFor: Driver["officeLink"] = () => {};
  // Whether a session is in a live multiplayer session, for the driver, once it is made; and what the quiet
  // check of what a colleague's session heard forks it with (isoplan-app#530), once those are.
  let multiplayerLiveFor: Driver["multiplayerLive"] = () => {};
  // Before that no office has asked for the folders.
  let foldersMayHaveChanged: Driver["foldersMayHaveChanged"] = () => {};
  let watchForksOnceStarted: { answerer: Answerer; slots: ForkSlots } | null = null;
  // The expert creation suggestions (expert-creation-suggestions.ts), made once the offices' links and the experts are; a session's
  // report and its hooks module reach them from the start, so they are looked up when used.
  let expertCreationSuggestionsOnceStarted: ExpertCreationSuggestions | null = null;
  // The sessions' questions to experts, answered from this computer's instances (expert-questions-asked-here.ts),
  // what each session may ask (expert-rights-on-this-computer.ts), and the set-up offers' lines to
  // sessions that connect again: made once the experts are; looked up when used.
  let expertQuestionsOnceStarted: ExpertQuestionsAskedHere | null = null;
  let expertRightsOnceStarted: ExpertRightsOnThisComputer | null = null;
  let rehookOffers = (_session: string) => {};
  // Rights a session's office sent before those were made, given to them once they are.
  const rightsBeforeStart: Parameters<ExpertRightsOnThisComputer["tap"]>[] = [];
  // Which offices give each ordinary session the employee builder's tools (builder-tools-offered.ts, isoplan-app#456):
  // an office's family is looked up once the builder's links are made, and a call is answered once its tools are.
  let builderFamilyCarried = (_server: string) => false;
  let builderToolsOnceStarted: BuilderTools | null = null;
  const builderToolsOffered = createBuilderToolsOffered({ offices: answering.map((office) => office.server), offers: (server) => builderFamilyCarried(server), send: (session, line) => pipe?.hooked(session)?.send(line) });
  // What a task's session or its lead sends while the office can't be reached, held and sent again (outbox.ts, isoplan-app#356).
  // Codex's sessions have no hooks module to take what comes of it: their part here does (agent-sessions.ts), before their MCP server.
  let tellingInCodex: AgentSessionsHere["telling"] = () => null;
  const outbox = createOutbox({ hooked: (session) => tellingInCodex(session) ?? pipe?.hooked(session) ?? null, log });
  // Each session's title as its latest report pass worked out for the offices, by bare id, for the desktop app's
  // menu (status.ts sessionsSeen); in memory only.
  const titles = new Map<string, string>();
  // Codex's sessions, told of by its hooks (agent-sessions.ts, isoplan-app#489); what was known of each is read before the pipe opens to them.
  const codexSessions = createAgentSessions("codex", { ...io, claudeDir, windows: process.platform === "win32", log }, config);
  await codexSessions.load().catch((err: Error) => log(`couldn't read what was known of Codex's sessions: ${err.message}`));
  // The sessions opened here as a colleague's in a multiplayer session, read before any session can register.
  const colleagueSessions = createColleagueSessions({ file: colleagueSessionsPath(claudeDir), log });
  // And its person's own sessions a colleague joined, whose words go to that office alone from then on.
  const ownerSessions = createOwnerSessions({ file: ownerSessionsPath(claudeDir), log });
  await Promise.all([colleagueSessions.load(), ownerSessions.load()]);
  // Asks Codex itself of its sessions, which its hooks don't tell: here, what the first try couldn't read of whose copy a fork is.
  const codexReader = createSessionReader({ codex: () => readCodexRecord(claudeDir) });
  const originOf = createOriginOf(codexReader, { withinMs: 20_000 });
  const codexForks = createForks({ sessions: codexSessions, colleagues: colleagueSessions, owners: ownerSessions, originOf: (session) => originOf(session, { transcript: null, saysFork: true }), log });
  const officeOfSession = createOfficeOfSession({ colleagues: colleagueSessions, owners: ownerSessions, offices: answering.length, mayBeACopy: codexForks.mayBeACopy });
  const taskSessions = createTaskSessions({ owners: ownerSessions, colleagues: colleagueSessions, records: () => processRecords() });
  // The multiplayer sessions this computer's sessions are in (isoplan-app#530).
  const sessionsMultiplayer = createSessionsMultiplayer({
    heardDir: path.join(isoplanDir, "heard"),
    recorded: (session) => [...(ownerSessions.servers(session) ?? []), ...(colleagueSessions.get(session) ? [colleagueSessions.get(session)!.server] : [])],
    joined(session, server) {
      ownerSessions.live(session, [server]);
      taskSessions.joined(session, server);
    },
    isColleagues(session, server, other) {
      colleagueSessions.officeSays({ session, server, owner: onALine(other) || "someone", at: new Date().toISOString() });
      colleagueSessions.tell(session, codexConnection(session));
    },
    watch: () =>
      createWatch({
        answerer: { lead: async (session) => (await watchForksOnceStarted?.answerer.lead(session)) ?? null, ask: (...about) => watchForksOnceStarted!.answerer.ask(...about) },
        forks: { take: (max) => watchForksOnceStarted!.slots.take(max) },
        settings: async () => {
          const s = await settings();
          return { ...s.multiplayer, maxForks: s.maxForks };
        },
        me: account.name,
        prompt: () => fs.readFile(path.join(appDir, "prompts", "multiplayer-watch.md"), "utf8"),
        log,
      }),
    live: (session, isLive) => multiplayerLiveFor(session, isLive),
    log,
  });
  // Two agents that changed the same lines of a file, here or on another computer, agree on them (isoplan-app#490).
  keepNoneBehind(os.tmpdir());
  const keptConflicts = createKeptConflicts({ folder: path.join(isoplanDir, "runner", "conflicts"), log });
  await keptConflicts.load();
  const sessionsConflicts = createConflictsInSessions({
    kept: keptConflicts,
    comparisons: createComparisons({ run: createRunGit(), timeoutMs: (await settings()).gitTimeoutSeconds * 1000, linesMax: first.conflictLinesMax }),
    edited: createEditedHere(),
    notes: createNotesForAgents((file) => fs.readFile(path.join(appDir, file), "utf8")),
    patterns: () => loadPatterns(path.join(appDir, "secret-patterns.json"), path.join(isoplanDir, "secret-patterns.json"), log),
    compareMs: () => first.conflictCompareSeconds * 1000,
    wordsStay: (session) => officeOfSession.wordsOnlyFor(bareId(session)) !== null,
    log,
  });
  let codexConnection = (_session: string): Hooked | null => null;
  let lookAtLinks = () => {};
  const queueInCodex = createCodexQueue({ codex: () => readCodexRecord(claudeDir) });
  const codex = createAgentSessionsHere({
    source: "codex",
    sessions: codexSessions,
    claudeDir,
    appDir,
    config,
    hooked: (session) => codexConnection(session),
    officeTakes: sourcesOfficesTake.takes,
    isOfficeAway: sourcesOfficesTake.isAway,
    isOfficeUnpaired: sourcesOfficesTake.isUnpaired,
    onPaired: () => lookAtLinks(),
    windows: async () => (await codexProcesses())?.filter(isWindow) ?? null,
    queue: async (session, line) => {
      const why = await queueInCodex(session, line);
      if (why) log(`couldn't tell the agent of session ${session} of a note now: ${why}. It is tried again a few times, and gets it with its next turn at the latest`);
      return !why;
    },
    noteMaxBytes: { tool: TOOL_CONTEXT_MAX_BYTES, prompt: PROMPT_CONTEXT_MAX_BYTES },
    replyRead: async ({ session, cwd, server, question }) => {
      const told = await askFromMachine({ source: "codex", session, cwd, servers: [server], ack: question, appDir, scan: scanText, officeTakes: (at) => sourcesOfficesTake.takes(at, "codex") });
      if (told.failed) throw new Error(told.text);
    },
    shared,
    pairLinks,
    titled: (session, title) => void titles.set(session, title),
    patterns: errorPatterns,
    conflicts: sessionsConflicts,
    multiplayer: { sessions: sessionsMultiplayer, colleagues: colleagueSessions, office: officeOfSession, forks: codexForks, request: (request) => multiplayerRequests(request, false), said: { newestTurns: codexReader.newestTurns, beganBy } },
    log,
  });
  tellingInCodex = codex.telling;
  /** The coding agent a session runs in, also once its window has closed. */
  const sourceOf = (session: string): Source => (codex.has(session) ? "codex" : (pipe?.hooked(session)?.source ?? "claude-code"));
  // Asked only once an office has said which handovers and invitations wait, after homeIo is made below.
  const projectsOf = async (cwd: string) => (await candidatesOf(cwd, homeIo)).projects.map((p) => p.id.toLowerCase());
  // The person's handovers each office tells of (isoplan-app#466, #469), for the band above a session's prompt and asks.
  const sharing = await openSessionSharing({
    remindersFile: path.join(isoplanDir, "runner", "reminders.json"),
    hooked: () =>
      (pipe?.all() ?? []).map((h) => ({
        session: h.session,
        cwd: h.cwd,
        since: h.since,
        rejections: h.rejections,
        send(line) {
          if (h.source === "codex" && line.type === "handover-rejected") codex.rejected(h.session, line);
          h.send(line);
        },
      })),
    projectsOf,
    send: (server, message) => {
      const index = answering.findIndex((office) => office.server === server);
      return index >= 0 && live(index)(message);
    },
    log,
  });
  const git = createRunGit();
  const gitMs = async () => (await settings()).gitTimeoutSeconds * 1000;
  // Accept on a handover's page (isoplan-app#466): `/isoplan:take <code>` as the session's next turn, in a folder where no repo it checks out has anything uncommitted.
  const takeInSession = createTakeInSession({
    hooked: (session) => pipe?.hooked(session) ?? null,
    dir: path.join(isoplanDir, "runner", "takes"),
    isWaiting: (code) => sharing.isWaiting(code),
    hasTurns: async (session, cwd) => {
      if (codex.has(session)) return codexSessions.hasTurns(session);
      const file = await transcriptOf(claudeDir, cwd, session);
      return file !== null && (await transcriptHasTurns(file));
    },
    uncommitted: async (cwd, code, session) => {
      // An office that doesn't say which repos it checks out: the folder's own repo.
      const repos = sharing.reposOf(code);
      await codex.settled();
      // Another session works in the folder's repo: the take works in a worktree beside it, so nothing here changes (isoplan-app#526).
      if (await sharedTree(git, claudeDir, session, cwd, repos, lockFreshMs(await config().catch(() => first)), await gitMs())) return null;
      return repos ? uncommittedFor(git, cwd, repos, await gitMs()) : uncommittedHere(git, cwd, await gitMs());
    },
    deliveries: { codex: createCodexTakeDelivery({ sessions: codexSessions, config, queue: queueInCodex }) },
    log,
  });
  // Left by sessions started outside the floor a while ago; while the record can't tell, any may be a colleague's.
  void tidyStarts(claudeDir, (session) => colleagueSessions.get(session) !== null || !colleagueSessions.isWhole());
  // What it runs from an office's floor, for which office may make a session multiplayer: as an earlier run left it, until the registry is made.
  const leftInRegistry = await recordsLeftIn(registryPath(claudeDir));
  let processRecords = () => leftInRegistry;
  // The invitations waiting for its person, and what a session asks about either.
  const answerInvitation: Parameters<typeof createInvitations>[0]["send"] = (server, message) => {
    const index = answering.findIndex((office) => office.server === server);
    return index >= 0 && live(index)(message);
  };
  // A Codex session with nothing typed in it is in no list of its folders, though an invitation can be joined there.
  const openForInvitations = new Map<string, number>();
  const openIn = (server: string, folder: string) => {
    openForInvitations.set(folder, Date.now());
    foldersMayHaveChanged(server);
  };
  const invitations = createInvitations({ hooked: () => pipe?.all() ?? [], send: answerInvitation, projectsOf, openIn });
  const exchangeAs: typeof exchange = (sent) => exchange(sent, { officeTakes: sourcesOfficesTake.takes, isUnpaired: sourcesOfficesTake.isUnpaired });
  // Those its person ended while the office couldn't be reached, before any session can connect: nothing of them is passed on.
  const ends = createEnds({ file: heldEndsPath(claudeDir), appDir, outbox, sessions: sessionsMultiplayer, exchange: exchangeAs, log });
  await ends.resume();
  // Those joined in a session its person has open, where nothing is opened for them.
  const joins = createJoins({ send: answerInvitation, colleagues: colleagueSessions, hooked: (session) => pipe?.hooked(session) ?? null, end: (end) => void ends.end(end).catch((err: Error) => log(`couldn't end ${end.multiplayer} for session ${end.session}: ${err.message}`)), log });
  const answers = { answer: (server: string, { from, ...a }: Parameters<typeof invitations.answer>[1] & { from?: JoiningSession; again?: true }) => (from ? joins.join({ server, multiplayer: a.multiplayer, ...(a.again && { again: true }), ...from }) : invitations.answer(server, a)), stopJoining: joins.stop };
  const multiplayerRequests = createMultiplayerRequests({ appDir, scan: scanText, outbox, sessions: sessionsMultiplayer, ends, invitations: answers, sourceOf, exchange: exchangeAs });
  const pipe: Awaited<ReturnType<typeof createPipeServer>> | null = await createPipeServer({
    claudeDir,
    log,
    // A colleague's session in a multiplayer session is told what it is first of all, from this computer's own record (isoplan-app#530).
    onChange: (session) => (colleagueSessions.tell(session, pipe?.hooked(session)), builderToolsOffered.rehooked(session), codex.rehooked(session) || rehook(session), sharing.rehooked(session), expertCreationSuggestionsOnceStarted?.rehooked(session), expertQuestionsOnceStarted?.rehooked(session), rehookOffers(session), employeeCreationSuggestionsOnceStarted?.rehooked(session), invitations.rehooked(session)),
    // An ack of an expert question's end is the asking module's. A question for a session's lead and
    // the lead's reply (isoplan-app#361), and the lead's message to a session it started (isoplan-app#362),
    // go through the outbox; every other ask goes to the office.
    ask: (request) => {
      const source = pipe?.hooked(request.session)?.source ?? "claude-code";
      return request.ack && expertQuestionsOnceStarted?.holds(request.ack)
        ? expertQuestionsOnceStarted.ack(request.session, request.ack)
        : request.lead || request.reply !== undefined || request.message
          ? outbox.send(request.message ? "message" : request.lead ? "question" : "answer", request.session, () => leadFromMachine({ ...request, appDir, scan: scanText }))
          : askFromMachine({ ...request, source, multiplayer: colleagueSessions.get(request.session) !== null, appDir, scan: scanText, officeTakes: (server) => sourcesOfficesTake.takes(server, source), isUnpaired: sourcesOfficesTake.isUnpaired });
    },
    askExpert: async (request) => expertQuestionsOnceStarted?.ask(request) ?? { text: expertText("EXPERT_RUNNER_UNREACHABLE", { expert: request.expert, id: request.key, words: "Isoplan's runner is still starting; try again in a minute" }), failed: true, code: "EXPERT_RUNNER_UNREACHABLE" },
    // A lead's session for a task (isoplan-app#253): the office decides whether it may.
    startSession: (request) => startSessionFromMachine({ ...request, appDir, scan: scanText }),
    // A session's report of its task (isoplan-app#360): the office decides whether its attempt may still report.
    report: (request) => outbox.send(request.kind ?? "report", request.session, () => reportFromMachine({ ...request, appDir, scan: scanText })),
    conflicts: ({ session, request }) => (codex.has(session) ? codex.conflicts(session, request) : sessionsConflicts.ask(idOf("claude-code", session), request)),
    multiplayer: async (request, keyed) => {
      const told = await multiplayerRequests(request, keyed);
      codex.askedMultiplayer(request.session, request.request, told);
      return told;
    },
    close: (close, remove) => closeFor(close, remove),
    wake: (session, text, gone) => wakeFor(session, text, gone),
    // A call of the employee builder's tools from an ordinary session (isoplan-app#456): to the first office that gives it them, as that session.
    builderTool: async (request) => {
      const server = builderToolsOffered.servers(request.session)[0];
      if (server === undefined) return { text: NO_OFFICE_GIVES_BUILDER_TOOLS, failed: true };
      if (!builderToolsOnceStarted) return { text: builderToolUnreachableText("Isoplan's runner is still starting; try again in a minute"), failed: true };
      const told = await builderToolsOnceStarted.call({ server, session: request.session }, request.tool, request.input);
      return told.isError ? { text: told.text, failed: true } : { text: told.text };
    },
    // Another coding agent's hooks, its footer, its notes, and what its tools ask about its session (isoplan-app#489).
    agentEvent: codex.event,
    agentFooter: codex.footer,
    agentWindow: codex.windowOpen,
    agentNotes: ({ session, thread }) => codex.notesFor(session, thread),
    agentSession: codex.about,
    // The session's notices as it starts (isoplan-app#469): from what the offices already sent.
    notices: (session, cwd) => sharing.notices(session, cwd),
    // The band's Take it (isoplan-app#469): as Accept on the handover's page.
    take: async (session, code) => {
      const r = await takeInSession(session, code);
      return "problem" in r ? { text: r.problem, failed: true } : "notHere" in r ? { text: notConnectedYetText(pipe?.hooked(session)?.source ?? "claude-code"), failed: true } : { text: r.queued ? "Taking the handover once the running turn ends." : "Taking the handover." };
    },
    // The band's Reject (isoplan-app#469): through the office the handover waits in, which tells the person's runners their handovers again.
    reject: (id) => {
      const sent = sharing.reject(id);
      return sent === "sent" ? { text: "Rejecting the handover." } : { text: sent === "unreachable" ? "The handover couldn't be rejected: Isoplan can't reach its office right now. Try again in a moment, or reject it on its page." : "This handover isn't waiting for you any more.", failed: true };
    },
    // The band's settings menu (isoplan-app#513): a change its person picked, which the pipe took only with the session's key, to the office it names, as this machine's person.
    settingsChange: async (request) => {
      const office = answering.find((o) => o.server === request.server);
      if (!office) return { text: "That office isn't set up on this computer any more.", failed: true };
      const pairing = commandPairing({ file: pairingPath(claudeDir), writeLock: pairingWriteLockPath(claudeDir), server: office.server, account: account.id, legacy: !!office.legacy }, log);
      const done = await changeAt(office.server, pairing, request.change, undefined, agentWords(pipe?.hooked(request.session)?.source ?? "claude-code"));
      log(`settings change at ${office.server} (${request.change.op}) from the band of ${request.session}${done.failed ? ` failed: ${done.text}` : ""}`);
      return done;
    },
    // The band's remind-me-later (isoplan-app#469): hidden in every session on this machine until then.
    remindLater: (ids, until) => (sharing.remindLater(ids, until) ? { text: `Isoplan will remind you at ${new Date(until).toLocaleString()}.` } : { text: "These handovers aren't waiting for you any more.", failed: true }),
  }).catch((err: Error) => (log(`the runner couldn't open its pipe for the sessions' hooks modules: ${err.message}`), null));
  codexConnection = (session) => pipe?.hooked(session) ?? null;
  // The menu of a waiting handover or invitation in a new Codex window whose person has a footer of their own (isoplan-app#490).
  const stopWaitingPopups = openWaitingPopups({ codex: () => readCodexRecord(claudeDir), notices: sharing.notices, invitations: invitations.joinableIn, isKnown: (session) => codexSessions.state(session) !== null, config, log });
  // The experts this machine hosts (experts.ts), made once git is; declared here because the first
  // look below runs before that, and must not read a const declared after it. Their trunks are
  // never reported: each one's folder is under expertsDir, or experts/ of a folder clonesFolder has
  // named, which keeps them out from the first look.
  const expertsDir = path.join(isoplanDir, "experts");
  let experts: Experts | null = null;
  // This computer's employees (employees.ts, isoplan-app#341), made once the experts are: their trunks and runs are never reported either.
  const employeesDir = path.join(isoplanDir, "employees");
  let employees: Employees | null = null;
  let jobsStartedByHandOnceStarted: JobsStartedByHand | null = null;
  let employeeCreationSuggestionsOnceStarted: EmployeeCreationSuggestions | null = null;
  const claudeCodeReporting = watchSessions<Hooked>({
    claudeDir,
    io,
    config,
    isOff,
    log,
    patterns: errorPatterns,
    ignored: (id, cwd) => expertIgnored(expertsDir, () => experts, clones.folders)(id, cwd) || employeeIgnored(employeesDir, () => employees, clones.folder)(id, cwd),
    hooked: (id) => pipe?.hooked(id) ?? null,
    removedFile: path.join(isoplanDir, "runner", "removed.json"),
    held: (id, hooks) => {
      sessionLog(claudeDir, id).say("an earlier version's data layer reports this session, so the runner doesn't: its hooks module is told so, and tries again later");
      hooks.send({ type: "superseded", reason: "earlier" });
    },
    report: async ({ sessionId, cwd, notWanted, closed, hooks }) => {
      const said = sessionLog(claudeDir, sessionId);
      said.say(hooks ? `the runner reports this session for its hooks module, in ${cwd}` : `the runner reports this session, in ${cwd}`);
      const titled = (title: string) => void titles.set(sessionId, title);
      // Read as the reporting starts: a colleague's session is recorded before it opens. One copied from it, in
      // Claude Code, is recorded once its transcript says so, and its hooks module told then that it is there to read, too.
      const opened = colleagueSessions.get(sessionId);
      const multiplayerRecord = {
        ...(opened && { colleague: reportedAs(opened) }),
        copied: async (from: readonly string[]) => {
          const copy = await recordCopy(sessionId, from, { colleagues: colleagueSessions, owners: ownerSessions });
          if (copy) colleagueSessions.tell(sessionId, hooks);
          return copy && reportedAs(copy);
        },
        wordsOnlyFor: () => officeOfSession.wordsOnlyFor(sessionId),
        // An office that isn't configured any more gets nothing of it.
        runFrom: () => {
          const from = processRecords().find((r) => r.kind === "driven" && r.session === idOf("claude-code", sessionId))?.driven?.office;
          return answering.find((office) => office.server === from)?.server ?? null;
        },
      };
      // Each pass's areas, and the local model's word on which messages corrected the agent (expert-creation-suggestions.ts).
      const expertCreationSuggestionSignals = {
        areas: (s: Parameters<ExpertCreationSuggestions["seen"]>[0]) => expertCreationSuggestionsOnceStarted?.seen(s),
        corrected: (key: string, text: string, reply: string | null) => expertCreationSuggestionsOnceStarted?.corrected(sessionId, key, text, reply) ?? null,
        // How the session started, for the employee creation suggestions (jobs-started-by-hand.ts).
        // A colleague's session starts with Isoplan's own words, so nobody started it by hand.
        startedByHand: (s: Parameters<JobsStartedByHand["seen"]>[0]) => {
          if (!colleagueSessions.get(sessionId)) void jobsStartedByHandOnceStarted?.seen(s).catch((err: Error) => log(`couldn't count how a session started: ${err.message}`));
        },
      };
      try {
        if (hooks) {
          const multiplayer = hooks.multiplayer ? sessionsMultiplayer.forSession(sessionId, (line) => hooks.send(line)) : undefined;
          // A colleague's session changes nothing, so it has no conflict with anyone.
          const conflicts = hooks.agreesOnConflicts && !opened ? sessionsConflicts.forSession(idOf("claude-code", sessionId), (line) => hooks.send(line)) : undefined;
          return await reportSession({
            sessionId,
            cwd,
            by: "hooks",
            appDir,
            root: hooks.root,
            since: hooks.since,
            env: hooks.env,
            takesMessages: hooks.messages,
            endsTurns: hooks.endsTurns,
            asksExperts: hooks.experts,
            multiplayer,
            conflicts,
            emit: (line) => {
              said.emit(line);
              // What the session may ask is this computer's to rewrite first (expert-rights-on-this-computer.ts).
              if (line.type === "expert-rights") {
                if (expertRightsOnceStarted) expertRightsOnceStarted.tap(sessionId, cwd, line);
                else rightsBeforeStart.push([sessionId, cwd, line]);
                return;
              }
              hooks.send(line);
              pairLinks.sent(sessionId, line, hooks.send);
              if (line.type === "status") {
                builderToolsOffered.status(sessionId, line, inEmployeeBuilderFolder(claudeDir, cwd));
                officeLinkFor(idOf("claude-code", sessionId), line.server, line.state === "connected");
              }
            },
            closed: Promise.race([closed, hooks.closed.then(() => "its hooks module's link to the runner closed")]),
            shared,
            titled,
            ...multiplayerRecord,
            ...expertCreationSuggestionSignals,
          }).finally(() => {
            pairLinks.ended(sessionId, hooks.send);
            multiplayer?.ended();
            conflicts?.ended();
            for (const { server } of answering) officeLinkFor(idOf("claude-code", sessionId), server, false);
          });
        }
        return await reportSession({ sessionId, cwd, by: "runner", appDir, emit: said.emit, closed, notWanted, isOff: () => isOff(cwd), shared, titled, ...multiplayerRecord, ...expertCreationSuggestionSignals });
      } catch (err) {
        said.say(`stopping: something went wrong: ${errorText(err, await errorPatterns().catch(() => null))}`);
        throw err;
      } finally {
        await said.flushed();
      }
    },
  });
  const reporting = joinReporting(claudeCodeReporting, codex.reporting, codex.has);
  rehook = claudeCodeReporting.rehook;

  // Every process it starts is recorded; what an earlier run left that is Isoplan's ends now. Only a
  // worker whose supervisor holds the runner's lock gets here.
  const registry = createRegistry({ file: registryPath(claudeDir), log });
  await registry.restore();
  processRecords = registry.list;
  // The bare ids of the sessions it started with `claude --bg`, which the registry doesn't hold (no
  // process of its own runs them), kept in memory only (status.ts sessionsSeen); and of the takes'
  // first turns closed from the desktop app's menu, each taken out once its failure has read it.
  const background = new Set<string>();
  const closedFromMenu = new Set<string>();
  const binary = () => claudeBinary(claudeDir, process.env, process.platform, os.homedir());
  const answerer = answererBySource({
    "claude-code": createClaudeAnswerer({
      claudeDir,
      binary,
      model: async () => (await settings()).claudeModel,
      config,
      track: registry.track,
    }),
    codex: createCodexAnswerer({
      codex: () => readCodexRecord(claudeDir),
      lead: codexSessions.lead,
      model: codexSessions.model,
      prompt: () => fs.readFile(path.join(appDir, "prompts", "instructions-codex.md"), "utf8"),
      track: registry.track,
    }),
  });
  // A session started from the floor is named from its first instruction (naming.ts).
  const namer = createNamer({ binary, settings, system: () => fs.readFile(path.join(appDir, "prompts", "naming.md"), "utf8"), log });
  // An expert creation suggestion's draft and the correction check, local model calls as naming is (expert-creation-suggestion-model-calls.ts).
  const expertCreationSuggestionModelCalls = createExpertCreationSuggestionModelCalls({ binary, prompt: (name) => fs.readFile(path.join(appDir, "prompts", name), "utf8"), log });
  let driver: Driver | null = null;
  // However the worker ends, its forks, naming calls, expert creation suggestions' model calls and driven sessions end with it.
  process.on("exit", () => {
    answerer.close();
    namer.close();
    expertCreationSuggestionModelCalls.close();
    watchForksOnceStarted?.answerer.close();
    expertCreationSuggestionsOnceStarted?.close();
    driver?.close();
    experts?.close();
    employees?.close();
  });
  // Ready once the expert files and their states are read; checkouts and groundings go on in the background.
  const hosted = createExperts({
    expertsDir,
    instancesDir: path.join(isoplanDir, "expert-instances"),
    clonesFolder: clones.folder,
    clonesFolders: clones.folders,
    logsDir: path.join(isoplanDir, "logs"),
    projectsDir: path.join(claudeDir, "projects"),
    appDir,
    binary,
    settings,
    scan: scanText,
    git,
    gitTimeoutMs: gitMs,
    track: registry.track,
    log,
  });
  experts = hosted;
  await hosted.start();
  // A git failure is told by its kind; git's own words stay in the log.
  const told = (err: unknown) => {
    if (!(err instanceof HandoffGitError)) throw err;
    log(`handoff git: ${err.detail}`);
    return new PushFailed(gitFailed(err));
  };
  // Orca's CLI, as the runner starts: the office offers a take into Orca only where it is.
  const orca = () => findOrca(process.env, process.platform, os.homedir());
  const hasOrca = (await orca()) !== null;
  const takeOrca = async () => {
    const bin = await orca();
    return bin ? orcaRunner(bin, forkEnv(process.env)) : null;
  };
  // The office offers a take into the Claude app only while this machine can do one (take.ts
  // desktopProblem): Claude Code for the terminal new enough, signed in with a subscription, on a Mac
  // or Windows x64. Checked as the runner starts and every hour after; each link says it in its hello
  // as it opens.
  let hasDesktop = false;
  const checkDesktop = async () => {
    const bin = await claudeBinary(claudeDir, process.env, process.platform, os.homedir());
    hasDesktop = !!bin && (await desktopProblem(bin, forkEnv(process.env), process.platform, process.arch, os.hostname())) === null;
  };
  await checkDesktop().catch((err: Error) => log(`couldn't check whether the Claude app can take handoffs here: ${err.message}`));
  // Claude Code for the terminal here (claude-setup.ts): each hello says it, and every office is told
  // when the hourly check, an install or a sign-in from the floor finds it changed.
  const claude = createClaudeSetup({ binary, send: (message) => driver?.say(message), scan: scanText, log, cwd: os.homedir(), env: forkEnv(process.env) });
  await claude.check().catch((err: Error) => log(`couldn't check for Claude Code here: ${err.message}`));
  setInterval(() => void checkDesktop().then(() => claude.check()).catch(() => {}), DESKTOP_CHECK_MS).unref();
  // A GitHub repo's current name, asked for before a remote first seen is used (remote-names.ts).
  const names = askingRemoteNames(claudeDir);
  // Where a folder sits in git is looked up again once older than config.json's gitCacheSeconds, as a session's data layer does.
  const gitCacheMs = first.gitCacheSeconds * 1000;
  const homeIo = machineHomeIo(first.workspaceRepos, names, os.hostname(), false, gitCacheMs);
  // For experts alone, a git that can't read a repo's remote rejects rather than making it a local
  // project: what each office was last told of them stands (expert-record-link.ts).
  const expertHomeIo = machineHomeIo(first.workspaceRepos, names, os.hostname(), true, gitCacheMs);
  const ledger = await openLedger(path.join(isoplanDir, "runner", "ledger.json"));
  // What each brief's prepare found, by handoff, for its push and any push anyway after it.
  const preparedFor = new Map<string, Prepared>();
  // One fork cap for the machine, whichever office asks.
  const forks = createForkSlots();
  // The quiet check of what a colleague's session heard (multiplayer/watch.ts) forks it as a question's answer does, with a model of its own.
  watchForksOnceStarted = {
    answerer: createClaudeAnswerer({ claudeDir, binary, model: async () => { const { multiplayer, claudeModel } = await settings(); return multiplayer.model ?? claudeModel; }, config, track: registry.track }),
    slots: forks,
  };
  let send = (_index: number): Parameters<typeof createRunner>[0]["send"] => () => {};
  let live = (_index: number) => (_message: LiveMessage): boolean => false;
  const isDir = (p: string) => fs.stat(p).then((s) => s.isDirectory(), () => false);
  const drives: DriveOffice[] = [];
  // Each office's list of this computer's repos (repo-folders.ts), with branches or without.
  const repoLists: ((withBranches: boolean) => Promise<Awaited<ReturnType<typeof repoFolders>>>)[] = [];
  // What each transcript says its folder is, read once, for every office's list of folders.
  const transcriptFolders = new Map<string, string>();
  // Each repo's main checkout, remembered for its worktrees, and the branches on its remote (#84), for every office's list.
  const checkouts = createCheckouts({ file: path.join(isoplanDir, "runner", "checkouts.json"), resolve: (dir) => homeIo.resolve(dir), isDir });
  const remoteBranches = createRemoteBranches({ run: git, timeoutMs: gitMs, refreshMs: async () => (await settings()).branchRefreshMinutes * 60000, log });

  // The runner answering what one office asks, for that office alone; it outlives its office's link.
  const runnerFor = (office: Office, index: number) => {
    const { server } = office;
    const { pairing, approved } = shared(office, first);
    // The repos a handoff from the lead's folder may hand over: the office's alone (#91).
    const takes = async () => {
      await approved.refresh();
      return takesFrom(homeIo, approved.repos());
    };
    // The repo the office takes that a folder still there is in, as a session there would report it.
    const home = async (folder: string) => {
      if (!(await isDir(folder))) return null;
      await approved.refresh();
      return (await approvedHome(folder, homeIo, approved.repos()))?.id.toLowerCase() ?? null;
    };
    // A session driven from the floor opens in the folder Claude Code's own transcript of a room
    // session on this machine names, still there and in a repo the office takes; or in one of the
    // folders the runner listed for a new room (#67): never a path the server sent unchecked.
    const foldersLeftOut = new Set<string>();
    const expertCreationSuggestionFoldersLeftOut = new Set<string>();
    // The repos of the folders Claude Code sessions here ran in, within cloneSearchDays, gone or not,
    // and those of the sessions driven from here; with their remotes' branches, or without, for an
    // expert creation suggestion, which needs only the checkout.
    const listRepos = async (withBranches: boolean) => {
      const since = Date.now() - (await settings()).cloneSearchDays * 86400000;
      const seen = await sessionFolders(io, path.join(claudeDir, "projects"), since, transcriptFolders, { gone: true });
      for (const r of registry.list()) if (r.kind === "driven" && r.folder) seen.push({ folder: r.folder, at: Date.parse(r.lastActivity) || 0 });
      for (const s of codexSessions.folders()) if (s.at >= since) seen.push({ folder: s.cwd, at: s.at });
      for (const [folder, at] of openForInvitations) seen.push({ folder, at });
      // Never one of Isoplan's own folders, such as an expert trunk's: not one a person worked in here.
      const repos = await repoFolders(seen, {
        claudeDir,
        clonesFolders: clones.folders,
        checkout: checkouts.of,
        home,
        // Only a git checkout of a repo with a remote has branches to offer: not a folder above several repos.
        branches: async (checkout, project) => (withBranches && !project.startsWith("local:") && (await homeIo.resolve(checkout)) ? remoteBranches(checkout) : null),
        scan: scanText,
        log,
        leftOut: withBranches ? foldersLeftOut : expertCreationSuggestionFoldersLeftOut,
      });
      await checkouts.keep(seen.map((s) => s.folder)).catch((err: Error) => log(`couldn't save which checkout each worktree belongs to: ${err.message}`));
      return repos;
    };
    repoLists[index] = listRepos;
    drives[index] = {
      server,
      send: (message) => live(index)(message),
      folder: async (roomSessions) => {
        for (const session of roomSessions) {
          const lead = await answerer.lead(session);
          if (!lead || !(await isDir(lead.cwd))) continue;
          await approved.refresh();
          if ((await approvedHome(lead.cwd, homeIo, approved.repos())) !== null) return lead.cwd;
        }
        return null;
      },
      repoFolders: () => listRepos(true),
      home,
      branchFolder: async (folder, branch) => branchFolder(git, folder, branch, await gitMs()),
      taskFolder: async (folder, branch) => taskFolder(git, folder, branch, await gitMs()),
    };
    const runner = createRunner({
      answerer,
      ledger,
      forks,
      settings,
      prompts: () => loadPrompts(path.join(appDir, "prompts")),
      scan: scanText,
      send: (message) => send(index)(message),
      log,
      isDir,
      // Only the rooms the data layer would report: inside the askable window, and not held off, as
      // the runner holds a session off when the server doesn't want its project (or git can't place
      // its folder) (reporting.ts). And only in a repo the office takes (#91), as the data layer
      // would report it. Never an expert's trunk, which isn't reported at all. Of a session in a
      // multiplayer session, only that one's office may have what it says (multiplayer/office-of-session.ts).
      isReported: (session, lead) =>
        isReportedSession(session, lead, {
          heldOff: (id) => reporting.heldOff(id),
          isIsoplans: (id) => hosted.isExpertSession(id) || !!employees?.isEmployeeSession(id),
          mayAsk: (id) => officeOfSession.mayAsk(id, server),
          askableUntil: (id, days) => sharing.askableUntil(id, days),
          config: () => config().catch(() => first),
          isTaken: async (cwd) => {
            await approved.refresh();
            return (await approvedHome(cwd, homeIo, approved.repos())) !== null;
          },
        }),
      // The handoff (#48): the brief names the untracked files, then the branch is pushed, both from
      // the lead's folder, in the background, with no prompts and under gitTimeoutSeconds.
      prepareBrief: async (lead, handoff) => {
        const ready = await prepare(git, lead.cwd, await gitMs(), (await settings()).repoSearchDepth, undefined, await takes()).catch((err) => Promise.reject(told(err)));
        // The repos the office doesn't take are named only here, never in the brief.
        if (ready.notInOffice.length) log(`handoff ${handoff}: left out, not in the office: ${ready.notInOffice.join(", ")}`);
        // The push hands over the repos the brief's note names (#56).
        preparedFor.set(handoff, ready);
        if (preparedFor.size > MAX_PREPARED) preparedFor.delete(preparedFor.keys().next().value!);
        const { from, files, repos, left } = ready;
        return { files, note: handoffNote({ branch: handoffBranch(handoff), from, files, at: new Date(), repos, left }) };
      },
      push: async (_session, lead, handoff, pushAnyway) => {
        const pushed = await pushHandoff(git, lead.cwd, handoff, await gitMs(), { scan: scanText, depth: (await settings()).repoSearchDepth, prepared: preparedFor.get(handoff), takes: await takes(), names, ...(pushAnyway ? { pushAnyway } : {}) }).catch((err) => Promise.reject(told(err)));
        if ("held" in pushed) return pushed;
        void usage.handover("sent", handoff);
        return pushed.repos;
      },
      // The session it opens asks the room in this office (handoff/taken-office.ts).
      take: async (message, dropped) => {
        const taken = await takeHandoff(message, {
          dropped,
          run: git,
          io,
          claudeDir,
          machine: os.hostname(),
          platform: process.platform,
          env: process.env,
          settings,
          claude: binary,
          claudeJson,
          scan: scanText,
          log,
          orca: takeOrca,
          driven: { problem: (by) => driver!.takeProblem(by), prepare: (take) => driver!.prepareTake(server, take) },
          track: registry.track,
          background: (id) => background.add(id),
          closed: (id) => closedFromMenu.delete(id),
          names,
        });
        if (taken.session) await recordTakenOffice(claudeDir, taken.session, server).catch(() => {});
        if (taken.session) void usage.handover("taken", message.handoff.id);
        return taken;
      },
      // A driven take's session opens once its `taken` has been handed to the link, which sends it now
      // or after the next hello. One that won't open (dropped, given up, or failed) frees its place.
      onTaken: (message, taken, opens) => {
        if (message.mode === "driven" && message.session) driver!.taken(message.session, opens && !!taken?.session);
      },
      // Focus this session: the handoff's session, which a take into Orca opened, to the front in Orca.
      focus: (handoff) => focusHandoff(handoff, { claudeDir, platform: process.platform, orca: takeOrca, log }),
      takeInSession,
    });
    return { pairing, runner };
  };
  const answerers = answering.map(runnerFor);
  // One for hidden starts, experts created from suggestions and instances set up from records alike, so one project is never cloned twice at once.
  const isoplanClone = createIsoplanClones({ git, claudeDir, clonesFolder: clones.folder, clonesFolders: clones.folders, timeoutMs: gitMs, log });
  const indexOf = (server: string) => answering.findIndex((o) => o.server === server);
  // This computer's checkout of a project, as New session finds one for the office (repo-folders.ts).
  const checkoutFor = async (index: number, project: { id: string }) => (repoLists[index] ? (await repoLists[index](false)).find((r) => r.project === project.id.toLowerCase())?.folders[0] ?? null : null);
  // The project an office takes that a folder is in, with that office's approved list.
  const projectFor = async (server: string, folder: string) => {
    const index = indexOf(server);
    if (index < 0) return null;
    const { approved } = shared(answering[index]!, first);
    await approved.refresh();
    return approvedHome(folder, expertHomeIo, approved.repos());
  };
  // This computer's instances of experts (expert-instance.ts), each office's record link, what each office last said, and the set-up offers.
  const expertRecordsPerOffice = createExpertRecordsPerOffice({ file: expertRecordsPerOfficePath(isoplanDir), keptHours: async () => (await settings()).expertInstances.questionsKeptHours, log });
  await expertRecordsPerOffice.load();
  const instances = createExpertInstances({
    experts: hosted,
    isoplanDir,
    scan: scanText,
    log,
    checkoutOf: (server, project) => checkoutFor(indexOf(server), project),
    clone: (url, project) => isoplanClone({ url }, project),
  });
  await instances.start();
  const recordLinks = new Map<string, ExpertRecordLink>();
  // What instances learn and employees' jobs, checked for secrets and personal data before they leave, the patterns read again each time.
  const checkBeforeItLeaves = createCheckBeforeItLeaves({
    secretPatterns: () => loadPatterns(path.join(appDir, "secret-patterns.json"), path.join(isoplanDir, "secret-patterns.json"), log),
    personalDataPatterns: () => loadPatterns(path.join(appDir, "personal-data-patterns.json"), path.join(isoplanDir, "personal-data-patterns.json"), log),
  });

  // This computer's employees (isoplan-app#341): Isoplan's two tools served here on 127.0.0.1, the
  // job files and their runs (employees.ts), and each one's tie to its record on one office.
  const employeeTools = createEmployeeTools({ log });
  await employeeTools.start();
  const servers = answering.map((office) => office.server);
  // Set below, once the asking module is made: a run's question to one of its job's experts.
  let askForARun: ((r: Parameters<ExpertQuestionsAskedHere["askForAnEmployeeRun"]>[0]) => ReturnType<ExpertQuestionsAskedHere["askForAnEmployeeRun"]>) | null = null;
  const expertHasKey = (key: string) => hosted.running(key) !== null || [hosted.expertFilePath(key), hosted.instanceFilePath(key)].some((p) => fsSync.existsSync(p));
  const employeesOnThisComputer = createEmployees({
    employeesDir,
    clonesFolder: clones.folder,
    logsDir: path.join(isoplanDir, "logs"),
    projectsDir: path.join(claudeDir, "projects"),
    appDir,
    binary,
    settings,
    scan: scanText,
    git,
    gitTimeoutMs: gitMs,
    tools: employeeTools,
    account,
    expertHasKey,
    // The subjects of the job's experts, as this computer's instances of them have them.
    expertsOf: (key) => (employeesOnThisComputer.get(key)?.file?.job.experts ?? []).map((k) => ({ key: k, subject: hosted.running(k)?.file.subject ?? "not set up on this computer yet" })),
    ask: async (key, run, expert, question, deadline) => {
      const server = employeeTies.serverOf(key);
      if (!server || !askForARun) return { text: `Expert ${expert}: Isoplan's runner can't ask it now. Carry on without it.` };
      const waitMs = Math.min((await settings()).employees.expertAnswerWaitMinutes * 60000, deadline - Date.now() - 120000);
      return askForARun({ employee: key, server, run, expert, question, waitMs });
    },
    teach: async (expert, corrections) => (await hosted.running(expert)?.expert.learnFromCorrections(corrections)) ?? "waiting",
    track: registry.track,
    log,
  });
  employees = employeesOnThisComputer;
  await employeesOnThisComputer.start();
  const employeeTies = createEmployeeTies({
    employees: employeesOnThisComputer,
    servers,
    account,
    saysEmployees: (server) => recordLinks.get(server)?.directory()?.employees === true,
    projectOn: (server, folder) => projectFor(server, folder).catch(() => undefined),
    check: checkBeforeItLeaves,
    settings,
    isoplanDir,
    log,
  });
  await employeeTies.start();
  const offers = createExpertInstanceSetUpOffers({
    file: path.join(isoplanDir, "runner", "expert-instance-set-up-offers.json"),
    setUpWithoutAsking: async () => (await settings()).expertInstances.setUpWithoutAsking,
    setUp: (server, entry) => void instances.setUp(server, entry).catch((err: Error) => log(`expert ${entry.key}: couldn't set it up: ${err.message}`)),
    send: (server, m) => recordLinks.get(server)?.sendNow(m) ?? false,
    hooked: (session) => pipe?.hooked(session) ?? null,
    hasInstance: (server, key, expertRecordId) => {
      const found = instances.lookUp(server, key, null);
      return !!found && found.kind !== "set-up-failed" && found.expertRecordId === expertRecordId;
    },
    log,
  });
  await offers.start();
  instances.onChange(() => offers.instancesChanged());
  rehookOffers = (session) => offers.rehooked(session);
  answering.forEach((office, index) => {
    const link = createExpertRecordLink({
      server: office.server,
      account,
      experts: hosted,
      instances,
      store: expertRecordsPerOffice,
      offerEnded: (server, m) => offers.ended(server, m),
      approved: shared(office, first).approved,
      home: (folder, repos) => approvedHome(folder, expertHomeIo, repos),
      scan: scanText,
      log,
      send: (m) => live(index)(m),
      checkMs: first.approvedRefreshMinutes * 60000,
      employeeTies,
      onEmployeesChange: (listener) => employeesOnThisComputer.onChange(() => listener()),
    });
    link.onDirectory(() => offers.afterDirectory(office.server));
    recordLinks.set(office.server, link);
  });
  // What instances learn, and what employees learn from their owners' corrections, over each office's link.
  const learnedLinks = new Map<string, WhatWasLearnedLink>();
  answering.forEach((office, index) => {
    const recordLink = recordLinks.get(office.server)!;
    const link = createWhatWasLearnedLink({
      server: office.server,
      recordLink,
      ...whatWasLearnedOfExpertsAndEmployees({ instances, experts: hosted, employees: employeesOnThisComputer, employeeTies }),
      check: checkBeforeItLeaves,
      send: (m) => live(index)(m),
      log,
      checkMs: first.approvedRefreshMinutes * 60000,
    });
    recordLink.onWhatWasLearned((m) => link.take(m));
    learnedLinks.set(office.server, link);
  });
  hosted.bindWhatWasLearned((key) => ({
    tied: () => instances.tiedRecordsOf(key),
    held: (server) => instances.heldOn(server, key)?.record?.expertRecordId,
    servers: answering.map((office) => office.server),
    catchUp: (server, expertRecordId) => learnedLinks.get(server)?.catchUp(expertRecordId) ?? "cannot",
    waiting: () => learnedLinks.forEach((l) => l.sendWaiting()),
  }));
  instances.onChange(() => hosted.tiesMayHaveChanged());
  bindWhatEmployeesLearned(employeesOnThisComputer, employeeTies, servers, learnedLinks);
  const expertRights = createExpertRightsOnThisComputer({
    instances,
    store: expertRecordsPerOffice,
    person: () => account.name,
    projectOf: projectFor,
    send: (session, line) => {
      const hooks = pipe?.hooked(session);
      if (!hooks) return;
      hooks.send(line);
      pairLinks.sent(session, line, hooks.send);
    },
    log,
  });
  expertRightsOnceStarted = expertRights;
  for (const tap of rightsBeforeStart.splice(0)) expertRights.tap(...tap);
  const expertQuestions = createExpertQuestionsAskedHere({
    file: path.join(isoplanDir, "runner", "expert-questions-asked-here.json"),
    claudeDir,
    config,
    settings,
    links: recordLinks,
    instances,
    offers,
    rights: (session, server) => expertRights.rights(session, server),
    hooked: (session) => pipe?.hooked(session) ?? null,
    log,
  });
  await expertQuestions.start();
  expertQuestionsOnceStarted = expertQuestions;
  askForARun = (r) => expertQuestions.askForAnEmployeeRun(r);

  // Each office's employee link (employee-link.ts): runs, drafts and decisions, what happens after approval, employee creation suggestions, and making one from the floor.
  const employeeLinks = new Map<string, EmployeeLink>();
  answering.forEach((office, index) => {
    employeeLinks.set(office.server, createEmployeeLink({ server: office.server, recordLink: recordLinks.get(office.server)!, employees: employeesOnThisComputer, ties: employeeTies, send: (m) => live(index)(m), log, checkMs: first.approvedRefreshMinutes * 60000 }));
  });
  // The office an employee of a project would be published to: the first in config.json's order that takes employees and the project.
  const officeFor = async (project: string, cwd: string) => {
    for (const server of servers) {
      if (recordLinks.get(server)?.directory()?.employees !== true) continue;
      const home = await projectFor(server, cwd).catch(() => null);
      if (home && home.id.toLowerCase() === project && !project.startsWith("local:")) return { server, project: home };
    }
    return null;
  };
  // The builder-made employees (builder-employees.ts), made below; looked up when a suggestion is weighed.
  let builderEmployeesOnceStarted: BuilderEmployees | null = null;
  const employeeCreationSuggestions = createEmployeeCreationSuggestions({
    file: path.join(isoplanDir, "runner", "employee-creation-suggestions.json"),
    settings: async () => (await settings()).employees,
    officeFor,
    send: (server, m) => employeeLinks.get(server)?.sendNow(m) ?? false,
    // An employee here whose job names the skill the job was started with does it already: made with the card or in the builder.
    anEmployeeHereDoesIt: (startedWith) =>
      employeesOnThisComputer.all().some((e) => !!e.file && employeeDoesIt(e.file.job, startedWith)) || (builderEmployeesOnceStarted?.all().some((e) => employeeDoesIt(e.file.job, startedWith)) ?? false),
    hooked: (session) => pipe?.hooked(session) ?? null,
    log,
  });
  await employeeCreationSuggestions.load();
  employeeCreationSuggestionsOnceStarted = employeeCreationSuggestions;
  const jobsStartedByHand = createJobsStartedByHand({
    file: path.join(isoplanDir, "runner", "jobs-started-by-hand.json"),
    claudeDir,
    settings: async () => (await settings()).employees,
    helperPrompts: async () => (await config()).helperPrompts,
    onRhythm: (startedWith, rhythm, starts) => void employeeCreationSuggestions.rhythm(startedWith, rhythm, starts).catch((err: Error) => log(`couldn't suggest making an employee: ${err.message}`)),
    log,
  });
  await jobsStartedByHand.load();
  jobsStartedByHandOnceStarted = jobsStartedByHand;
  const makeAnEmployee = createMakeAnEmployee({
    account,
    employees: employeesOnThisComputer,
    ties: employeeTies,
    env: process.env,
    expertHasKey,
    checkoutOf: (server, project) => checkoutFor(indexOf(server), project),
    clone: (url, project) => isoplanClone({ url }, project),
    expertEntry: (server, key) => recordLinks.get(server)?.directory()?.experts.find((e) => e.key === key && !e.employee) ?? null,
    hasInstance: (server, key) => {
      const found = instances.lookUp(server, key, null);
      return !!found && found.kind !== "set-up-failed";
    },
    setUpExpert: (server, entry) => void instances.setUp(server, entry).catch((err: Error) => log(`expert ${entry.key}: couldn't set it up: ${err.message}`)),
    expertSetUpDone: (server, key) => {
      const found = instances.lookUp(server, key, null);
      return found?.kind !== "setting-up" && (found?.kind !== "running" || found.running.expert.hosted().state !== "starting");
    },
    waitMinutes: async () => (await settings()).employees.makingWaitMinutes,
    check: checkBeforeItLeaves,
    scan: scanText,
    log,
  });
  for (const [server, link] of employeeLinks) {
    link.handle({
      suggestionEnded: (m) => employeeCreationSuggestions.ended(server, m),
      suggestionJobWanted: (m) => employeeCreationSuggestions.jobWanted(server, m),
      make: (m) => void makeAnEmployee.take(server, m, (x) => link.sendNow(x)).catch((err: Error) => log(`couldn't make an employee: ${err.message}`)),
      opened: () => (employeeCreationSuggestions.opened(server), makeAnEmployee.opened(server, (x) => link.sendNow(x))),
    });
  }
  // This computer's builder-made employees (builder-employees.ts, isoplan-app#450): their jobs written from each office's saves, over that office's own link.
  // The tools connected on this computer (connected-tools-here.ts): read once an office that takes builder-made employees links.
  const connectedTools = createConnectedToolsHere({
    binary,
    env: process.env,
    claudeDir,
    claudeConfigFile: claudeJson,
    folder: path.join(isoplanDir, "runner", "connected-tools"),
    scan: scanText,
    timeoutMs: async () => (await settings()).employees.connectedToolsTimeoutSeconds * 1000,
    lookMs: (await settings()).employees.connectedToolsLookSeconds * 1000,
    log,
  });
  const builderEmployees = createBuilderEmployees({
    employeesDir,
    expertHasKey,
    cardMadeHasKey: (key) => employeesOnThisComputer.get(key) !== null,
    connectedTools: () => connectedTools.settled(),
    scan: scanText,
    log,
  });
  await builderEmployees.start();
  builderEmployeesOnceStarted = builderEmployees;
  const builderEmployeeLinks = new Map<string, BuilderEmployeeLink>();
  // Their trunks, schedules and runs (builder-employee-runs.ts): what the runner stopped during resumes or ends now.
  const builderEmployeeRuns = createBuilderEmployeeRuns({
    employees: builderEmployees,
    employeesDir,
    logsDir: path.join(isoplanDir, "logs"),
    projectsDir: path.join(claudeDir, "projects"),
    appDir,
    binary,
    settings,
    git,
    gitTimeoutMs: gitMs,
    checkoutOf: (server, repo) => checkoutFor(indexOf(server), { id: repo }),
    tools: employeeTools,
    account: account.id,
    expertSubject: (expert) => hosted.running(expert)?.file.subject ?? "not set up on this computer yet",
    ask: async (server, key, run, expert, question, deadline) => {
      if (!askForARun) return `Expert ${expert}: Isoplan's runner can't ask it now. Carry on without it.`;
      const waitMs = Math.min((await settings()).employees.expertAnswerWaitMinutes * 60000, deadline - Date.now() - 120000);
      return (await askForARun({ employee: key, server, run, expert, question, waitMs })).text;
    },
    connectedTools: () => connectedTools.current(),
    send: (server, m) => builderEmployeeLinks.get(server)?.sendNow(m) ?? false,
    scan: scanText,
    check: checkBeforeItLeaves,
    track: registry.track,
    log,
  });
  await builderEmployeeRuns.start();
  // An employee builder's agent's tools (builder-tools.ts, isoplan-app#456): its asks go to an office over that office's own link.
  const builderTools = createBuilderTools({
    send: (server, m) => builderEmployeeLinks.get(server)?.sendNow(m) ?? false,
    scan: scanText,
    check: checkBeforeItLeaves,
    waitSeconds: async () => (await settings()).employees.builderToolWaitSeconds,
    log,
  });
  // An employee builder's sessions (builder-session.ts, isoplan-app#456), started by the driver below, each in its employee's builder folder;
  // one from an employee creation suggestion's click (isoplan-app#458) with what that suggestion saw.
  const builderSessions = createBuilderSessions({
    claudeDir,
    file: path.join(isoplanDir, "runner", "employee-creation-suggestion-builds.json"),
    machine: os.hostname(),
    account,
    ask: builderTools.ask,
    driver: { startBuilder: (...start) => driver?.startBuilder(...start), builderSessionsOf: (server) => driver?.builderSessionsOf(server) ?? [] },
    model: async () => (await settings()).employees.builderModel,
    prompt: async (values) => fill(await fs.readFile(path.join(appDir, "prompts", "employee-builder-session.md"), "utf8"), values).trim(),
    suggestion: (id) => employeeCreationSuggestions.get(id),
    promptFromSuggestion: async (values) => fill(await fs.readFile(path.join(appDir, "prompts", "employee-builder-from-suggestion.md"), "utf8"), values).trim(),
    send: (server, m) => builderEmployeeLinks.get(server)?.sendNow(m) ?? false,
    log,
  });
  await builderSessions.load();
  answering.forEach((office, index) => {
    builderEmployeeLinks.set(office.server, createBuilderEmployeeLink({ server: office.server, recordLink: recordLinks.get(office.server)!, employees: builderEmployees, defaults: async () => computerJobDefaultsOf((await settings()).employees), connectedTools, reviews: builderEmployeeRuns.reviews, runs: builderEmployeeRuns, records: builderEmployeeRuns.records, storage: builderEmployeeRuns.storage, builderTools, builderSessions, send: (m) => live(index)(m), log, checkMs: first.approvedRefreshMinutes * 60000 }));
    recordLinks.get(office.server)!.onDirectory(() => builderToolsOffered.changed());
  });
  builderFamilyCarried = (server) => builderEmployeeLinks.get(server)?.open() ?? false;
  builderToolsOnceStarted = builderTools;
  builderToolsOffered.changed();
  const drive: Driver = createDriver({
    claudeDir,
    account,
    // A session for a lead's task starts with the brief prompts/task-session.md gives it (isoplan-app#253).
    taskBrief: async (values) => fill(await fs.readFile(path.join(appDir, "prompts", "task-session.md"), "utf8"), values).trim(),
    startsForTask: taskSessions.starts,
    // A colleague's session in a multiplayer session (isoplan-app#530): recorded here, then given its brief.
    colleague: createColleagueStarts({
      sessions: colleagueSessions,
      run: git,
      dir: (session) => startDir(claudeDir, session),
      model: async () => (await settings()).multiplayer,
      template: () => fs.readFile(path.join(appDir, "prompts", "multiplayer-colleague.md"), "utf8"),
      timeoutMs: gitMs,
    }),
    // An employee builder's session's tools, for each of its processes: each call goes to the office it started from (isoplan-app#456).
    // It runs as Isoplan's builder expert, with its own system prompt in place of Claude Code's.
    builderSystemPrompt: path.join(appDir, "prompts", "employee-builder-system.md"),
    builderMcp: ({ server, employee, session }) => builderMcpFor(path.join(claudeDir, "isoplan", "employee-builder", "mcp"), employeeTools, employee, (name, input) => builderTools.call({ server, session, employee }, name, input)),
    offices: drives,
    registry,
    binary,
    settings,
    scan: scanText,
    log,
    namer,
    drivenByPerson: (session) => void usage.driven(session),
    // Kept on disk, so it isn't reported again after a runner restart either; it is once its
    // transcript is written again (resumed in a terminal, say), or its hooks module connects.
    removed: (session) => reporting.end(bareId(session), REMOVED, true),
    endStrays: (session, folder) => endStrays(session, folder, { log }),
    projectOf: async (folder) => (await homeIo.projectOf(await homeIo.resolve(folder), folder)).id,
    isoplanClone,
    // A start that opens outside the floor (#85), as a take opens its session.
    elsewhere: (start, bin) =>
      startWhere(start, bin, {
        run: git,
        claudeDir,
        claudeJson,
        platform: process.platform,
        env: process.env,
        log,
        machine: os.hostname(),
        settings,
        orca: takeOrca,
        branchFolder: async (folder, branch) => branchFolder(git, folder, branch, await gitMs()),
        orcaFolder: async (orca, folder, branch) => orcaBranchFolder(orca, git, folder, branch, await gitMs()),
        track: registry.track,
        background: (id) => background.add(id),
        closed: (id) => closedFromMenu.delete(id),
      }),
    // An install or sign-in ends with the Claude app's check again, for the next hello.
    setup: (m) => {
      claude.take(m);
      void claude.settled().then(checkDesktop).catch(() => {});
    },
  });
  driver = drive;
  wakeFor = (session, text, gone) => drive.wake(idOf("claude-code", session), text, gone);
  officeLinkFor = drive.officeLink;
  multiplayerLiveFor = drive.multiplayerLive;
  foldersMayHaveChanged = drive.foldersMayHaveChanged;

  // The desktop app's Close of a headless session (status.ts sessionsSeen names it): a driven one by
  // its session, a fork or a take's first turn by its process, only while the registry records it.
  // A driven one is ended as the floor's stop ends it, and with `remove` removed as well (#129).
  closeFor = async (close, remove) => {
    if (close.startsWith("pid:")) {
      // A take's first turn that ends now says why to the office (handoff/take.ts).
      const record = await closeProcess(close, registry.list(), { kill: killPid, alive, waitMs: (await settings()).drivenCloseSeconds * 1000, closing: closedFromMenu });
      if (!record) return false;
      log(`closed the ${record.kind} process ${record.pid} of ${record.session} from the desktop app's menu`);
      if (record.kind === "desktop-read") await reporting.end(bareId(record.session), CLOSED_FROM_MENU);
      return true;
    }
    return drive.end(close, remove);
  };
  // The sessions, for the desktop app's menu.
  // Until the settings can first be read, it looks again as the app does (LOCK_REFRESH_MS).
  let listMs = LOCK_REFRESH_MS;
  const listSessions = async () => {
    try {
      status.sessions(sessionsSeen(reporting.sessions(), registry.list(), background, titles));
      listMs = (await settings()).trayRefreshSeconds * 1000;
    } catch (err) {
      log(`couldn't list the sessions for the desktop app's menu: ${String((err as Error)?.message ?? err)}`);
    } finally {
      setTimeout(() => void listSessions(), listMs).unref();
    }
  };
  await listSessions();

  // Expert creation suggestions, to each office over its own link (expert-creation-suggestions.ts), read from expert-creation-suggestions.json before any link opens.
  const expertCreationSuggestions = createExpertCreationSuggestions({
    isoplanDir,
    settings,
    offices: answering.map((office, index) => ({ server: office.server, label: office.label, send: (m) => live(index)(m) })),
    account,
    scan: scanText,
    draft: (input, t) => expertCreationSuggestionModelCalls.draft(input, t),
    corrects: (text, reply, t) => expertCreationSuggestionModelCalls.corrects(text, reply, t),
    experts: () => hosted.hosted(),
    projectOf: async (folder) => (await homeIo.projectOf(await homeIo.resolve(folder), folder)).id.toLowerCase(),
    checkout: checkoutFor,
    // With none, Isoplan's own hidden clone, as a hidden start makes it.
    clone: (url, project) => isoplanClone({ url }, project),
    hooked: (bare) => pipe?.hooked(bare) ?? null,
    log,
  });
  await expertCreationSuggestions.start();
  expertCreationSuggestionsOnceStarted = expertCreationSuggestions;

  const profileOffer = createProfileOfferToTheFloor({ folder: profileDir(claudeDir), offices: answering.length, settings: config, send: (index, message) => live(index)(message), log });
  const links = answerOffices<Office, ReplyMessage | RefusalMessage | TakenMessage, LiveMessage>({
    offices: answering,
    name: (office) => office.server,
    open: (office, said) => {
      const { pairing, runner } = answerers[answering.indexOf(office)]!;
      const records = recordLinks.get(office.server)!;
      const learned = learnedLinks.get(office.server)!;
      const employeeLink = employeeLinks.get(office.server)!;
      const builderEmployeeLink = builderEmployeeLinks.get(office.server)!;
      log(`the runner's worker ${process.pid} is answering for this machine through ${office.server}`);
      status.opening(office.server);
      const claudeAtOpen = claude.state();
      return createLink({
        url: office.server,
        emit: emitFor(office),
        pairing,
        onMessage: (message) => (sourcesOfficesTake.heard(office.server, message), runner.take(message)),
        // A drive-policy or an expert directory may follow a save of the office's repos: its list is asked for at once (approved-list-cue.ts).
        onDrive: (message) => (sourcesOfficesTake.heard(office.server, message), askOnOfficeSave(message, shared(office, first).approved), drive.take(office.server, message)),
        onSharing: (message) => {
          sourcesOfficesTake.heard(office.server, message);
          if (message.type === "session-sharing" && message.profileOffers) profileOffer.taken(answering.indexOf(office));
          sharing.take(office.server, message);
        },
        // The rest is for sessions, on their own links.
        onMultiplayer: (message) => {
          sourcesOfficesTake.heard(office.server, message);
          if (message.type === "multiplayer-invitations") {
            invitations.take(office.server, message);
            joins.linked(office.server, message);
          } else if (message.type === "multiplayer-joined") joins.joined(office.server, message);
        },
        // About a session whose window is closed: an open one's goes to its own link.
        conflicts: { connected() {}, took: (message) => sessionsConflicts.closed(office.server, message, (answer) => live(answering.indexOf(office))(answer)) },
        onEndProfileOffer: profileOffer.endedOnTheFloor,
        onExpertRecordMessages: (message) => (sourcesOfficesTake.heard(office.server, message), askOnOfficeSave(message, shared(office, first).approved), records.take(message)),
        onExpertCreationSuggestionMessages: (message) => {
          sourcesOfficesTake.heard(office.server, message);
          // A first dismissals with no directory before it: a server from before 0.17.0 (expert-record-link.ts).
          if (message.type === "expert-creation-suggestion-dismissals") records.dismissals();
          expertCreationSuggestions.take(answering.indexOf(office), message);
        },
        // At every hello and every drop, this office's drive-policy no longer holds; nothing driven goes on the new connection until its first one, which `holding` follows.
        // Nor does it take an expert creation suggestion's message until its first expert-creation-suggestion-dismissals.
        onOpen: () => {
          status.opened(office.server);
          drive.linked(office.server);
          records.onOpen();
          learned.onOpen();
          employeeLink.onOpen();
          builderEmployeeLink.onOpen();
          expertCreationSuggestions.linked(answering.indexOf(office));
          profileOffer.linked(answering.indexOf(office));
          // The renewal before this hello kept the email the office named, if it did.
          void readPairing(pairingPath(claudeDir)).then((all) => status.email(office.server, pairingEntry(all, office.server, account.id)?.email));
        },
        onClose: () => (status.closed(office.server), sourcesOfficesTake.closed(office.server), invitations.unlinked(office.server), joins.unlinked(office.server), drive.unlinked(office.server), records.onClose(), learned.onClose(), employeeLink.onClose(), builderEmployeeLink.onClose(), builderToolsOffered.changed(), expertCreationSuggestions.linked(answering.indexOf(office))),
        onNotWanted: () => (status.stopped(office.server, "not-wanted"), sourcesOfficesTake.stopped(office.server), said.notWanted()),
        // A revoked or lapsed pairing closes this link: the sessions' links pair the machine again.
        onPairingEnded: () => (status.stopped(office.server, "unpaired"), sourcesOfficesTake.unpaired(office.server), said.unpaired()),
        hello: () => ({
          type: "runner",
          v: PROTOCOL_VERSION,
          account,
          machine: { name: os.hostname() },
          ...(hasOrca ? { orca: true } : {}),
          ...(hasDesktop ? { desktop: true } : {}),
          drive: true,
          claude: claudeAtOpen,
          starts: startPlaces(process.platform, hasOrca, hasDesktop),
          hiddenStarts: true,
          canCreateExpertsFromSuggestions: true,
          taskStarts: true,
          expertInstances: true,
          sharesWhatExpertInstancesLearn: true,
          employees: true,
          employeeBuilder: true,
          // Always on (isoplan-app#480): every session goes to the office. A server tells its
          // `handovers` only to a runner whose hello says it.
          sessionSharing: true,
          // It can open a colleague's session in a multiplayer session, and show its person's invitations (isoplan-app#530).
          multiplayer: true,
          // And take them up in a Codex session they have open.
          multiplayerInCodex: true,
          // For a session whose window is closed, it compares its change to a file with another agent's (isoplan-app#490).
          agreesOnConflicts: true,
        }),
      });
    },
    paired: async (office) => !!pairingEntry(await readPairing(pairingPath(claudeDir)), office.server, account.id)?.credential,
    // Nor while it reports sessions: their links, and the pairing they share, would end with it.
    idle: () => answerers.every((a) => a.runner.idle()) && reporting.reporting().length === 0 && !pipe?.all().length && hosted.idle() && employeesOnThisComputer.idle() && builderEmployeeRuns.idle() && expertQuestions.idle() && expertCreationSuggestions.idle() && outbox.held() === 0,
    lit: async () => {
      const since = Date.now() - askableMs(await config().catch(() => first));
      return (codexSessions.folders()[0]?.at ?? 0) >= since || anyRoomSince(io, path.join(claudeDir, "projects"), since);
    },
    // An employee tied to a published record, or made in the employee builder, keeps its runner up for its runs.
    keep: async () => drive.held() > 0 || employeesOnThisComputer.anyTied() || builderEmployeeRuns.any() || (await settings()).startAtLogin,
    // Its links open again by themselves, and meanwhile there is still a person's usage to count and send.
    keepWithoutOffice: profile.counts,
    gone,
    log,
    checkMs: CHECK_MS,
    holdOffMs: HOLD_OFF_MS,
  });
  send = links.sender;
  live = links.live;
  lookAtLinks = links.look;
  const ended = await links.ended;
  profile.stop();
  profileOffer.stop();
  for (const link of recordLinks.values()) link.stop();
  for (const link of learnedLinks.values()) link.stop();
  for (const link of employeeLinks.values()) link.stop();
  for (const link of builderEmployeeLinks.values()) link.stop();
  connectedTools.stop();
  stopWaitingPopups();
  employeesOnThisComputer.close();
  builderEmployeeRuns.close();
  await employeeTools.stop();
  expertQuestions.close();
  outbox.stop();
  await expertRecordsPerOffice.written();
  // Each session's link closes, and its log says so, before the worker exits; one stuck in a pass is left after STOP_WAIT_MS (reporting.ts).
  await reporting.stop();
  await pipe?.close();
  await status.written();
  return ended === "not-wanted" ? NOT_WANTED_CODE : ended === "unpaired" ? UNPAIRED_CODE : 0;
}

process.exitCode = await (process.argv.includes("--worker") ? worker() : supervisor());
await logging;
// The link's timers would keep the process up; it is done.
process.exit();
