// An employee's Claude Code processes (isoplan-app#341): their command lines, each run hidden in the
// employee's read clone with forkEnv's environment (claude.ts), as an expert's are (expert-claude.ts):
//
//   trunk   claude -p --session-id <trunk> --model <m> EMPLOYEE_TOOLS STREAM        grounding
//   append  claude -p --resume <trunk> --model <m> EMPLOYEE_TOOLS STREAM            what it learned, one turn
//   fork    claude -p --resume <trunk> --fork-session --no-session-persistence --resume-session-at <uuid> --model <m> EMPLOYEE_TOOLS STREAM
//                                                                                     a run, learning from corrections, or what happens after approval
//   EMPLOYEE_TOOLS = --tools <the job's built-ins, in JOB_BUILT_IN_TOOLS order[,Skill]> --disallowedTools <employeeDisallowed(job)[, other connectors]>
//                    --setting-sources "" NO_HOOKS --mcp-config <its process's config> [--strict-mcp-config]
//                    [--plugin-dir <dir>]... [--add-dir <dir>]... --allowedTools <what this process may use>
//                    --permission-mode dontAsk --autocompact 1000000
//
// - What it may be given is the job's: the built-ins it lists (never Bash or a tool that writes
//   files), its owner's own MCP tools and skills (job-tools-on-this-computer.ts), and Isoplan's own
//   two, which the runner serves itself (employee-tools.ts). Its process's MCP config holds Isoplan's
//   server and each of its owner's servers the job names, as their own config has them. With
//   `--strict-mcp-config` nothing else loads; a job naming a claude.ai connector's tool drops it, so
//   Claude Code loads this computer's connectors, with every other connector's tools disallowed.
//   `--setting-sources ""` and NO_HOOKS load no setting, plugin, skill or hook of the person's; a
//   skill the job names comes through `--plugin-dir`. Claude Code is told to connect every MCP server
//   before it starts (MCP_CONNECTION_NONBLOCKING=false), so its first init lists their tools.
// - Every process of one job is given the same tools, its runs' and after approval's together, with
//   the same model, folder and MCP servers: only the config's address and token differ, which never
//   reach the Messages API. So a fork reads its trunk from the prompt cache while that is warm. What
//   each process may use is narrower (`--allowedTools`, and converse's `onlyUse`): a run, the run's
//   tools and Isoplan's two; what happens after approval, only its own tools; a grounding or a turn
//   of what it learned, Isoplan's two, which answer that it isn't a run.
// - The built-ins the job doesn't list, and every tool an expert may not use, are `--disallowedTools`,
//   and converse ends a process any of them is offered to or used by.
// - A flowchart job (isoplan-app#450) is given every AI and tool step's tools together, and Bash and
//   the tools that write files (TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES) when one of its AI steps runs
//   commands and writes files; each step's process may use only its own, and only that step those.
//   Its Isoplan tools are `ask_expert` and `give_outputs`, never `leave_draft`, so a card-made job's
//   tool list stays byte for byte.
// - MCP_TOOL_TIMEOUT is set above the longest an `ask_expert` waits, so Claude Code never gives up
//   on a blocking question first.

import { JOB_BUILT_IN_TOOLS, TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES, type Job } from "@isoplan/protocol";
import { NO_HOOKS } from "./claude.js";
import { DISALLOWED_TOOLS } from "./expert-claude.js";
import { mcpNameOf, type JobToolsHere } from "./job-tools-on-this-computer.js";

/** The MCP server's name, so its tools read as a session's do. */
export const ISOPLAN_MCP_SERVER = "isoplan";
export const ASK_EXPERT_TOOL = "mcp__isoplan__ask_expert";
export const LEAVE_DRAFT_TOOL = "mcp__isoplan__leave_draft";
/** How an AI or tool step of a flowchart job gives back its outputs. */
export const GIVE_OUTPUTS_TOOL = "mcp__isoplan__give_outputs";
/** What a turn or run whose init event lacks Isoplan's tools fails with. */
export const TOOLS_DIDNT_CONNECT = "Isoplan's tools didn't connect";
/** What a process whose init event lacks its owner's MCP tools it needs fails with. */
export const OWNER_TOOLS_DIDNT_CONNECT = "your MCP tools this job names didn't connect";

/** The built-ins of one job, its runs' and after approval's. */
export const builtInsOf = (job: Pick<Job, "tools" | "afterApproval">) => JOB_BUILT_IN_TOOLS.filter((t) => job.tools.includes(t) || (job.afterApproval?.tools.includes(t) ?? false));

/** The built-ins of a flowchart job: every AI and tool step's, then TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES when one of its AI steps runs commands and writes files. */
export const flowchartBuiltInsOf = (lists: readonly (readonly string[])[], runsCommandsAndWritesFiles: boolean): string[] => [
  ...JOB_BUILT_IN_TOOLS.filter((t) => lists.some((l) => l.includes(t))),
  ...(runsCommandsAndWritesFiles ? TOOLS_THAT_RUN_COMMANDS_OR_WRITE_FILES : []),
];

/** The tools that end an employee's process when offered or used: every one an expert may not use and every built-in, but `builtIns`, the job's own. */
export const employeeDisallowedBut = (builtIns: readonly string[]): string[] => [...new Set([...DISALLOWED_TOOLS, ...JOB_BUILT_IN_TOOLS])].filter((t) => !builtIns.includes(t));

