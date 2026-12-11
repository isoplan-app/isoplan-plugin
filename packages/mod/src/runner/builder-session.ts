// An employee builder's session on its person's computer (isoplan-app#456, ADR 0015): the office's
// `employee-builder-session-start`, answered `employee-builder-session-started`.
//
// - Only for this computer's own person (`by`); for anyone else it is refused in words.
// - The employee's key comes from the office: its list of the employees this computer's person may
//   change (list_employees). One not on it is refused in words, as is a start the office didn't
//   answer that ask for in runner.json's `employees.builderToolWaitSeconds`.
// - It runs as a driven session (session.ts `startBuilder`) in the employee's builder folder
//   (employee-builder-folder.ts), on runner.json's `employees.builderModel`, as Isoplan's builder expert
//   (session.ts `builderArgs`: prompts/employee-builder-system.md as its system prompt, the builder's tools
//   alone, none of its person's CLAUDE.md, skills, plugins or other tools). Its first instruction is
//   prompts/employee-builder-session.md, with what the person typed.
// - Each of its processes gets the builder's tools (builder-tools.ts) from the runner's local MCP
//   endpoint (employee-tools.ts), as the MCP server EMPLOYEE_BUILDER_MCP_SERVER, its only one. Those
//   tools are allowed without a permission prompt. Each call goes to the office the session started from, naming the session and its
//   employee.
// - From then on it is driven by its session with the `drive` messages, as any driven session.
// - After each connection's first directory that says `employeeBuilder` (`linked`), each of that
//   office's builder's sessions the driver holds, with a process or without, is said again as
//   `employee-builder-session-started` with an id of its own: an office that restarted knows them
//   only from this, when no process of theirs runs to say hello.
// - A start from an employee creation suggestion's click (`employeeCreationSuggestion`,
//   isoplan-app#458) runs in the background: what the suggestion saw is written into the folder
//   first (what-the-suggestion-saw.ts) and given in its first instruction,
//   prompts/employee-builder-from-suggestion.md, since it has no tool that reads files, to build the job and save it only when nothing is
//   missing. A suggestion this computer no longer keeps is refused in words. Once that first turn
//   ends, `employee-creation-suggestion-build-ended` goes to the office once: `saved` when the job
//   has a save (read_job), else `left-unsaved-changes` when the turn ended done or its person stopped
//   it (they took the build over), else `failed` with why.
// - Each such build is kept in `file` from its start until the office's link took how it ended, so
//   a runner that closed or restarted meanwhile still says it: after the office's next first
//   directory, one already worked out goes then, and one whose first turn no longer runs here is
//   worked out then, `failed` as stopped unless the job has a save.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EmployeeBuilderSessionStartedMessageSchema, EmployeeCreationSuggestionBuildEndedMessageSchema, PROTOCOL_VERSION, type EmployeeBuilderSessionStartMessage, type EmployeeBuilderSessionStartedMessage, type EmployeeCreationSuggestionBuildEndedMessage } from "@isoplan/protocol";
import type { BuilderTools } from "./builder-tools.js";
import { readJson, writeJson } from "./expert-state.js";
import { employeeBuilderProject, writeEmployeeBuilderFolder } from "./employee-builder-folder.js";
import type { EmployeeCreationSuggestionSaw } from "./employee-creation-suggestions.js";
import type { EmployeeTools } from "./employee-tools.js";
import type { Rhythm } from "./jobs-started-by-hand.js";
import type { BuilderFirstTurnEnded, BuilderMcp, Driver } from "./session.js";
import { writeWhatTheSuggestionSaw } from "./what-the-suggestion-saw.js";

/** The name the builder's tools have in an employee builder's session: not the plugin's own `isoplan`, so the two never clash. */
export const EMPLOYEE_BUILDER_MCP_SERVER = "isoplan-employee-builder";

const NOT_YOURS = "This computer's Isoplan runs for someone else, so the employee builder's session wasn't started here.";
const NOT_FOUND = "The office doesn't list this employee as one you can change, so the employee builder's session wasn't started.";
const NO_ANSWER = "The office didn't say which employee this is in time, so the employee builder's session wasn't started. Try again in a moment.";
const NO_FOLDER = "The employee builder's folder couldn't be made on this computer, so its session wasn't started. Its runner log says why.";
const NO_SUGGESTION = "This computer no longer keeps what the suggestion saw, so the employee couldn't be built from it.";
const STOPPED = "Isoplan on your computer stopped before the agent finished building the employee.";

