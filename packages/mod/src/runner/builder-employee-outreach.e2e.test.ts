// The outreach job (the protocol's outreachFlowchartJob) end to end with real Claude Code
// (isoplan-app#452), in the rig builder-employee-outreach-fixture.ts sets up: a stand-in Messages
// API, a stand-in office that keeps the employee's storage, and its owner's Gmail and CRM as stand-in
// MCP servers. A real run: a correction at its review changes what the writing step learned, and the
// email written again shows it; what it learned survives a changed job and an earlier save brought
// back. A trial run sends nothing: the stand-ins record no send or change, the office is only read,
// and its record shows what each step that only shows would have done.

import path from "node:path";
import { DataLayerMessageSchema, PROTOCOL_VERSION, whatAStepDoesInATrialRun, type EmployeeReviewWaitingMessage, type FlowchartJob } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { all, closeAll, CORRECTION, EMPLOYEE, KEY, LEARNED, learnedRulesIn, outreachJob, rig, SAVES, valueIn, went } from "./builder-employee-outreach-fixture.js";
import { until } from "./employee-fixture.js";
import { SAM } from "./expert-stack-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 480000 });

afterEach(closeAll);

const TRIAL = "4e5f6a7b-8c9d-4e0f-9a1b-3c4d5e6f7a8b";

/** The outreach job with what its writing step is told changed, as its owner might change it on the builder page. */
function changedJob(job: FlowchartJob): FlowchartJob {
  return { ...job, steps: job.steps.map((s) => (s.id === "write-the-email" && s.kind === "ai" ? { ...s, brief: `${s.brief} Keep it under 120 words.` } : s)) };
}

test("the outreach job with real Claude Code: a correction at its review changes what its writing step learned, kept on the office under that step, and the email written again in the same run shows it, then is sent from Gmail and recorded in the CRM; what the step learned is given to it again after a changed job and after an earlier save brought back", async () => {
  const { api, gmail, attio, storage, office, of, runner, waitingFor, answer, save, runNow, lines, reached } = await rig();
  // The template it used last, from runs before these. With none kept, "Which template went last?"
  // leaves its one-of unset and "Write the email" fails on an unset input, so a first run writes no email.
  storage.values.set("last-template", "C");
  const r = await runner();
  const job = outreachJob();
  await save(r, SAVES[0]!, job);

  // Its first email waits at the review, written as nothing learned says.
  const first = await runNow(r);
  await until(() => waitingFor("harbour-pine.example").length === 1, 240000, "the first email waits");
  const shown = (m: EmployeeReviewWaitingMessage, variable: string) => m.shows.find((x) => x.variable === variable)?.value;
  expect(shown(waitingFor("harbour-pine.example")[0]!, "email")).toBe("Dear Ana Pine, we build websites.");
  expect(learnedRulesIn(all(api.asking("Write the email")[0]!))).toBe("none");

  // Rejected with a correction: the feedback step rewrites what the writing step learned, and the email is written again.
  await answer(r, waitingFor("harbour-pine.example")[0]!, "reject", { correction: CORRECTION });
  await until(() => waitingFor("harbour-pine.example").length === 2, 240000, "the email written again waits");
  expect(storage.learned.get("write-the-email")).toEqual({ learned: LEARNED, revision: 1 });
  const learning = api.asking("Learn from the correction")[0]!;
  expect(all(learning)).toContain(CORRECTION);
  expect(all(learning)).toContain(`- Email: ${JSON.stringify("Dear Ana Pine, we build websites.")}`);
  const again = waitingFor("harbour-pine.example")[1]!;
  expect(shown(again, "email")).toBe("Hi Ana, I saw your harbour-side office on your site.");
  expect(learnedRulesIn(all(api.asking("Write the email")[1]!))).toBe(`- ${LEARNED.rules[0]}`);
  // Its template moved on from the one the email written before the correction used.
  expect(storage.values.get("last-template")).toBe("B");

  // Approved as written: sent from Gmail, recorded in the CRM, and nothing more learned.
  await answer(r, again, "approve");
  await reached(first, "approved-as-written");
  expect(gmail.calls).toEqual([{ tool: "send_message", input: { to: "hello@harbour-pine.example", subject: "A question about your site", body: "Hi Ana, I saw your harbour-side office on your site." } }]);
  expect(attio.calls).toEqual([{ tool: "upsert-record", input: { object: "companies", matching_attribute: "domains", values: { domains: "harbour-pine.example", stage: "Contacted" } } }]);
  expect(went((await lines(first)).filter((l) => !l.of || l.of[0]!.n === 0).filter((l) => ["review-the-email", "learn-from-the-correction", "write-the-email", "send-it-from-gmail", "record-it-in-attio", "approved-as-written"].includes(l.step)))).toEqual([
    "write-the-email[0]→next", "review-the-email[0]→waits",
    "review-the-email[0]→reject", "learn-from-the-correction[0]→next", "write-the-email[0]→next", "review-the-email[0]→waits",
    "review-the-email[0]→approve", "send-it-from-gmail[0]→next", "record-it-in-attio[0]→next", "approved-as-written[0]→true",
  ]);
  expect(storage.values.get("place-reached")).toBe("Leeds");
  expect(storage.values.get("draft-waiting:harbour-pine.example")).toBe("waiting");

  // A changed job: its writing step is still given what it learned.
  await save(r, SAVES[1]!, changedJob(job));
  const second = await runNow(r);
  await until(() => waitingFor("kestrel-web.example").length === 1, 240000, "the changed job's email waits");
  const changed = all(api.asking("Write the email").at(-1)!);
  expect(changed).toContain("Keep it under 120 words.");
  expect(learnedRulesIn(changed)).toBe(`- ${LEARNED.rules[0]}`);
  expect(shown(waitingFor("kestrel-web.example")[0]!, "email")).toBe("Hi Ben, I saw your harbour-side office on your site.");
  await answer(r, waitingFor("kestrel-web.example")[0]!, "skip");
  await reached(second, "set-aside-skipped");

  // The first save brought back, as a save of its own: still given it.
  await save(r, SAVES[2]!, job);
  await runNow(r);
  await until(() => waitingFor("fenwick-digital.example").length === 1, 240000, "the earlier save's email waits");
  const broughtBack = all(api.asking("Write the email").at(-1)!);
  expect(broughtBack).not.toContain("Keep it under 120 words.");
  expect(learnedRulesIn(broughtBack)).toBe(`- ${LEARNED.rules[0]}`);
  expect(shown(waitingFor("fenwick-digital.example")[0]!, "email")).toBe("Hi Cara, I saw your harbour-side office on your site.");
  // Learned once, never set again since; nothing of it is in the job file on this computer.
  expect(storage.learned.get("write-the-email")).toEqual({ learned: LEARNED, revision: 1 });
  expect(of("employee-storage-request").filter((m) => m.learnedBy !== undefined && m.op === "set")).toHaveLength(1);
  expect(gmail.calls).toHaveLength(1);
  for (const m of office) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});

