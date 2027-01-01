// What Isoplan's text calls things in the coding agent a session runs in: the button that connects it,
// its commands, where Isoplan shows itself in it, and how a new version of the plugin gets in. A
// sentence said in both agents is written once, around these; one that is worded differently is here
// whole. What only one agent has (Claude Code's experts, the sessions the floor starts) isn't here:
// its text names that agent where it is.

import type { Source } from "@isoplan/protocol/session-id";

export interface AgentWords {
  /** The agent, as its people know it: "a new <name> session", "Open <name> in your clone". */
  name: string;

  /** The button on an office's page that connects a computer from this agent. */
  connectButton: string;
  /** The docs' guide to connecting it. */
  connectGuideUrl: string;
  /** What a person still does once their computer is connected, before Isoplan hears from their sessions, as a clause with no capital; null when nothing. */
  approveHooks: string | null;

  /** What a person types in the prompt. */
  connectCommand: string;
  handoverCommand: string;
  settingsCommand: string;
  peopleCommand: string;
  reposCommand: string;
  /** Opens the waiting handovers' own menu, or the settings with none. */
  menuCommand: string;
  /** Makes the session a multiplayer session with the person named after it; `end` after it ends that. */
  multiplayerCommand: string;
  /** Takes the handover with take code `code`, in a session of this agent. */
  takeCommand(code: string): string;

  /** Where Isoplan's menu is, in "Settings are open <menuPlace>." and "add it <menuPlace>." */
  menuPlace: string;
  /** Said of a settings change that didn't come from the person's own keys. */
  settingsByThePersonAlone: string;
  /** Said to the agent when the office doesn't take the repo it hands over from. */
  addRepoHint: string;

  /** A clause that gets the plugin's newest version into the session, in "<reload> to enable it". */
  reload: string;
  /** What its people are told keeps this computer in touch with the office: "<runner> isn't installed". */
  runner: string;
  /** Where that says why it stopped, in "(<runnerLog> says why)". */
  runnerLog: string;
  /** A clause for when this computer has none yet, in "<runner> isn't installed; <installRunner>". */
  installRunner: string;

  /** Said to the agent when this computer isn't paired with the office it asks, ... */
  askNotPaired: string;
  /** ... when its pairing has ended, ... */
  askPairingEnded: string;
  /** ... and when it hands over, or takes. */
  handoverNotPaired: string;

  /**
   * What the receiver of a handover types, after "takes it with". They may use another agent than the
   * giver, who can't know which.
   */
  receiversTakeCommand(code: string): string;
  /** That a new session of the receiver's shows it too, as the end of a sentence. */
  receiverIsOffered: string;
  /** The same when the office gave no take code, as a sentence of its own. */
  receiverWillSee(repo: string): string;
  /** Who a handover to yourself is written for. */
  ownNewSession: string;

  /** The tool that asks the session a handover came from, as the session that took it knows it. */
  askTool: string;
  /** What the agent tells its person when a take's work is in a folder beside the session's own. */
  editingBeside(dir: string): string;
}

