// An employee builder's session on its person's computer (isoplan-app#456, ADR 0015): the office's
// `employee-builder-session-start`, answered `employee-builder-session-started`.
//
// - Only for this computer's own person (`by`); for anyone else it is refused in words.
// - The employee's key comes from the office: its list of the employees this computer's person may
//   change (list_employees). One not on it is refused in words, as is a start the office didn't
//   answer that ask for in runner.json's `employees.builderToolWaitSeconds`.
// - It runs as a driven session (session.ts `startBuilder`) in the employee's builder folder
//   (employee-builder-folder.ts), on runner.json's `employees.builderModel`. Its first instruction is
//   prompts/employee-builder-session.md, with what the person typed.
// - Each of its processes gets the builder's tools (builder-tools.ts) from the runner's local MCP
//   endpoint (employee-tools.ts), as the MCP server EMPLOYEE_BUILDER_MCP_SERVER, beside the person's
//   own settings and plugins: it is their session. Those tools are allowed without a permission
//   prompt. Each call goes to the office the session started from, naming the session and its
//   employee.
// - From then on it is driven by its session with the `drive` messages, as any driven session.
// - After each connection's first directory that says `employeeBuilder` (`linked`), each of that
//   office's builder's sessions the driver holds, with a process or without, is said again as
//   `employee-builder-session-started` with an id of its own: an office that restarted knows them
//   only from this, when no process of theirs runs to say hello.

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EmployeeBuilderSessionStartedMessageSchema, PROTOCOL_VERSION, type EmployeeBuilderSessionStartMessage, type EmployeeBuilderSessionStartedMessage } from "@isoplan/protocol";
import type { BuilderTools } from "./builder-tools.js";
import { employeeBuilderProject, writeEmployeeBuilderFolder } from "./employee-builder-folder.js";
import type { EmployeeTools } from "./employee-tools.js";
import type { BuilderMcp, Driver } from "./session.js";

/** The name the builder's tools have in an employee builder's session: not the plugin's own `isoplan`, so the two never clash. */
export const EMPLOYEE_BUILDER_MCP_SERVER = "isoplan-employee-builder";

const NOT_YOURS = "This computer's Isoplan runs for someone else, so the employee builder's session wasn't started here.";
const NOT_FOUND = "The office doesn't list this employee as one you can change, so the employee builder's session wasn't started.";
const NO_ANSWER = "The office didn't say which employee this is in time, so the employee builder's session wasn't started. Try again in a moment.";
const NO_FOLDER = "The employee builder's folder couldn't be made on this computer, so its session wasn't started. Its runner log says why.";

export interface BuilderSessionsOptions {
  claudeDir: string;
  /** This computer's name, as its sessions' data layer names it. */
  machine: string;
  /** The runner's own person. */
  account: { id: string };
  ask: BuilderTools["ask"];
  driver: Pick<Driver, "startBuilder" | "builderSessionsOf">;
  model: () => Promise<string>;
  /** The first instruction, from prompts/employee-builder-session.md filled with these values. */
  prompt: (values: { employee: string; key: string; instruction: string }) => Promise<string>;
  /** Sends the answer to office `server` now; false when its link didn't take it. */
  send: (server: string, m: EmployeeBuilderSessionStartedMessage) => boolean;
  log: (text: string) => void;
}

export interface BuilderSessions {
  /** Office `server` asked for an employee builder's session. */
  start(server: string, m: EmployeeBuilderSessionStartMessage): Promise<void>;
  /** Office `server`'s connection's first directory said `employeeBuilder`: its builder's sessions are said again. */
  linked(server: string): void;
}

export function createBuilderSessions(o: BuilderSessionsOptions): BuilderSessions {
  const say = (server: string, id: string, employee: string, started: { session: string } | { refused: string }) => {
    const parsed = EmployeeBuilderSessionStartedMessageSchema.safeParse({ type: "employee-builder-session-started", v: PROTOCOL_VERSION, id, employee, ...started });
    if (!parsed.success) return o.log(`employee-builder-session-started ${id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
    if (!o.send(server, parsed.data)) o.log(`${server}'s link didn't take employee-builder-session-started ${id}`);
  };
  const answer = (server: string, m: EmployeeBuilderSessionStartMessage, started: { session: string } | { refused: string }) => say(server, m.id, m.employee, started);

  return {
    async start(server, m) {
      if (m.by.id !== o.account.id) return answer(server, m, { refused: NOT_YOURS });
      const listed = await o.ask(server, { tool: "list-employees" });
      if (!listed) return answer(server, m, { refused: NO_ANSWER });
      const found = listed.answer?.tool === "list-employees" ? listed.answer.employees.find((e) => e.employee === m.employee) : undefined;
      if (!found) return answer(server, m, { refused: NOT_FOUND });
      const about = { server, employee: m.employee, key: found.key };
      let folder: string;
      try {
        folder = await writeEmployeeBuilderFolder(o.claudeDir, about);
      } catch (err) {
        o.log(`couldn't make the employee builder's folder for ${m.employee}: ${(err as Error).message}`);
        return answer(server, m, { refused: NO_FOLDER });
      }
      const instruction = await o.prompt({ employee: m.employee, key: found.key, instruction: m.instruction ?? "" });
      o.driver.startBuilder(server, { id: m.id, employee: m.employee, owner: m.by.id, folder, project: employeeBuilderProject(o.machine, about).id, model: await o.model(), instruction }, (started) => answer(server, m, started));
    },
    linked(server) {
      for (const { employee, session } of o.driver.builderSessionsOf(server)) say(server, randomUUID(), employee, { session });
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
