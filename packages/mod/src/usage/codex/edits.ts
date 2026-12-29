// The files a thread's agent changed, and the first day of each. Newer versions write what a call came to: a
// `FileChange` for a patch and a `CommandExecution` for a command. Older ones, and files the Codex app rewrote, have only
// the calls the model made, so those are read until the file's first outcome of the same sort, each with the output
// that says it ran.

import { fileURLToPath } from "node:url";
import type { Day } from "../types.js";
import { placed, writtenBy } from "./commands.js";
import { patchedFiles } from "./patches.js";
import { fields, text, type Entry, type Fields } from "./values.js";

const PATCHED = /Success\. Updated the following files/;
const NOT_RUN = /^\s*(?:unsupported |aborted|exec command rejected|failed to parse )/i;

export function editsOf(folder: string | null, home: string) {
  const first = new Map<string, Day>();
  const waiting = new Map<string, { sort: "patch" | "command"; paths: string[] }>();
  let cwd = folder;
  let hasPatches = false;
  let hasCommands = false;

  const add = (paths: string[], day: Day | null) => {
    for (const p of paths) if (day && !first.has(p)) first.set(p, day);
  };

  // A patch's outcome, as an item or as the event older versions wrote.
  const seePatch = (change: Fields, day: Day | null) => {
    hasPatches = true;
    if (change.status !== "completed" && change.success !== true) return;
    const paths = Object.entries(fields(change.changes)).flatMap(([p, how]) => {
      const { move_path: to } = { ...fields(fields(how).update), ...fields(how) };
      return typeof to === "string" ? [p, to] : [p];
    });
    add(placed(paths, cwd), day);
  };

  const seeCommand = (run: Fields, day: Day | null) => {
    hasCommands = true;
    if (run.status !== "declined") add(writtenBy(run.command, folderOf(run.cwd) ?? cwd, home), day);
  };

  const seeCall = (call: Fields) => {
    const id = text(call.call_id);
    if (!id) return;
    if (call.name === "apply_patch") {
      const input = text(call.input) ?? text(argumentsOf(call).input) ?? "";
      if (!hasPatches) waiting.set(id, { sort: "patch", paths: placed(patchedFiles(input), cwd) });
      return;
    }
    if (hasCommands) return;
    const { command, cmd, workdir, working_directory: local } = call.type === "local_shell_call" ? fields(call.action) : argumentsOf(call);
    if (call.type !== "local_shell_call" && call.name !== "shell" && call.name !== "shell_command" && call.name !== "exec_command") return;
    const at = text(workdir) ?? text(local);
    waiting.set(id, { sort: "command", paths: writtenBy(command ?? cmd, at ? (placed([at], cwd)[0] ?? null) : cwd, home) });
  };

  const seeOutput = (output: Fields, day: Day | null) => {
    const id = text(output.call_id);
    const call = id ? waiting.get(id) : undefined;
    if (!call) return;
    waiting.delete(id!);
    const said = typeof output.output === "string" ? output.output : JSON.stringify(output.output ?? "");
    if (call.sort === "patch" ? PATCHED.test(said) : !NOT_RUN.test(said)) add(call.paths, day);
  };

  return {
    see({ type, payload, day }: Entry): void {
      if (type === "turn_context") cwd = text(payload.cwd) ?? cwd;
      else if (type === "event_msg") {
        if (payload.type === "patch_apply_end") seePatch(payload, day);
        const item = payload.type === "item_completed" ? fields(payload.item) : {};
        if (item.type === "FileChange") seePatch(item, day);
        else if (item.type === "CommandExecution") seeCommand(item, day);
      } else if (type === "response_item") {
        if (payload.type === "function_call" || payload.type === "custom_tool_call" || payload.type === "local_shell_call") seeCall(payload);
        else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") seeOutput(payload, day);
      }
    },
    /** Each changed file, by absolute path, with the first day it was changed. */
    result: (): ReadonlyMap<string, Day> => first,
  };
}

function argumentsOf(call: Fields): Fields {
  try {
    return fields(typeof call.arguments === "string" ? JSON.parse(call.arguments) : call.arguments);
  } catch {
    return {};
  }
}

// Newer versions write a command's folder as a file: URL.
function folderOf(value: unknown): string | null {
  const folder = text(value);
  if (!folder?.startsWith("file:")) return folder;
  try {
    return fileURLToPath(folder);
  } catch {
    return null;
  }
}