test("a trial run of the outreach job with real Claude Code sends nothing: its stand-in Gmail and CRM record no call, the office's storage is only read, each get as a trial run's, and its record shows what each step that only shows would have sent; its gets read what is kept for real", async () => {
  const { api, gmail, attio, storage, of, runner, waitingFor, answer } = await rig();
  storage.values.set("place-reached", "Leeds");
  storage.values.set("last-template", "C");
  const before = new Map(storage.values);
  const r = await runner();
  const job = outreachJob();

  // As the office fills it: steps whose tools only read do it, the ones that send or change only show.
  const tools = of("connected-tools").at(-1)!.tools;
  const stepsInTrialRun = Object.fromEntries(job.steps.flatMap((x) => (x.kind === "ai" || x.kind === "tool" ? [[x.id, whatAStepDoesInATrialRun(x, tools)] as const] : [])));
  expect(Object.entries(stepsInTrialRun).filter(([, does]) => does === "only-show").map(([id]) => id)).toEqual(["send-it-from-gmail", "record-it-in-attio", "mark-it-lost", "mark-it-replied", "put-it-on-hold", "send-the-follow-up", "record-the-follow-up", "mark-it-no-reply"]);

  // Tried before any save.
  r.c.take({ type: "employee-trial-run", v: PROTOCOL_VERSION, id: TRIAL, employee: EMPLOYEE, key: KEY, by: SAM, job, stepsInTrialRun, firstOfEachList: 2 });
  await until(() => waitingFor("kestrel-web.example").length === 1, 240000, "the email waits");
  expect(waitingFor("kestrel-web.example")[0]).toMatchObject({ run: TRIAL, trial: true });
  const pieces = () => [...new Map(of("employee-run-record").filter((m) => m.run === TRIAL).map((m) => [m.n, m])).values()].sort((a, b) => a.n - b.n);
  const lines = () => pieces().flatMap((m) => m.steps);
  await answer(r, waitingFor("kestrel-web.example")[0]!, "approve");
  await until(() => lines().some((l) => l.step === "approved-as-written"), 240000, "the approved email's path ended");

  // Nothing sent or changed: no call on the stand-ins, and no model asked to use their tools.
  expect(gmail.calls).toEqual([]);
  expect(attio.calls).toEqual([]);
  expect(api.asking("Send it from Gmail")).toEqual([]);
  expect(api.asking("Record it in the CRM")).toEqual([]);
  // The office's storage was only read: each get by key as a trial run's, what each AI step learned for real.
  const requests = of("employee-storage-request");
  expect(requests.every((m) => m.op === "get")).toBe(true);
  expect(requests.filter((m) => m.key !== undefined).map((m) => [m.key, m.trial])).toEqual([["place-reached", true], ["set-aside:kestrel-web.example", true], ["draft-waiting:kestrel-web.example", true], ["last-template", true]]);
  expect(requests.filter((m) => m.learnedBy !== undefined).every((m) => m.trial === undefined)).toBe(true);
  expect(storage.values).toEqual(before);
  // What it read for real reached its steps.
  expect(valueIn(all(api.asking("Find agencies in the next place")[0]!), "Place reached")).toBe("Leeds");
  expect(valueIn(all(api.asking("Write the email")[0]!), "Last template used")).toBe("C");

  // Its record: each step that only shows, with what it would have sent.
  expect(lines().filter((l) => l.onlyShown).map((l) => [l.step, l.tookIn.map((x) => [x.name, x.value])])).toEqual([
    ["set-place-reached", [["Key", "place-reached"], ["Value", "Sheffield"]]],
    ["remember-the-template", [["Key", "last-template"], ["Value", "A"]]],
    ["set-draft-waiting", [["Key", "draft-waiting:kestrel-web.example"], ["Value", "waiting"], ["Kept for days", 3]]],
    ["send-it-from-gmail", [["to", "hello@kestrel-web.example"], ["subject", "A question about your site"], ["body", "Dear Ben Kestrel, we build websites."]]],
    ["record-it-in-attio", [["object", "companies"], ["matching_attribute", "domains"], ["values.domains", "kestrel-web.example"], ["values.stage", "Contacted"]]],
  ]);
  expect(pieces().every((p) => p.trial === true && p.save === undefined)).toBe(true);
  for (const m of of("employee-run-record")) expect(DataLayerMessageSchema.safeParse(m).success).toBe(true);
});
