// The employee builder's tools in any Claude Code session connected to an office that takes them
// (isoplan-app#456, ADR 0002: Claude Code is a shortcut to the builder). register.ts hands this its
// `employee-builder-tools` lines and its tool calls.
//
// - Once a line names an office (runner/builder-tools-offered.ts: the session's link is connected to
//   it, so it takes the session's repo, and its directory says `employeeBuilder`), every tool is
//   registered, once, deferred, so fourteen tools don't fill every session's tool list until its
//   agent looks for them. Their definitions are the builder's own session's, byte for byte
//   (runner/builder-tool-definitions.ts).
// - A registered tool can't be taken away, so with no office left a call says so and runs nothing.
// - A call runs dist/builder-tool.js as this session, with what the agent gave on stdin; the runner
//   sends it to the first office in the list, and the agent is told what the script printed, an error
//   when it exits 2. No employee is assumed: the agent names it, from list_employees.

import { BUILDER_TOOL_SCRIPT_FAILED, NO_OFFICE_GIVES_BUILDER_TOOLS } from "../builder-tool/text.js";
import type { EmployeeBuilderToolsLine } from "../lines.js";
import { BUILDER_TOOLS } from "../runner/builder-tool-definitions.js";
import type { Host, ToolCallInput, ToolCallResult } from "./host.js";

// The runner waits for the office up to runner.json's builderToolWaitSeconds; this only ends a script that hangs.
const BUILDER_TOOL_TIMEOUT_MS = 2 * 60 * 1000;

let servers: string[] = []; // the offices that give this session the tools, as the runner last said
let registering = false; // registered, or being registered
const registered = new Map<string, string>(); // each tool's full name, as registering it answered, to its own name

/** The runner said which offices give this session the tools. */
export function builderToolsLine($: Host, line: EmployeeBuilderToolsLine): void {
  servers = line.servers;
  if (!servers.length || registering) return;
  registering = true;
  for (const tool of BUILDER_TOOLS)
    void $.tool
      .register({ ...tool, isDeferred: true })
      .then(({ tool: full }) => void registered.set(full, tool.name))
      .catch((err) => $.ui.log(`isoplan: the employee builder's ${tool.name} tool couldn't be added: ` + String((err as Error)?.message ?? err), { to: "debug" }));
}

/** A new session id, or a pipe's end that starts: no office gives it the tools until the runner says so again. */
export function builderToolsForgotten(): void {
  servers = [];
}

/** Serves a call of one of the tools; null for any other tool. */
export function builderToolCall($: Host, e: ToolCallInput): Promise<ToolCallResult> | null {
  const name = registered.get(e.tool);
  return name === undefined ? null : call($, name, e);
}

async function call($: Host, name: string, e: ToolCallInput): Promise<ToolCallResult> {
  if (!servers.length) return { result: NO_OFFICE_GIVES_BUILDER_TOOLS, isError: true };
  const { tool: _, tool_use_id: __, agentId: ___, ...input } = e;
  try {
    const cwd = await $.session.cwd();
    const script = $.plugin.root.replace(/\\/g, "/") + "/dist/builder-tool.js";
    const r = await $.process.run(["node", script, "--session", await $.session.id(), "--cwd", cwd, "--tool", name], { cwd, stdin: JSON.stringify(input), timeoutMs: BUILDER_TOOL_TIMEOUT_MS });
    if (r.stdout.trim()) return r.exitCode === 0 ? { result: r.stdout.trim() } : { result: r.stdout.trim(), isError: true };
    $.ui.log(`isoplan: ${name}: ` + (r.stderr.trim() || `node exited with code ${r.exitCode}`), { to: "debug" });
  } catch (err) {
    $.ui.log(`isoplan: ${name} couldn't run: ` + String((err as Error)?.message ?? err), { to: "debug" });
  }
  return { result: BUILDER_TOOL_SCRIPT_FAILED, isError: true };
}
