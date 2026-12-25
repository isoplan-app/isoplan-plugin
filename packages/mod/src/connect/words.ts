// What connecting this computer calls the coding agents on it, and what it tells their person to press
// and type. A computer is connected once, whichever agent's button on the office's page was pressed,
// so its text names every agent that has the plugin on here (agentsToName,
// src/install/agents-set-up.ts), in each one's own words (src/agent-words.ts). With Claude Code
// alone, or no plugin found, it is what it always said. Kept free of node's modules, since the
// hooks module's bundle carries it.

import type { Source } from "@isoplan/protocol/session-id";
import { agentWords, type AgentWords } from "../agent-words.js";

export interface ConnectWords {
  /** The agents, as a sentence's subject or a list: "Claude Code", "Claude Code and Codex". */
  agents: string;
  /** What the dialogs are called. */
  title: string;
  /** The button, or buttons, on an office's page: "Connect Claude Code or Connect Codex". */
  connectButton: string;
  /** What is typed to see whether this computer is connected, as the end of "type ...". */
  connectCommand: string;
  /** How a new computer is set up, as the end of "start ... once": "Claude Code or Codex". */
  anyAgent: string;
  /** That the agents weren't connected, with the verb their number takes. */
  wasnt: string;
  /** Those of them that report as soon as the computer is connected, and that they do; "" when none does before its person has done something. */
  ready: string;
  report: string;
  /** What is still to be done once connected, as sentences to add to that, each after a space; "" when nothing is. */
  stillToDo: string;
}

const either = (names: string[]) => names.join(" or ");

/** The words for `agents`; Claude Code's when none is given. `ready`: those whose person has let Isoplan's hooks run already, as with a second office. */
export function connectWords(agents: readonly Source[], ready: readonly Source[] = []): ConnectWords {
  const words: AgentWords[] = (agents.length ? agents : (["claude-code"] as const)).map(agentWords);
  const toApprove = agents.filter((agent) => !ready.includes(agent)).map(agentWords);
  const names = words.map((w) => w.name);
  const readyNames = names.filter((name) => !toApprove.some((w) => w.approveHooks && w.name === name));
  const isOne = words.length === 1;
  const all = names.join(" and ");
  return {
    agents: all,
    title: `Connect ${all} to Isoplan`,
    connectButton: either(words.map((w) => w.connectButton)),
    connectCommand: isOne ? words[0]!.connectCommand : either(words.map((w) => `${w.connectCommand} in ${w.name}`)),
    anyAgent: either(names),
    wasnt: `${all} ${isOne ? "wasn't" : "weren't"} connected`,
    ready: readyNames.join(" and "),
    report: readyNames.length ? `${readyNames.join(" and ")} ${readyNames.length === 1 ? "reports" : "report"}` : "",
    stillToDo: toApprove.map((w) => (w.approveHooks ? ` For ${w.name} to report, first ${w.approveHooks}.` : "")).join(""),
  };
}

/** The words of a computer with only Claude Code's plugin. */
export const CLAUDE_CODE_CONNECT_WORDS = connectWords(["claude-code"]);
