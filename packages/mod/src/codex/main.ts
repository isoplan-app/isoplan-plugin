// dist/codex.js: Isoplan inside Codex, as the MCP server the plugin's codex/mcp.json names. Codex starts
// one for each session's lead and each subagent, and through it come
//
// - each hook of the session (hook-tool/), a person's prompt first going through Isoplan's own steps (prompt/);
// - each read of the footer (footer/);
// - the model's calls of Isoplan's tools (tools/).
//
// It only passes on and draws: all that is known of a session is with Isoplan's app on this computer
// (runner-link/), so a server that ends, or a second one, loses nothing. This file puts the parts
// together; each has a folder.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, officesOf } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/claude-paths.js";
import { createGit } from "../data-layer/git.js";
import { nodeIo } from "../data-layer/io.js";
import { sessionLog } from "../data-layer/report-session.js";
import { codexSetUp } from "../install/agents-set-up.js";
import { managedDir, pluginDirsOf, pluginsDir } from "../install/state.js";
import { readCodexRecord } from "../runner/codex-record.js";
import { openAppOutsideCaller, startOutsideCaller } from "../runner/start-outside-caller.js";
import { GOES_ON_PROMPT, THE_REST_PROMPT } from "../texts-that-fit.js";
import { drawFooter } from "./footer/draw.js";
import { doingNow } from "./footer/doing-line.js";
import { offerDrawn } from "./footer/drawn-offer.js";
import { footerResource, footerTool } from "./footer/footer.js";
import { createFolderInGit } from "./footer/git-folder.js";
import { createHooksApproval } from "./footer/hooks-approval.js";
import { createListHooks } from "./footer/list-hooks.js";
import { agentEventTool } from "./hook-tool/agent-event-tool.js";
import { readsOnly } from "./hook-tool/reads-only.js";
import { connectCommand } from "./install/connect-command.js";
import { installFromCodex, type Installed } from "./install/install.js";
import { createNewerPlugin } from "./install/newer-plugin.js";
import { startApp } from "./install/start-app.js";
import { createOriginOf } from "./interface/origin.js";
import { createSessionReader } from "./interface/session-reader.js";
import { transcriptOf } from "./interface/transcript-of.js";
import type { CodexClient } from "./mcp/codex-client.js";
import { createMcpServer } from "./mcp/server.js";
import { neverStop, openStdio } from "./mcp/stdio.js";
import { withFootersNews } from "./menus/instead-of-footer.js";
import { openListStep } from "./menus/open-list.js";
import { openIsoplanMenu } from "./menus/isoplan-menu.js";
import { offerRepoStep } from "./menus/offer-repo.js";
import { checkRepos, openSettings } from "./menus/settings.js";
import { waitingHandoverTool } from "./menus/waiting-tool.js";
import { codexHomeOf } from "./codex-home.js";
import type { CodexParts } from "./parts.js";
import type { SessionVersions } from "../update/version-text.js";
import { readPluginFiles } from "./plugin-files.js";
import { runSteps } from "./prompt/chain.js";
import { commandsStep } from "./prompt/commands.js";
import { handoverCommand } from "./prompt/handover-command.js";
import { createAppSilence } from "./runner-link/app-silence.js";
import { createAskApp } from "./runner-link/ask-app.js";
import { createEvents } from "./runner-link/events.js";
import { createFooterReads } from "./runner-link/footer-reads.js";
import { createLink } from "./runner-link/link.js";
import { isOlderInClaudeCode } from "./runner-link/older-in-claude-code.js";
import { createFindApp } from "./runner-link/takes-codex.js";
import { takeCommand } from "./take/take-command.js";
import { multiplayerCommand } from "./multiplayer/command.js";
import { endAgainOnceConnected } from "./multiplayer/end-again.js";
import { waitingInvitationStep, whileJoiningStep } from "./join/waiting-invitation.js";
import { waitingHandoverStep } from "./take/waiting-handover.js";
import { createThreads, type Thread } from "./thread/thread.js";
import { createConflictNotices } from "./conflicts/notices.js";
import { heardForTools } from "./tools/heard.js";
import { MODEL_TOOLS } from "./tools/tools.js";
import { keptForMs } from "./window/kept-for.js";
import { createSayOpen } from "./window/say-open.js";
import { createWindowOpen } from "./window/window-open.js";