export const CLAUDE_CODE_WORDS: AgentWords = {
  name: "Claude Code",
  connectButton: "Connect Claude Code",
  connectGuideUrl: "https://docs.isoplan.app/guides/connect-claude-code",
  approveHooks: null,
  connectCommand: "/isoplan:connect",
  handoverCommand: "/isoplan:handover",
  settingsCommand: "/isoplan:settings",
  peopleCommand: "/isoplan:people",
  reposCommand: "/isoplan:repos",
  menuCommand: "/isoplan:menu",
  multiplayerCommand: "/isoplan:multiplayer",
  takeCommand: (code) => `/isoplan:take ${code}`,
  menuPlace: "in the Isoplan band above the prompt",
  settingsByThePersonAlone: "Office settings change only from the Isoplan band, by the person's own keys: open it with /isoplan:settings.",
  addRepoHint: "An admin can add it to the office from here: run approve-repo (with the same --office, if one was given). For anyone else, the office says which admins to ask.",
  reload: "type /reload-plugins",
  runner: "Isoplan's runner",
  runnerLog: "runner.log",
  installRunner: "run the plugin's install script",
  askNotPaired:
    "This machine isn't paired with the office yet, so the earlier session can't be asked from here. Isoplan shows a link to pair it in Claude Code's status line; once the person clicks it and approves it in the browser, ask again.",
  askPairingEnded:
    "This machine's pairing with the office has ended (it was revoked, or the machine was away too long), so the earlier session can't be asked from here. Isoplan shows a link to pair it again in Claude Code's status line.",
  handoverNotPaired:
    "This machine needs pairing with the office before it takes this: Isoplan shows a \"Pair this machine\" link in the status line of Claude Code on this computer. Click it, approve it in the browser, then run this again.",
  receiversTakeCommand: (code) => `/isoplan:take ${code}`,
  receiverIsOffered: "a new Claude Code session there also offers it above the prompt",
  receiverWillSee: (repo) => `They will see it above the prompt of a new Claude Code session in ${repo}, and on the floor.`,
  ownNewSession: "a new Claude Code session of this same person's",
  askTool: "the Isoplan ask_earlier_session tool (ask_room in older Isoplan plugins)",
  editingBeside: (dir) => `To let you edit there without asking each time, they can type /add-dir ${dir} in Claude Code.`,
};

export const CODEX_WORDS: AgentWords = {
  name: "Codex",
  connectButton: "Connect Codex",
  connectGuideUrl: "https://docs.isoplan.app/guides/connect-codex",
  // Codex asks about new hooks only as it opens, never in a window that is open already.
  approveHooks: 'close Codex, open it again and choose "Trust all and continue"',
  // A plugin's skill is typed with a $ in Codex, which refuses a /command it doesn't know.
  connectCommand: "$isoplan:connect",
  handoverCommand: "$isoplan:handover",
  settingsCommand: "$isoplan:settings",
  peopleCommand: "$isoplan:people",
  reposCommand: "$isoplan:repos",
  menuCommand: "$isoplan:menu",
  multiplayerCommand: "$isoplan:multiplayer",
  takeCommand: (code) => `$isoplan:take ${code}`,
  menuPlace: "in Isoplan's footer under the prompt",
  settingsByThePersonAlone: "Office settings change only in Isoplan's own menu, by the person's own keys: ask your person to open $isoplan:settings.",
  addRepoHint: "An admin can add it to the office from here: ask your person to open $isoplan:settings. For anyone else, it says which admins to ask.",
  // A session keeps the version of the plugin it opened with, whether Isoplan or Codex fetched the newer one (src/update/codex-check.ts).
  reload: "close Codex and open it again",
  runner: "the Isoplan app",
  runnerLog: "its log",
  installRunner: "close Codex and open it again",
  askNotPaired:
    "This computer isn't paired with the office yet, so the earlier session can't be asked from here. Isoplan shows your person a link to pair it, under the prompt or with their next one; once they open it and approve it in the browser, ask again.",
  askPairingEnded:
    "This computer's pairing with the office has ended (it was revoked, or the computer was away too long), so the earlier session can't be asked from here. Isoplan shows your person a link to pair it again, under the prompt or with their next one.",
  handoverNotPaired:
    "This computer needs pairing with the office before it takes this: Isoplan shows your person a link to pair it, under the prompt or with their next one. Ask them to open it and approve it in the browser, then try this again.",
  receiversTakeCommand: (code) => `$isoplan:take ${code} in Codex, or /isoplan:take ${code} in Claude Code,`,
  receiverIsOffered: "a new session there also offers it beside the prompt",
  receiverWillSee: (repo) => `They will see it beside the prompt of a new session in ${repo}, and on the floor.`,
  ownNewSession: "a new session of this same person's",
  askTool: "the Isoplan ask_earlier_session tool",
  editingBeside: () => "Codex may ask them before you edit there, or refuse it, as that folder is outside this session's own.",
};

const WORDS: Record<Source, AgentWords> = { "claude-code": CLAUDE_CODE_WORDS, codex: CODEX_WORDS };

/** The words for a session of `source`. */
export const agentWords = (source: Source): AgentWords => WORDS[source];
