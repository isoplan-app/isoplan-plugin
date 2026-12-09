// This computer's builder-made employees and one office server (isoplan-app#450): one of these per
// office in config.json, beside that office's record link (expert-record-link.ts), which hands it
// the office's messages of the "Employee builder" family in order.
//
// - The gate: nothing of the family goes on a connection whose first `expert-directory` didn't say
//   `employeeBuilder`, and nothing the office sends on one is acted on. No listing is needed first:
//   a builder-made employee has no expert record.
// - `computer-job-defaults`: after each connection's first directory, then whenever runner.json's
//   values change (looked at every `checkMs`).
// - `connected-tools`: the list of the tools connected on this computer (connected-tools-here.ts),
//   after each connection's first directory, which also asks for it to be read again, and on each
//   change.
// - `employee-job` is applied by the registry (builder-employees.ts) and answered
//   `employee-job-applied`; `employees-on-this-computer` removes the employees of this office it
//   doesn't list. An answer the link doesn't take is not kept: the office sends the job again on its
//   next link.
// - What waits at a review step (flowchart-step-review.ts): it sends `employee-review-waiting` and
//   `employee-reviews-still-waiting` through `sendNow`, and both again after each connection's first
//   directory; `employee-review-waiting-received` and `employee-review-answered` go to it, and each
//   answer is answered `employee-review-answer-applied`, which, not taken, the office's next sending
//   of the answer gets again.
// - Run now (`employee-run-now`, isoplan-app#451) and a trial run (`employee-trial-run`) go to the
//   runs (builder-employee-runs.ts) and are answered `employee-run-started`; an answer the link
//   doesn't take is lost, and the office, which waits a short time for it, tells its owner it had
//   none. `employees-on-this-computer` also ends the trial runs of each employee it doesn't list.
// - The record of each run (flowchart-run-record.ts) goes through `sendNow` as it is cut, and every
//   piece the office hasn't got again after each connection's first directory;
//   `employee-run-record-received` goes to it.
// - A run's requests to its employee's storage (employee-storage-client.ts) go through `sendNow`;
//   each `employee-storage-answer` goes to it.
// - An employee builder's agent's asks with its tools (builder-tools.ts, isoplan-app#456) go through
//   `sendNow`; each `employee-builder-answer` goes to them. `employee-builder-session-start` goes to
//   the builder's sessions (builder-session.ts), which answer `employee-builder-session-started`
//   through `sendNow`, and say each one held again after each connection's first directory.
// - Every message is parsed with its protocol schema before it is sent; one that fails is logged and
//   not sent.

import { ComputerJobDefaultsMessageSchema, ConnectedToolsMessageSchema, EmployeeJobAppliedMessageSchema, EmployeeReviewAnswerAppliedMessageSchema, EmployeeRunStartedMessageSchema, PROTOCOL_VERSION, type ComputerJobDefaults, type ConnectedTool } from "@isoplan/protocol";
import type { RunnerEmployeeBuilderMessage } from "../data-layer/link.js";
import type { BuilderEmployeeRuns } from "./builder-employee-runs.js";
import type { BuilderEmployees } from "./builder-employees.js";
import type { BuilderSessions } from "./builder-session.js";
import type { BuilderTools } from "./builder-tools.js";
import type { ConnectedToolsHere } from "./connected-tools-here.js";
import type { EmployeesSettings } from "./employee.js";
import type { EmployeeStorageClient } from "./employee-storage-client.js";
import type { ExpertRecordLink } from "./expert-record-link.js";
import type { FlowchartRunRecords } from "./flowchart-run-record.js";
import type { FlowchartReviews } from "./flowchart-step-review.js";

/** This computer's defaults for a builder-made employee's job, from runner.json's `employees` block. */
export const computerJobDefaultsOf = (s: EmployeesSettings): ComputerJobDefaults => ({
  runMinutes: s.runMinutes,
  dayMinutes: s.dayMinutes,
  runTokens: s.runTokens,
  dayTokens: s.dayTokens,
  stepTries: s.stepTries,
  reviewWaitsForHours: s.reviewWaitsForHours,
});

