// An employee builder's agent's tools (isoplan-app#456, ADR 0015; protocol `employee-builder-request`,
// answered `employee-builder-answer`): one tool for each thing a person can do in the builder, the
// asks of EmployeeBuilderAskSchema it offers (builder-tool-definitions.ts). The builder's own session gets them from the runner's
// local MCP endpoint, and any other Claude Code session connected to the office through the hooks
// module; both call `call`, so the two can't drift.
//
// - The definitions are fixed text, the same bytes for every session (builder-tool-definitions.ts). A tool's name is its ask's,
//   with `_` for `-`. Every ask about an employee takes `employee`, its id from list_employees; in the
//   builder's own session it may be left out, and is the employee that session builds.
// - What the agent gives is parsed with the protocol's schemas first: one that doesn't fit is told in
//   words, path and all, and nothing is sent.
// - Checked before it leaves (ADR 0015): every text in change_job's operation and make_employee's
//   name against the secret and personal-data patterns, and say_stage's stages against the secret
//   patterns. On a match nothing is sent, and the agent is told which field, so it writes it again;
//   the pattern is named in this computer's runner log. While the patterns can't be read nothing is
//   sent.
// - It goes through the office's link only while that link carries the family
//   (builder-employee-link.ts), offered again every SEND_AGAIN_MS while the link doesn't take it, and
//   is waited for up to runner.json's `employees.builderToolWaitSeconds`, longer than the office waits
//   for a computer to start a run. Nothing is queued: an ask not answered by then is told so.
// - The office's answer, or its refusal, goes back to the agent in words, with what is missing as the
//   check says it, the same words the builder page shows.

import { randomUUID } from "node:crypto";
import { EmployeeBuilderAskSchema, EmployeeBuilderRequestMessageSchema, PROTOCOL_VERSION, type EmployeeBuilderAnswer, type EmployeeBuilderAnswerMessage, type EmployeeBuilderAsk, type EmployeeBuilderRefusal, type EmployeeBuilderRequestMessage, type FlowchartJobProblem } from "@isoplan/protocol";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import { ABOUT_NO_EMPLOYEE, type BuilderTool } from "./builder-tool-definitions.js";
import { SEND_AGAIN_MS } from "./employee-storage-client.js";
import { UNREADABLE } from "./scan.js";
import type { CheckBeforeItLeaves } from "./what-was-learned-before-it-leaves.js";

type Tool = BuilderTool;

export { BUILDER_TOOLS } from "./builder-tool-definitions.js";

/** Where an ask comes from: the office it goes to, the session that asked, and the employee that session builds, in the builder's own session. */
export interface BuilderToolsWhere {
  server: string;
  session?: string;
  employee?: string;
}

/** What the agent is told: `isError` when nothing was done. */
export interface BuilderToolTold {
  text: string;
  isError?: true;
}

export interface BuilderToolsOptions {
  /** Sends one message of the family to office `server` now; false when its link didn't take it. */
  send: (server: string, m: RunnerEmployeeBuilderMessage) => boolean;
  /** The secret pattern `text` matches, UNREADABLE, or null. */
  scan: (text: string) => Promise<string | null>;
  /** The secret and personal-data check, for an agent's change to a job. */
  check: (thing: { text: string; files: { path: string }[] }) => Promise<CheckBeforeItLeaves>;
  waitSeconds: () => Promise<number>;
  log: (text: string) => void;
}

export interface BuilderTools {
  /** Calls tool `name` with what the agent gave, from `where`, and waits for the office. */
  call(where: BuilderToolsWhere, name: string, input: Record<string, unknown>): Promise<BuilderToolTold>;
  /** Asks office `server` for this computer's own person, as a tool does, without a session, about `employee` when the ask names one: its answer or refusal, or null when none came in time. */
  ask(server: string, ask: EmployeeBuilderAsk, employee?: string): Promise<EmployeeBuilderAnswerMessage | null>;
  /** Office `server` answered an ask. */
  answered(server: string, m: EmployeeBuilderAnswerMessage): void;
}

const TOOL_BY_NAME = new Map<string, Tool>(EmployeeBuilderAskSchema.options.map((o) => [o.shape.tool.value.replaceAll("-", "_"), o.shape.tool.value]));