export interface BuilderSessionsOptions {
  claudeDir: string;
  /** Where each build from an employee creation suggestion is kept until the office took how it ended. */
  file: string;
  /** This computer's name, as its sessions' data layer names it. */
  machine: string;
  /** The runner's own person. */
  account: { id: string };
  ask: BuilderTools["ask"];
  driver: Pick<Driver, "startBuilder" | "builderSessionsOf">;
  model: () => Promise<string>;
  /** The first instruction, from prompts/employee-builder-session.md filled with these values. */
  prompt: (values: { employee: string; key: string; instruction: string }) => Promise<string>;
  /** What an employee creation suggestion of this computer saw, by its id; null for one it no longer keeps. */
  suggestion: (id: string) => EmployeeCreationSuggestionSaw | null;
  /** The first instruction of a start from a suggestion, from prompts/employee-builder-from-suggestion.md filled with these values. */
  promptFromSuggestion: (values: { employee: string; key: string; sessions: string; saw: string }) => Promise<string>;
  /** Sends to office `server` now; false when its link didn't take it. */
  send: (server: string, m: EmployeeBuilderSessionStartedMessage | EmployeeCreationSuggestionBuildEndedMessage) => boolean;
  log: (text: string) => void;
}

export interface BuilderSessions {
  /** Reads the builds from suggestions a runner before this one left. */
  load(): Promise<void>;
  /** Office `server` asked for an employee builder's session. */
  start(server: string, m: EmployeeBuilderSessionStartMessage): Promise<void>;
  /** Office `server`'s connection's first directory said `employeeBuilder`: its builder's sessions are said again, and how its builds from suggestions ended that it wasn't told yet. */
  linked(server: string): void;
}

/** A build from an employee creation suggestion, kept from its start until the office took how it ended. */
interface BuildFromSuggestion {
  server: string;
  /** Its start's id. */
  id: string;
  employee: string;
  suggestion: string;
  /** How its first turn ended, once it did. */
  turn?: BuilderFirstTurnEnded;
  /** What tells the office how the build ended, once worked out. */
  ended?: EmployeeCreationSuggestionBuildEndedMessage;
}

interface BuildsFile {
  version: 1;
  builds: BuildFromSuggestion[];
}

/** How often its person did the job by hand, in words. */
const rhythmWords = (rhythm: Rhythm) => (rhythm.kind === "days" ? `on ${rhythm.days} of the last 7 days` : `in each of the last ${rhythm.weeks} weeks`);

/** What the suggestion saw, in words: what started the job and how often. */
export const sawWords = (saw: Pick<EmployeeCreationSuggestionSaw, "skill" | "rhythm">) => `started it ${saw.skill ? `with the skill ${saw.skill}` : "with the same prompt"} ${rhythmWords(saw.rhythm)}`;