export interface BuilderEmployeeLinkOptions {
  server: string;
  recordLink: Pick<ExpertRecordLink, "open" | "directory" | "onDirectory" | "onEmployeeBuilderMessage">;
  employees: Pick<BuilderEmployees, "apply" | "listed">;
  defaults: () => Promise<ComputerJobDefaults>;
  connectedTools: Pick<ConnectedToolsHere, "refresh" | "current" | "onChange">;
  /** What waits at review steps on this computer; without it, its messages are logged as not handled. */
  reviews?: Pick<FlowchartReviews, "linked" | "received" | "answered">;
  /** Its runs, which Run now starts; without them, Run now is logged as not handled. */
  runs?: Pick<BuilderEmployeeRuns, "runNow" | "trialRun" | "trialRunsListed">;
  /** The record of its runs; without it, what the office says of it is logged as not handled. */
  records?: Pick<FlowchartRunRecords, "linked" | "received">;
  /** Its runs' requests to their employee's storage; without it, an answer is logged as not handled. */
  storage?: Pick<EmployeeStorageClient, "answered">;
  /** An employee builder's agent's asks; without them, an answer is logged as not handled. */
  builderTools?: Pick<BuilderTools, "answered">;
  /** An employee builder's sessions; without them, a start is logged as not handled. */
  builderSessions?: Pick<BuilderSessions, "start" | "linked">;
  send: (m: RunnerEmployeeBuilderMessage) => boolean;
  log: (text: string) => void;
  checkMs: number;
}

export interface BuilderEmployeeLink {
  onOpen(): void;
  onClose(): void;
  stop(): void;
  /** Whether this connection carries the family now. */
  open(): boolean;
  /** Sends one message of the family now if the gate is open; false when it couldn't. */
  sendNow(m: RunnerEmployeeBuilderMessage): boolean;
}