/** The tools that end a card-made employee's process when offered or used: every one an expert may not use and every built-in, but the job's own. */
export const employeeDisallowed = (job: Pick<Job, "tools" | "afterApproval">): string[] => employeeDisallowedBut(builtInsOf(job));

/** What every process of one employee is given: the same for each, from its job and this computer. */
export interface EmployeeToolsGiven {
  /** `--tools`: the job's built-ins, and Skill when it names a skill. */
  tools: string[];
  /** `--disallowedTools`: employeeDisallowed, and every other claude.ai connector of this computer's when one is named. */
  disallowed: string[];
  /** Whether Claude Code loads this computer's claude.ai connectors: no `--strict-mcp-config`. */
  connectors: boolean;
  /** `--plugin-dir`, each. */
  pluginDirs: string[];
  /** Its owner's MCP servers the job names, by name, as their config has them. */
  servers: Record<string, unknown>;
  /** `--add-dir`, each: folders it may read beside its own. */
  addDirs: string[];
}

/** What every process of an employee is given, from its built-ins (builtInsOf, flowchartBuiltInsOf) and what this computer has of each list of its tools. */
export function employeeToolsGiven(builtIns: readonly string[], lists: readonly JobToolsHere[], o: { otherConnectors: readonly string[]; pluginDirs: readonly string[]; addDirs: readonly string[] }): EmployeeToolsGiven {
  const skills = lists.some((l) => l.skills.length > 0);
  const connectors = lists.some((l) => l.mcpTools.some((t) => t.startsWith("mcp__claude_ai_")));
  return {
    tools: [...builtIns, ...(skills ? ["Skill"] : [])],
    disallowed: [...employeeDisallowedBut(builtIns), ...(connectors ? o.otherConnectors.map((c) => `mcp__${mcpNameOf(c)}`) : [])],
    connectors,
    pluginDirs: [...o.pluginDirs],
    servers: Object.assign({}, ...lists.map((l) => l.servers)),
    addDirs: [...o.addDirs],
  };
}

/** What one list of tools may use: `--allowedTools`, a skill by the name it is called. */
export const allowedOf = (l: JobToolsHere) => [...l.builtIns, ...l.mcpTools, ...l.skills.map((s) => `Skill(${s.called})`)];
/** What one list of tools may use, by the names its tool uses carry: converse's `onlyUse`. Task is Agent's older name; ToolSearch only finds the definitions of MCP tools it may use. */
export const usesOf = (l: JobToolsHere) => [...l.builtIns, ...(l.builtIns.includes("Agent") ? ["Task"] : []), ...l.mcpTools, ...(l.mcpTools.length ? ["ToolSearch"] : []), ...(l.skills.length ? ["Skill"] : [])];

const STREAM = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];

function employeeTools(given: EmployeeToolsGiven, allowed: readonly string[], mcpConfig: string): string[] {
  return [
    "--tools",
    given.tools.join(","),
    "--disallowedTools",
    given.disallowed.join(","),
    "--setting-sources",
    "",
    ...NO_HOOKS,
    "--mcp-config",
    mcpConfig,
    ...(given.connectors ? [] : ["--strict-mcp-config"]),
    ...given.pluginDirs.flatMap((d) => ["--plugin-dir", d]),
    ...given.addDirs.flatMap((d) => ["--add-dir", d]),
    "--allowedTools",
    allowed.join(","),
    "--permission-mode",
    "dontAsk",
    "--autocompact",
    "1000000",
  ];
}

/** One process's tools: what every process of the employee is given, what this one may use, and its MCP config. */
export interface EmployeeProcessTools {
  given: EmployeeToolsGiven;
  allowed: readonly string[];
  mcpConfig: string;
}

/** A new trunk's grounding, saved under `trunk`. */
export const employeeTrunkArgs = (trunk: string, model: string, t: EmployeeProcessTools) => ["-p", "--session-id", trunk, "--model", model, ...employeeTools(t.given, t.allowed, t.mcpConfig), ...STREAM];
/** One turn added to its trunk: what it learned. */
export const employeeAppendArgs = (trunk: string, model: string, t: EmployeeProcessTools) => ["-p", "--resume", trunk, "--model", model, ...employeeTools(t.given, t.allowed, t.mcpConfig), ...STREAM];
/** A fork of its trunk up to `at`: one run, learning from corrections, or what happens after approval; never saved. */
export const employeeForkArgs = (trunk: string, model: string, at: string | null, t: EmployeeProcessTools) => ["-p", "--resume", trunk, "--fork-session", "--no-session-persistence", ...(at ? ["--resume-session-at", at] : []), "--model", model, ...employeeTools(t.given, t.allowed, t.mcpConfig), ...STREAM];

/** One process's MCP config: the runner's address for it and its token, and its owner's servers the job names. */
export const mcpConfigText = (url: string, token: string, servers: Record<string, unknown> = {}) => JSON.stringify({ mcpServers: { ...servers, [ISOPLAN_MCP_SERVER]: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2) + "\n";

/** MCP_TOOL_TIMEOUT for a process whose ask_expert waits up to `minutes`: a minute more, in ms. */
export const mcpToolTimeout = (minutes: number) => String((minutes + 1) * 60000);