const json = (value: unknown) => JSON.stringify(value, null, 2);
const lines = (...parts: (string | false | undefined)[]) => parts.filter((p): p is string => !!p).join("\n");
const missing = (problems: readonly FlowchartJobProblem[]) =>
  problems.length ? `What is missing:\n${problems.map((p) => `- ${p.says}${p.step || p.field ? ` (${[p.step && `step ${p.step}`, p.field && `field ${p.field}`].filter(Boolean).join(", ")})` : ""}`).join("\n")}` : "Nothing is missing: the job can run.";

/** The office's answer in words. */
function toldOf(a: EmployeeBuilderAnswer): string {
  switch (a.tool) {
    case "list-employees":
      return lines(`Employees you may change:\n${json(a.employees)}`, `Offices you may make one in:\n${json(a.offices)}`);
    case "make-employee":
      return `Made ${a.key}, off and with nothing saved. Its id is ${a.employee}; your unsaved changes are at rev ${a.rev}.`;
    case "list-job-templates":
      return a.templates.length ? `Job templates:\n${json(a.templates)}` : "The office has no job templates yet.";
    case "start-from-job-template":
      return lines(`Your unsaved changes are the job template's flowchart now, at rev ${a.rev}. Its stages:\n${json(a.stages)}`, missing(a.problems));
    case "read-job": {
      const { tool: _, problems, ...job } = a;
      return lines(`The job as you have it, at rev ${a.rev}:\n${json(job)}`, missing(problems));
    }
    case "change-job":
      return lines(`Changed: your unsaved changes are at rev ${a.rev} now. Steps changed: ${a.changed.join(", ") || "none"}.`, missing(a.problems));
    case "check-job":
      return missing(a.problems);
    case "list-tools":
      return a.tools.length ? `Tools connected on that computer:\n${json(a.tools)}` : "That computer has no tools connected that the office knows of.";
    case "save":
      return `Saved, as save ${a.save}. The employee runs this job now.`;
    case "set-on":
      return a.on ? "The employee is on." : "The employee is off.";
    case "start-trial-run":
      return `Trial run ${a.run} started. Read its record with read_run_record.`;
    case "run-now":
      return `Run ${a.run} started. Read its record with read_run_record.`;
    case "read-run-record": {
      const { tool: _, ...record } = a;
      return `The run's record:\n${json(record)}`;
    }
    case "say-stage":
      return "The person sees the stages beside the conversation.";
  }
}

/** The office's refusal in words. */
function refusalOf(r: EmployeeBuilderRefusal): string {
  return lines(
    r.says,
    r.rev !== undefined && `Your unsaved changes are at rev ${r.rev} now.`,
    r.latest && `The latest save is ${r.latest.save}, by ${r.latest.by.name || r.latest.by.id} at ${r.latest.at}. To save over it, save with over: ${r.latest.save}.`,
    r.problems && missing(r.problems),
  );
}

/** Every text in `value`, with its path from `at`. */
function textsIn(value: unknown, at: string): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path: at, text: value }];
  if (Array.isArray(value)) return value.flatMap((v, i) => textsIn(v, `${at}.${i}`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => textsIn(v, `${at}.${k}`));
  return [];
}