const plugin = readPluginFiles(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const { dir: claudeDir } = claudePaths(process.env, os.homedir());
const codexHome = codexHomeOf(process.env, os.homedir());
const { say } = sessionLog(claudeDir, "codex");
// Every session's server writes to it.
const log = (text: string) => say(`[${process.pid}] ${text}`);
neverStop(log);
// Codex starts it in the plugin's own folder, and Windows lets nobody remove or replace a folder that a
// program is in: `codex plugin remove` failed while a session was open.
process.chdir(os.homedir());

/** The app answers in a few milliseconds, on a busy computer in less than this, and a connection to it is given up after five seconds (pipe/pipe.ts). */
const APP_SILENT_MS = 4000;

const io = plugin.over(nodeIo());
const config = () => loadConfig(io, path.join(plugin.root, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
const settings = await config();

const installed: Partial<Installed> = {};
const silence = createAppSilence({
  afterMs: APP_SILENT_MS,
  changed(isAppSilent) {
    for (const { shown } of threads.all()) shown.isAppSilent = isAppSilent;
  },
  log,
});
// "0.0.0" is that of a plugin whose manifest can't be read.
const versions: SessionVersions = { active: plugin.version === "0.0.0" ? null : plugin.version, installed: null, available: null, isOutdated: false };
const threads = createThreads(() => ({ ...installed, isAppSilent: silence.isSilent(), versions: { ...versions } }));
const lookForNewer = createNewerPlugin({
  plugin,
  found(onDisk) {
    Object.assign(versions, onDisk);
    for (const { shown } of threads.all()) Object.assign(shown.versions, onDisk);
  },
});
const found = (part: Partial<Installed>) => {
  Object.assign(installed, part);
  for (const { shown } of threads.all()) shown.codexTooOld = installed.codexTooOld ?? null;
  if (part.hooks) hooks.openedWithout(threads.all(), part.hooks);
};
const findApp = createFindApp(claudeDir, silence);
const askApp = createAskApp(async () => {
  const app = await findApp();
  return app === "too-old" ? null : app;
}, silence);

const parts: CodexParts = { claudeDir, codexHome, plugin, config, threads, askApp, log };
const conflictNotices = createConflictNotices(askApp);

// Settles once what lasts is in place, which begins with a session: never in the copy that only lists the tools.
let nowInPlace = () => {};
const inPlace = new Promise<void>((resolve) => (nowInPlace = resolve));
const onSession = (codex: CodexClient) => {
  void installFromCodex(parts, { codex, found })
    .catch((err: unknown) => log(`Isoplan couldn't be put in place: ${String((err as Error)?.stack ?? err)}`))
    .then(nowInPlace);
};

const windows = createWindowOpen({ keptForMs: () => keptForMs(codexHome) });
const askAgainToEnd = endAgainOnceConnected(parts);
const sayOpen = createSayOpen({ askApp, openAt: windows.openAt, log });

const link = createLink({
  claudeDir,
  plugin,
  findApp,
  isOlderInClaudeCode: () => isOlderInClaudeCode(claudeDir),
  hasOffice: async () => officesOf(await config()).length > 0,
  retryMs: async () => (await config()).runnerRetrySeconds * 1000,
  remindLater: async () => {
    const { remindLaterMinutes: minutes, remindLaterTomorrowHour: tomorrowHour } = await config();
    return { minutes, tomorrowHour };
  },
  startApp: async () => {
    await inPlace;
    const paths = { claudeDir, settings: path.join(claudeDir, "settings.json"), plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
    return startApp({ paths, setUp: codexSetUp(codexHome, plugin.root), spawn: startOutsideCaller, open: openAppOutsideCaller });
  },
  onLine: (thread, line) => {
    heardForTools(thread, line);
    if (line.type === "conflict-notice") conflictNotices.came(thread, line);
    sayOpen(thread, line);
    askAgainToEnd(thread, line);
  },
  say: log,
});
const inParts = { goesOn: plugin.text(GOES_ON_PROMPT).trim(), rest: plugin.text(THE_REST_PROMPT).trim() };
const events = createEvents({ askApp, silence, connected: link.connected, parts: inParts, answerMs: settings.codexHookAnswerSeconds * 1000, retryMs: settings.runnerRetrySeconds * 1000, log });
// Whose copy a session is that began as a fork, before its agent's first call.
const originOf = createOriginOf(createSessionReader({ codex: () => readCodexRecord(claudeDir) }));
const footerRead = createFooterReads({ askApp, everyMs: settings.codexFooterTellSeconds * 1000 });

const checkMs = settings.codexHooksCheckSeconds * 1000;
const hooks = createHooksApproval({
  codexHome,
  listHooks: createListHooks({ command: async () => (await readCodexRecord(claudeDir))?.command ?? null, codexHome, timeoutMs: checkMs, log }),
  retryMs: checkMs,
});
const hookSeen = (thread: Thread) => {
  hooks.came(thread);
  link.connect(thread);
  void lookForNewer();
};
const footerSeen = (thread: Thread) => {
  link.connect(thread);
  void footerRead(thread);
  void hooks.look(thread);
  void lookForNewer();
};
const draw = drawFooter({ size: { rows: settings.codexFooterRows, columns: settings.codexFooterColumns }, folderInGit: createFolderInGit(createGit({ ...io, run: null })) });
const promptSteps = [
  whileJoiningStep(parts),
  openListStep(parts),
  waitingInvitationStep(parts),
  waitingHandoverStep(parts),
  offerRepoStep(parts),
  commandsStep({ handover: handoverCommand(parts), settings: openSettings(parts, "settings"), menu: openIsoplanMenu(parts), people: openSettings(parts, "people"), repos: checkRepos(parts), take: takeCommand(parts), connect: connectCommand(parts), multiplayer: multiplayerCommand(parts) }),
];

const send = openStdio({
  onMessage: (message) => server.take(message),
  onEnd: () => {
    server.stop();
    events.stop();
    link.stop();
    process.exit(0);
  },
  log,
});
const server = createMcpServer({
  version: plugin.version,
  tools: [agentEventTool({ threads, steps: [withFootersNews(parts, (prompt) => runSteps(promptSteps, prompt, log))], seen: hookSeen, typedIn: windows.typedIn, originOf, readsOnly: readsOnly({ claudeDir, config, originOf, transcriptOf: (session) => transcriptOf(codexHome, session), log }), tell: events.tell, said: conflictNotices.said, log }), footerTool, waitingHandoverTool(parts, link.connect), ...MODEL_TOOLS.map((tool) => tool(parts))],
  resources: [footerResource({ threads, draw: (thread) => ((thread.drawnDoing = doingNow(thread.shown)), offerDrawn(thread), draw(thread)), seen: footerSeen, log })],
  answerMaxBytes: settings.codexToolAnswerMaxBytes,
  send,
  onSession,
  log,
});
