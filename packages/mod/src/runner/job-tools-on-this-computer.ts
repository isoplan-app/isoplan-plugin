// The tools a job names that are its owner's own, found on this computer (isoplan-app#341): each MCP
// tool's server, as its owner connected it to Claude Code, and each skill's folder or command file.
// A tool this computer doesn't have is refused, with why: before a job made on the floor is written
// (make-an-employee.ts), and as each of an employee's processes starts (employee.ts), so a grounding
// fails with it and isn't tried again until its job file changes or its owner tries again.
//
// - An MCP tool, `mcp__<server>__<tool>`, names one of its owner's own MCP servers, as Claude Code
//   reads them from its global config (`claude mcp add`; .claude.json in CLAUDE_CONFIG_DIR, else in
//   the home folder): local scope for the job's checkout first, then user scope. Its entry goes as it
//   is into the process's own MCP config beside Isoplan's, and Claude Code connects it with its
//   owner's own sign-in. Or it names one of their claude.ai connectors (`mcp__claude_ai_<name>__…`),
//   one this computer's Claude Code has connected: Claude Code then loads this computer's connectors,
//   every other one's tools disallowed (employee-claude.ts). A plugin's MCP server is refused: add it
//   as an MCP server of their own. Whether the server lists the tool is checked as each process
//   starts, from its first init.
// - A skill, `Skill(<name>)`: `<plugin>:<name>` is an installed plugin's, whose folder is loaded with
//   `--plugin-dir`, called by that name; `<name>` is its owner's own (~/.claude/skills/<name>/ or
//   ~/.claude/commands/<name>.md) or its project's (.claude/skills/<name>/ or .claude/commands/<name>.md
//   in the job's checkout), copied before each process into a plugin of the process's own, `owner`,
//   and called `owner:<name>`.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { JOB_BUILT_IN_TOOLS, type Job } from "@isoplan/protocol";

/** The plugin a process's copies of its owner's skills load as: `Skill(outreach)` is called `owner:outreach`. */
export const OWNER_SKILLS_PLUGIN = "owner";

/** One skill a job names, as found here: its plugin's folder, or the folder or command file copied. */
export type SkillHere = { listed: string; called: string } & ({ kind: "plugin"; pluginDir: string } | { kind: "folder" | "command"; from: string });

/** One list of a job's tools, as this computer has them. */
export interface JobToolsHere {
  builtIns: string[];
  /** Each of its owner's own MCP servers named, by its name, as their config has it. */
  servers: Record<string, unknown>;
  mcpTools: string[];
  skills: SkillHere[];
}

/** A job's tools, its runs' and after approval's, as this computer has them. */
export interface EmployeeJobToolsHere {
  run: JobToolsHere;
  afterApproval: JobToolsHere | null;
  /** This computer's claude.ai connectors the job doesn't name, by their names: disallowed when it names one. */
  otherConnectors: string[];
}

export type Found<T> = { ok: true; here: T } | { ok: false; tool: string; why: string };

export interface JobToolsPlaces {
  /** Claude Code's global config file. */
  claudeConfigFile: string;
  /** The Claude folder: skills, commands and installed plugins. */
  claudeDir: string;
  /** The job's checkout of its project. */
  repo: string;
}

/** Where Claude Code keeps its global config and the person's skills, for the environment its processes run in. */
export function jobToolsPlaces(env: Record<string, string | undefined>, repo: string): JobToolsPlaces {
  const configDir = env.CLAUDE_CONFIG_DIR;
  return { claudeConfigFile: path.join(configDir || os.homedir(), ".claude.json"), claudeDir: configDir || path.join(os.homedir(), ".claude"), repo };
}

/** A server's name as Claude Code writes it in its tools' names: `claude.ai Gmail` is `claude_ai_Gmail`. */
export const mcpNameOf = (server: string) => server.replace(/[^A-Za-z0-9_-]/g, "_");

const MCP_TOOL = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_-]+)$/;
const SKILL_TOOL = /^Skill\(([^()]*)\)$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const samePath = (a: string, b: string) => {
  const norm = (p: string) => path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};
const exists = (p: string) => fs.stat(p).then(() => true, () => false);

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}

// The MCP server a tool's name names: its owner's own, local scope first.
function serverOf(config: Record<string, unknown>, repo: string, name: string): { name: string; entry: unknown } | null {
  const projects = isObject(config.projects) ? config.projects : {};
  const local = Object.entries(projects).find(([p]) => samePath(p, repo))?.[1];
  for (const servers of [isObject(local) ? local.mcpServers : undefined, config.mcpServers]) {
    if (!isObject(servers)) continue;
    const found = Object.entries(servers).find(([n]) => mcpNameOf(n) === name);
    if (found) return { name: found[0], entry: found[1] };
  }
  return null;
}

const connectorsOf = (config: Record<string, unknown>) => (Array.isArray(config.claudeAiMcpEverConnected) ? config.claudeAiMcpEverConnected.filter((c): c is string => typeof c === "string") : []);