export function createBuilderSessions(o: BuilderSessionsOptions): BuilderSessions {
  let builds: BuildFromSuggestion[] = [];
  let writing: Promise<void> = Promise.resolve();
  const save = () => {
    const copy: BuildsFile = structuredClone({ version: 1, builds });
    writing = writing.then(() => writeJson(o.file, copy)).catch((err: Error) => o.log(`couldn't write ${o.file}: ${err.message}`));
  };
  const forget = (b: BuildFromSuggestion) => {
    builds = builds.filter((x) => x !== b);
    save();
  };
  // Builds whose first turn runs in this process, and builds whose ending is being worked out, by start id.
  const turning = new Set<string>();
  const working = new Set<string>();
  const say = (server: string, id: string, employee: string, started: { session: string } | { refused: string }) => {
    const parsed = EmployeeBuilderSessionStartedMessageSchema.safeParse({ type: "employee-builder-session-started", v: PROTOCOL_VERSION, id, employee, ...started });
    if (!parsed.success) return o.log(`employee-builder-session-started ${id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
    if (!o.send(server, parsed.data)) o.log(`${server}'s link didn't take employee-builder-session-started ${id}`);
  };
  const answer = (server: string, m: EmployeeBuilderSessionStartMessage, started: { session: string } | { refused: string }) => say(server, m.id, m.employee, started);
  const sayEnded = (b: BuildFromSuggestion, m: EmployeeCreationSuggestionBuildEndedMessage) => {
    if (o.send(b.server, m)) return forget(b);
    o.log(`${b.server}'s link didn't take employee-creation-suggestion-build-ended ${m.id}: it goes once the link is back`);
  };

  // How a build from a suggestion ended, worked out once its first turn did, and sent to the office.
  async function buildEnded(b: BuildFromSuggestion, turn: BuilderFirstTurnEnded): Promise<void> {
    working.add(b.id);
    try {
      const read = await o.ask(b.server, { tool: "read-job" }, b.employee);
      if (!read) return o.log(`the office didn't say whether employee ${b.employee} has a save, so how its build ended is worked out once it is linked again`);
      const saved = read.answer?.tool === "read-job" && read.answer.latest !== undefined;
      const how = saved ? { how: "saved" } : turn.outcome !== "failed" ? { how: "left-unsaved-changes" } : { how: "failed", why: turn.why ?? STOPPED };
      const parsed = EmployeeCreationSuggestionBuildEndedMessageSchema.safeParse({ type: "employee-creation-suggestion-build-ended", v: PROTOCOL_VERSION, id: b.id, employee: b.employee, ...how });
      if (!parsed.success) {
        o.log(`employee-creation-suggestion-build-ended ${b.id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
        return forget(b);
      }
      o.log(`the build of employee ${b.employee} from employee creation suggestion ${b.suggestion} ended: ${parsed.data.how}`);
      b.ended = parsed.data;
      save();
      sayEnded(b, parsed.data);
    } finally {
      working.delete(b.id);
    }
  }
  const settle = (b: BuildFromSuggestion, turn: BuilderFirstTurnEnded) => void buildEnded(b, turn).catch((err: Error) => o.log(`couldn't say how the build of employee ${b.employee} ended: ${err.message}`));

  return {
    async load() {
      const read = (await readJson(o.file)) as Partial<BuildsFile> | null;
      if (read?.version === 1 && Array.isArray(read.builds)) builds = read.builds;
    },
    async start(server, m) {
      if (m.by.id !== o.account.id) return answer(server, m, { refused: NOT_YOURS });
      const saw = m.employeeCreationSuggestion === undefined ? null : o.suggestion(m.employeeCreationSuggestion);
      if (m.employeeCreationSuggestion !== undefined && !saw) return answer(server, m, { refused: NO_SUGGESTION });
      const listed = await o.ask(server, { tool: "list-employees" });
      if (!listed) return answer(server, m, { refused: NO_ANSWER });
      const found = listed.answer?.tool === "list-employees" ? listed.answer.employees.find((e) => e.employee === m.employee) : undefined;
      if (!found) return answer(server, m, { refused: NOT_FOUND });
      const about = { server, employee: m.employee, key: found.key };
      let folder: string;
      let sessions = "";
      try {
        folder = await writeEmployeeBuilderFolder(o.claudeDir, about);
        if (saw) sessions = await fs.readFile(await writeWhatTheSuggestionSaw(o.claudeDir, folder, saw.sessions, `Its person ${sawWords(saw)}.`), "utf8");
      } catch (err) {
        o.log(`couldn't make the employee builder's folder for ${m.employee}: ${(err as Error).message}`);
        return answer(server, m, { refused: NO_FOLDER });
      }
      const instruction = saw
        ? await o.promptFromSuggestion({ employee: m.employee, key: found.key, sessions, saw: sawWords(saw) })
        : await o.prompt({ employee: m.employee, key: found.key, instruction: m.instruction ?? "" });
      const build: BuildFromSuggestion | null = m.employeeCreationSuggestion === undefined ? null : { server, id: m.id, employee: m.employee, suggestion: m.employeeCreationSuggestion };
      const started = (s: { session: string } | { refused: string }) => {
        if (build && "session" in s) {
          builds.push(build);
          turning.add(build.id);
          save();
        }
        answer(server, m, s);
      };
      const ended = build
        ? (turn: BuilderFirstTurnEnded) => {
            turning.delete(build.id);
            build.turn = turn;
            save();
            settle(build, turn);
          }
        : undefined;
      o.driver.startBuilder(server, { id: m.id, employee: m.employee, owner: m.by.id, folder, project: employeeBuilderProject(o.machine, about).id, model: await o.model(), instruction }, started, ended);
    },
    linked(server) {
      for (const { employee, session } of o.driver.builderSessionsOf(server)) say(server, randomUUID(), employee, { session });
      for (const b of builds.filter((x) => x.server === server && !turning.has(x.id) && !working.has(x.id))) {
        if (b.ended) sayEnded(b, b.ended);
        else settle(b, b.turn ?? { outcome: "failed", why: STOPPED });
      }
    },
  };
}

/** The builder's tools for one process of an employee builder's session: served by `tools`, each call handed to `call`, with the --mcp-config file that names them under `dir`. */
export async function builderMcpFor(dir: string, tools: Pick<EmployeeTools, "openBuilder">, employee: string, call: Parameters<EmployeeTools["openBuilder"]>[1]): Promise<BuilderMcp> {
  const served = tools.openBuilder(employee, call);
  const config = path.join(dir, `${randomUUID()}.json`);
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(config, JSON.stringify({ mcpServers: { [EMPLOYEE_BUILDER_MCP_SERVER]: { type: "http", url: served.url, headers: { Authorization: `Bearer ${served.token}` } } } }, null, 2) + "\n");
  } catch (err) {
    served.close();
    throw err;
  }
  return {
    config,
    allowedTools: [`mcp__${EMPLOYEE_BUILDER_MCP_SERVER}`],
    close() {
      served.close();
      void fs.rm(config, { force: true }).catch(() => {});
    },
  };
}