export function createBuilderEmployeeLink(o: BuilderEmployeeLinkOptions): BuilderEmployeeLink {
  let says: boolean | null = null;
  let stopped = false;
  let lastDefaults: string | null = null;
  let saidBadDefaults: string | null = null;
  let lastTools: string | null = null;

  // Until this connection's directory listeners run, which wait in the record link's order (behind an
  // expert's clone, say), the directory the record link has taken already says it: a run's requests
  // to its employee's storage, and their answers, don't wait for them.
  const open = () => !stopped && (says ?? (o.recordLink.open() && o.recordLink.directory()?.employeeBuilder === true)) === true;

  async function sendDefaults() {
    if (!open()) return;
    const m = { type: "computer-job-defaults" as const, v: PROTOCOL_VERSION, ...(await o.defaults()) };
    const text = JSON.stringify(m);
    if (!open() || text === lastDefaults) return;
    const parsed = ComputerJobDefaultsMessageSchema.safeParse(m);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!;
      if (saidBadDefaults !== text) o.log(`runner.json's employees.${issue.path.join(".")} doesn't fit the protocol (${issue.message}), so this computer's job defaults aren't sent to ${o.server}`);
      saidBadDefaults = text;
      return;
    }
    if (o.send(parsed.data)) lastDefaults = text;
  }
  const defaults = () => void sendDefaults().catch((err: Error) => o.log(`couldn't send this computer's job defaults to ${o.server}: ${err.message}`));

  // The list as last read, unless this connection has it already.
  function sendTools(tools: ConnectedTool[] | null) {
    if (!open() || tools === null) return;
    const m = { type: "connected-tools" as const, v: PROTOCOL_VERSION, tools };
    const text = JSON.stringify(m);
    if (text === lastTools) return;
    const parsed = ConnectedToolsMessageSchema.safeParse(m);
    if (!parsed.success) return o.log(`the list of tools connected on this computer doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent to ${o.server}`);
    if (o.send(parsed.data)) lastTools = text;
  }
  o.connectedTools.onChange(sendTools);

  o.recordLink.onDirectory(() => {
    if (says !== null) return;
    says = o.recordLink.directory()?.employeeBuilder === true;
    defaults();
    if (!open()) return;
    sendTools(o.connectedTools.current());
    void o.connectedTools.refresh().then(sendTools);
    o.reviews?.linked(o.server);
    o.records?.linked(o.server);
    o.builderSessions?.linked(o.server);
  });

  o.recordLink.onEmployeeBuilderMessage((m) => {
    if (stopped) return;
    if (!open()) return o.log(`${o.server} sent ${m.type} on a connection whose directory didn't say it takes builder-made employees, so nothing changes`);
    switch (m.type) {
      case "employee-job":
        return void o.employees
          .apply(o.server, m)
          .then((answer) => {
            if (!answer) return;
            const parsed = EmployeeJobAppliedMessageSchema.safeParse(answer);
            if (!parsed.success) return o.log(`builder-made employee ${m.key}: the answer to save ${m.save} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
            if (open()) o.send(parsed.data);
          })
          .catch((err: Error) => o.log(`builder-made employee ${m.key}: couldn't apply save ${m.save}: ${err.message}`));
      case "employees-on-this-computer":
        return void o.employees
          .listed(o.server, m.employees)
          .then(() => o.runs?.trialRunsListed(o.server, m.employees))
          .catch((err: Error) => o.log(`couldn't remove the builder-made employees ${o.server} no longer lists: ${err.message}`));
      case "employee-review-waiting-received":
        return void o.reviews?.received(o.server, m);
      case "employee-review-answered":
        if (!o.reviews) return o.log(`${o.server} sent an answer to what waits at a review step, which isn't handled on this computer yet`);
        return void o.reviews
          .answered(o.server, m)
          .then((answer) => {
            const parsed = EmployeeReviewAnswerAppliedMessageSchema.safeParse(answer);
            if (!parsed.success) return o.log(`the answer to ${m.id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
            if (open()) o.send(parsed.data);
          })
          .catch((err: Error) => o.log(`couldn't apply an answer to what waits at a review step: ${err.message}`));
      case "employee-run-now":
        if (!o.runs) return o.log(`${o.server} asked for a run now, which isn't handled on this computer yet`);
        return void o.runs
          .runNow(o.server, m)
          .then((answer) => {
            const parsed = EmployeeRunStartedMessageSchema.safeParse(answer);
            if (!parsed.success) return o.log(`the answer to Run now ${m.id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
            if (open()) o.send(parsed.data);
          })
          .catch((err: Error) => o.log(`couldn't start a run now for ${m.employee}: ${err.message}`));
      case "employee-trial-run":
        if (!o.runs) return o.log(`${o.server} asked for a trial run, which isn't handled on this computer yet`);
        return void o.runs
          .trialRun(o.server, m)
          .then((answer) => {
            const parsed = EmployeeRunStartedMessageSchema.safeParse(answer);
            if (!parsed.success) return o.log(`the answer to trial run ${m.id} doesn't fit the protocol (${parsed.error.issues[0]!.path.join(".")}: ${parsed.error.issues[0]!.message}), so it isn't sent`);
            if (open()) o.send(parsed.data);
          })
          .catch((err: Error) => o.log(`couldn't start a trial run for ${m.employee}: ${err.message}`));
      case "employee-run-record-received":
        if (!o.records) return o.log(`${o.server} said it has a piece of a run's record, which isn't handled on this computer yet`);
        return void o.records.received(o.server, m).catch((err: Error) => o.log(`couldn't let go of piece ${m.n} of run ${m.run}'s record: ${err.message}`));
      case "employee-storage-answer":
        if (!o.storage) return o.log(`${o.server} answered a request to an employee's storage, which isn't handled on this computer yet`);
        return o.storage.answered(o.server, m);
      case "employee-builder-answer":
        if (!o.builderTools) return o.log(`${o.server} answered an employee builder's agent, which isn't handled on this computer yet`);
        return o.builderTools.answered(o.server, m);
      case "employee-builder-session-start":
        if (!o.builderSessions) return o.log(`${o.server} asked for an employee builder's session, which isn't handled on this computer yet`);
        return void o.builderSessions.start(o.server, m).catch((err: Error) => o.log(`couldn't start an employee builder's session for ${m.employee}: ${err.message}`));
    }
  });

  const timer = setInterval(defaults, o.checkMs);
  timer.unref?.();

  const fresh = () => {
    says = null;
    lastDefaults = null;
    lastTools = null;
  };

  return {
    onOpen: fresh,
    onClose: fresh,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
    open,
    sendNow: (m) => open() && o.send(m),
  };
}