async function skillOf(listed: string, o: JobToolsPlaces): Promise<SkillHere | null> {
  const colon = listed.indexOf(":");
  if (colon >= 0) {
    const plugin = listed.slice(0, colon);
    const name = listed.slice(colon + 1);
    const installed = (await readJson(path.join(o.claudeDir, "plugins", "installed_plugins.json"))) as { plugins?: Record<string, { installPath?: string }[]> } | null;
    for (const [id, installs] of Object.entries(installed?.plugins ?? {})) {
      if (id.split("@")[0] !== plugin) continue;
      for (const { installPath } of installs ?? []) {
        if (installPath && ((await exists(path.join(installPath, "skills", name, "SKILL.md"))) || (await exists(path.join(installPath, "commands", `${name}.md`))))) return { listed, called: listed, kind: "plugin", pluginDir: installPath };
      }
    }
    return null;
  }
  for (const base of [o.claudeDir, path.join(o.repo, ".claude")]) {
    if (await exists(path.join(base, "skills", listed, "SKILL.md"))) return { listed, called: `${OWNER_SKILLS_PLUGIN}:${listed}`, kind: "folder", from: path.join(base, "skills", listed) };
    if (await exists(path.join(base, "commands", `${listed}.md`))) return { listed, called: `${OWNER_SKILLS_PLUGIN}:${listed}`, kind: "command", from: path.join(base, "commands", `${listed}.md`) };
  }
  return null;
}

// Each of `tools` as this computer has it, or the first it lacks, with why.
async function toolsHere(tools: readonly string[], o: JobToolsPlaces, config: Record<string, unknown>): Promise<Found<JobToolsHere>> {
  const here: JobToolsHere = { builtIns: [], servers: {}, mcpTools: [], skills: [] };
  for (const tool of tools) {
    if ((JOB_BUILT_IN_TOOLS as readonly string[]).includes(tool)) {
      here.builtIns.push(tool);
      continue;
    }
    const mcp = MCP_TOOL.exec(tool);
    if (mcp) {
      const name = mcp[1]!;
      if (name.startsWith("claude_ai_")) {
        if (!connectorsOf(config).some((c) => mcpNameOf(c) === name)) return { ok: false, tool, why: `${tool}: this computer's Claude Code has no claude.ai connector ${name.slice("claude_ai_".length)} connected; connect it in Claude, or name a tool you have` };
      } else if (name.startsWith("plugin_")) {
        return { ok: false, tool, why: `${tool} is a plugin's MCP server's, which an employee can't load: add that server as your own with claude mcp add, and name its tool` };
      } else {
        const server = serverOf(config, o.repo, name);
        if (!server) return { ok: false, tool, why: `${tool}: this computer has no MCP server of yours named ${name}; add it with claude mcp add, or name a tool you have` };
        here.servers[server.name] = server.entry;
      }
      here.mcpTools.push(tool);
      continue;
    }
    const listed = SKILL_TOOL.exec(tool)?.[1];
    const skill = listed ? await skillOf(listed, o) : null;
    if (!skill) return { ok: false, tool, why: `${tool}: this computer has no skill or command of yours named ${listed ?? tool}` };
    here.skills.push(skill);
  }
  return { ok: true, here };
}

/** Several lists of a job's tools, by name, as this computer has them. */
export interface JobToolListsHere {
  lists: Record<string, JobToolsHere>;
  /** This computer's claude.ai connectors no list names, by their names. */
  otherConnectors: string[];
}

/**
 * Each of a job's lists of tools as this computer has them, in their order, or the first tool one
 * lacks, with why: a card-made job's runs' and after approval's, or each AI and tool step's of a
 * flowchart job. A job with no repo is looked up with its own folder as `o.repo`, which no local
 * scope or project skill names, so only user scope, connectors and skills are found.
 */
export async function toolListsOnThisComputer(lists: Readonly<Record<string, readonly string[]>>, o: JobToolsPlaces): Promise<Found<JobToolListsHere>> {
  const config = ((await readJson(o.claudeConfigFile)) as Record<string, unknown> | null) ?? {};
  const here: Record<string, JobToolsHere> = {};
  for (const [name, tools] of Object.entries(lists)) {
    const found = await toolsHere(tools, o, config);
    if (!found.ok) return found;
    here[name] = found.here;
  }
  const named = new Set(Object.values(lists).flatMap((tools) => tools.map((t) => MCP_TOOL.exec(t)?.[1])));
  return { ok: true, here: { lists: here, otherConnectors: connectorsOf(config).filter((c) => !named.has(mcpNameOf(c))) } };
}

/** A job's tools, its runs' and after approval's, as this computer has them, or the first it lacks, with why. */
export async function jobToolsOnThisComputer(job: Pick<Job, "tools" | "afterApproval">, o: JobToolsPlaces): Promise<Found<EmployeeJobToolsHere>> {
  const found = await toolListsOnThisComputer({ run: job.tools, ...(job.afterApproval && { afterApproval: job.afterApproval.tools }) }, o);
  if (!found.ok) return found;
  const { lists, otherConnectors } = found.here;
  return { ok: true, here: { run: lists.run!, afterApproval: lists.afterApproval ?? null, otherConnectors } };
}

/** A process's own plugin of its owner's skills, in `dir`: a copy of each skill or command it names; null when there is none to copy. */
export async function writeOwnerSkillsPlugin(dir: string, skills: readonly SkillHere[]): Promise<string | null> {
  const copied = skills.filter((s): s is SkillHere & { kind: "folder" | "command" } => s.kind !== "plugin");
  if (!copied.length) return null;
  await fs.mkdir(path.join(dir, ".claude-plugin"), { recursive: true });
  await fs.writeFile(path.join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: OWNER_SKILLS_PLUGIN, description: "Its owner's own skills an employee's job names, copied by Isoplan." }, null, 2) + "\n");
  for (const s of copied) {
    if (s.kind === "folder") await fs.cp(s.from, path.join(dir, "skills", s.listed), { recursive: true });
    else await fs.mkdir(path.join(dir, "commands"), { recursive: true }).then(() => fs.copyFile(s.from, path.join(dir, "commands", `${s.listed}.md`)));
  }
  return dir;
}