export function createBuilderTools(o: BuilderToolsOptions): BuilderTools {
  const waiting = new Map<string, { server: string; answer: (m: EmployeeBuilderAnswerMessage) => void }>();
  const error = (text: string): BuilderToolTold => ({ text, isError: true });

  // The first field of `ask` that matches a pattern, with which kind; UNREADABLE while the patterns can't be read; or null.
  async function matchIn(ask: EmployeeBuilderAsk): Promise<{ path: string; pattern: string; personal?: true } | typeof UNREADABLE | null> {
    if (ask.tool === "say-stage") {
      for (const { path, text } of textsIn(ask.stages, "stages")) {
        const hit = await o.scan(text);
        if (hit === UNREADABLE) return UNREADABLE;
        if (hit) return { path, pattern: hit };
      }
      return null;
    }
    const checked = ask.tool === "make-employee" ? textsIn(ask.name, "name") : ask.tool === "change-job" ? textsIn(ask.operation, "operation") : [];
    for (const { path, text } of checked) {
      const r = await o.check({ text, files: [] });
      if ("unreadable" in r) return UNREADABLE;
      if ("matched" in r) return { path, pattern: r.pattern, ...(r.matched === "personal-data" && { personal: true as const }) };
    }
    return null;
  }

  async function call(where: BuilderToolsWhere, name: string, input: Record<string, unknown>): Promise<BuilderToolTold> {
    const tool = TOOL_BY_NAME.get(name);
    if (!tool) return error(`There is no tool ${name} here.`);
    const { employee: named, ...rest } = input;
    if (named !== undefined && typeof named !== "string") return error("Give the employee by its id, from list_employees.");
    const asked = EmployeeBuilderAskSchema.safeParse({ ...rest, tool });
    if (!asked.success) {
      const issue = asked.error.issues[0]!;
      return error(`Nothing was sent: ${[...issue.path.map(String), issue.message].join(": ")}.`);
    }
    const employee = ABOUT_NO_EMPLOYEE.has(tool) ? undefined : (named ?? where.employee);
    if (!ABOUT_NO_EMPLOYEE.has(tool) && employee === undefined) return error(`Name the employee: give its id as employee, from list_employees.`);
    const parsed = EmployeeBuilderRequestMessageSchema.safeParse({ type: "employee-builder-request", v: PROTOCOL_VERSION, id: randomUUID(), ...(where.session !== undefined && { session: where.session }), ...(employee !== undefined && { employee }), ask: asked.data });
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      return error(`Nothing was sent: ${[...issue.path.map(String), issue.message].join(": ")}.`);
    }
    const m = parsed.data;
    const unreadable = "The secret or personal-data patterns on this computer can't be read, so nothing was sent.";
    const hit = await matchIn(m.ask);
    if (hit === UNREADABLE) return error(unreadable);
    if (hit) {
      o.log(`an employee builder's agent's ${name}: ${hit.path} matched the ${hit.personal ? "personal-data" : "secret"} pattern ${hit.pattern}, so nothing was sent`);
      return error(`Nothing was sent: ${hit.path} looks like it holds ${hit.personal ? "personal data" : "a secret"}. Write it again without that.`);
    }
    const seconds = await o.waitSeconds();
    const relayed = await relay(where.server, m, seconds);
    if (relayed === "unreached") return error(`The office couldn't be reached within ${seconds} seconds, so nothing was sent.`);
    if (relayed === "unanswered") return error(`The office didn't answer within ${seconds} seconds. Read the job again before you go on.`);
    return relayed.answer ? { text: toldOf(relayed.answer) } : error(refusalOf(relayed.refused!));
  }

  // Sends `m` to office `server`, offered again while its link doesn't take it, and waits up to `seconds` for its answer.
  function relay(server: string, m: EmployeeBuilderRequestMessage, seconds: number): Promise<EmployeeBuilderAnswerMessage | "unreached" | "unanswered"> {
    return new Promise((resolve) => {
      let sent = false;
      const done = (result: EmployeeBuilderAnswerMessage | "unreached" | "unanswered") => {
        if (!waiting.delete(m.id)) return;
        clearTimeout(timer);
        clearInterval(again);
        resolve(result);
      };
      const offer = () => {
        if (!sent && waiting.has(m.id)) sent = o.send(server, m);
      };
      waiting.set(m.id, { server, answer: done });
      const timer = setTimeout(() => done(sent ? "unanswered" : "unreached"), seconds * 1000);
      const again = setInterval(offer, SEND_AGAIN_MS);
      offer();
    });
  }

  return {
    call,
    async ask(server, ask, employee) {
      const relayed = await relay(server, { type: "employee-builder-request", v: PROTOCOL_VERSION, id: randomUUID(), ...(employee !== undefined && { employee }), ask }, await o.waitSeconds());
      return typeof relayed === "string" ? null : relayed;
    },
    answered(server, m) {
      const w = waiting.get(m.id);
      if (!w) return o.log(`${server} answered an employee builder's agent's ask that nothing here waits for (${m.id})`);
      if (w.server !== server) return o.log(`${server} answered an employee builder's agent's ask that went to ${w.server}, so it is not taken`);
      w.answer(m);
    },
  };
}
