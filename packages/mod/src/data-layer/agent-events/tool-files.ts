// The files a tool call names, as absolute paths, and what it has the agent doing. Read as the call is
// made, not once it has answered: a call that is refused or fails may have changed files, and tells
// nothing afterwards. Claude Code's calls are read at the same moment.

import type { Config } from "../config.js";
import { join } from "../git.js";
import { shellFiles } from "../shell-writes.js";
import { patchedFiles, withoutPatches } from "./apply-patch.js";
import type { LastCall } from "./session-state.js";

/** The tool Codex edits files with. */
export const PATCH_TOOL = "apply_patch";

/** What the runner knows of the computer the call runs on. */
export interface ToolMachine {
  windows: boolean;
  /** The person's home folder, for a `~`. */
  home?: string;
  /** Whether a path is a folder now: a copy into one names the file. */
  isDir?: (path: string) => boolean;
}

export interface ToolFiles {
  writes: string[];
  reads: string[];
  doing: Omit<LastCall, "at"> | null;
}

// Every tool that starts, messages or waits for another agent, under each of the names Codex has given
// them: `spawn_agent`, `collaborationwait_agent`, `multi_agent_v1close_agent`…
const AGENT_TOOL = /(?:spawn_agent|send_input|send_message|followup_task|wait_agent|resume_agent|close_agent|interrupt_agent|stop_agent)$/;

/** Whether `tool` starts another agent. */
export const startsAgent = (tool: string): boolean => /spawn_agent$/.test(tool);

/** Whether `tool` stops another agent, and whether it stops all that one started as well. */
export const stopsAgent = (tool: string): boolean => /(?:close|interrupt|stop)_agent$/.test(tool);
export const stopsThoseUnder = (tool: string): boolean => /close_agent$/.test(tool);

const commandOf = (input: unknown): string | null => {
  const command = input && typeof input === "object" ? (input as { command?: unknown }).command : null;
  return typeof command === "string" ? command : null;
};

// Codex names any shell `Bash`, PowerShell too, which is what it uses on Windows. Only a here-document
// tells the other apart there.
const isPowerShell = (command: string, machine: ToolMachine) => machine.windows && !/<<-?\s*['"]?\w/.test(command);

/** What the call `tool` with `input`, made in `cwd`, reads, writes and shows as. `cwd` is the call's own folder. */
export function toolFiles(tool: string, input: unknown, cwd: string, config: Pick<Config, "shellTools">, machine: ToolMachine): ToolFiles {
  const command = commandOf(input);
  if (tool === PATCH_TOOL) {
    const writes = command === null ? [] : patchedFiles(command).map((file) => join(cwd, file));
    return { writes, reads: [], doing: { kind: "write", file: writes.at(-1) ?? null, cwd } };
  }
  if (config.shellTools.includes(tool)) {
    if (command === null) return { writes: [], reads: [], doing: { kind: "run", file: null, cwd } };
    const typed = withoutPatches(command);
    const { writes, reads, dirs } = shellFiles(typed, cwd, { powershell: isPowerShell(typed, machine), home: machine.home, isDir: machine.isDir });
    const dir = dirs.at(-1);
    // Codex runs a patch typed as a command of its own as `apply_patch`, told apart. One inside a longer
    // command runs in the shell and isn't told; PowerShell can't read one, so none runs on Windows.
    if (!machine.windows && /\bapply_patch\b/.test(typed)) writes.push(...patchedFiles(command).map((file) => join(dir ?? cwd, file)));
    return { writes, reads, doing: writes.length ? { kind: "write", file: writes.at(-1)!, cwd } : { kind: "run", file: null, cwd, ...(dir ? { dir } : {}) } };
  }
  return { writes: [], reads: [], doing: AGENT_TOOL.test(tool) ? { kind: "talk", file: null, cwd } : null };
}
