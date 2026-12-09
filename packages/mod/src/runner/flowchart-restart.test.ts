// A restart's rule for the paths of a builder-made employee's run cut short while their steps ran
// (flowchart-restart.ts), on a run kept on disk (flowchart-run-state.ts).

import path from "node:path";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, withTheWaysOutOfItsKind, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { restartFlowchartRun, STOPPED_WHILE_IT_RAN } from "./flowchart-restart.js";
import { readFlowchartRun, startFlowchartRun, type FlowchartPath } from "./flowchart-run-state.js";

const RUN = "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a";
const T0 = Date.parse("2026-12-08T09:00:00Z");
const LIST = ["Brightwater Studio", "Harbour & Pine"];

function s(kind: FlowchartStepKind, id: string, to: Record<string, string | null>, fields: object = {}): FlowchartStep {
  const first = newFlowchartStep(kind, id);
  const ids = [...new Set([...Object.keys(to), ...first.waysOut.map((w) => w.id)])];
  return withTheWaysOutOfItsKind({ ...first, ...fields, waysOut: ids.map((w) => ({ id: w, label: first.waysOut.find((x) => x.id === w)?.label ?? w, to: to[w] ?? null })) } as FlowchartStepInput);
}

const JOB = FlowchartJobSchema.parse({
  ...newFlowchartJob("Brightwater follow-ups"),
  variables: [{ id: "companies", name: "Companies", type: "list" }, { id: "company", name: "Company", type: "text" }, { id: "why", name: "Why", type: "text" }],
  steps: [
    s("start", "start", { next: "each" }),
    s("for-each", "each", { each: "send" }, { list: "companies", each: "company" }),
    s("tool", "send", { next: null, failed: "note" }, { title: "Send the email", tool: "mcp__gmail__send", inputs: [{ name: "to", from: { variable: "company" } }], givesWhyItFailed: "why" }),
    s("counter", "note", {}),
    s("tool", "look", {}, { title: "Look it up", tool: "mcp__crm__find" }),
    s("ai", "draft", {}, { title: "Draft it", brief: "Draft it.", tools: ["Read", "mcp__crm__find"] }),
    s("ai", "build", {}, { title: "Build the report", brief: "Build it.", tools: ["Read"], runsCommandsAndWritesFiles: true }),
    s("review", "review", {}, { title: "Review it" }),
  ],
});

test("a step that only reads runs again; one that may send or change something takes its way out for failing, giving why, or ends its path, back to its for each or, carried on, for good; a path that waits, or wasn't running a step, is left alone; each cut short gets a line saying which", async () => {
  const dir = path.join(tempRoot(), "runs", RUN);
  const state = await startFlowchartRun(dir, { run: RUN, save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", scheduledFor: T0, startedAt: T0, job: JOB }, () => {});
  const at = (n: number) => [{ forEach: "each", n, list: LIST }];
  await state.setVariables({ companies: LIST, company: "Brightwater Studio" });
  await state.removePath(RUN);
  const paths: FlowchartPath[] = [
    { id: "sends", at: "send", forEaches: at(0), running: { since: T0, try: 1 } },
    { id: "builds", at: "build", forEaches: at(1), running: { since: T0, try: 2 } },
    { id: "builds-carried-on", at: "build", forEaches: at(1), running: { since: T0, try: 1 }, variables: {}, carriedOn: { within: 1 } },
    { id: "looks", at: "look", forEaches: [], running: { since: T0, try: 1 } },
    { id: "drafts", at: "draft", forEaches: [], running: { since: T0, try: 1 }, variables: { company: "Harbour & Pine" }, carriedOn: { within: 0 } },
    { id: "waits", at: "review", forEaches: at(1), waits: { since: T0, expiresAt: T0 + 3600000 }, variables: {} },
    { id: "walks", at: "note", forEaches: [] },
  ];
  for (const p of paths) await state.setPath(p);
  await state.written();
  const read = (await readFlowchartRun(dir, () => {}))!;
  const onlyReads = (name: string) => name === "Read" || name === "mcp__crm__find";

  const cut = await restartFlowchartRun(read, onlyReads, () => T0 + 60000, () => {});
  expect(cut).toEqual([
    { path: "sends", step: "send", resumed: false },
    { path: "builds", step: "build", resumed: false },
    { path: "builds-carried-on", step: "build", resumed: false },
    { path: "looks", step: "look", resumed: true },
    { path: "drafts", step: "draft", resumed: true },
  ]);
  await read.written();
  const again = (await readFlowchartRun(dir, () => {}))!;
  expect(again.paths()).toEqual([
    { id: "sends", at: "note", forEaches: at(0) },
    { id: "builds", at: "each", forEaches: at(1) },
    { id: "looks", at: "look", forEaches: [] },
    { id: "drafts", at: "draft", forEaches: [], variables: { company: "Harbour & Pine" }, carriedOn: { within: 0 } },
    paths[5],
    paths[6],
  ]);
  expect(again.variables().why).toBe(STOPPED_WHILE_IT_RAN);
  expect(again.lines().map((l) => [l.step, l.of?.[0]?.n ?? null, l.failed ?? null])).toEqual([
    ["send", 0, STOPPED_WHILE_IT_RAN],
    ["build", 1, STOPPED_WHILE_IT_RAN],
    ["build", 1, STOPPED_WHILE_IT_RAN],
    ["look", null, null],
    ["draft", null, null],
  ]);
  expect(again.lines()[0]).toMatchObject({ startedAt: new Date(T0).toISOString(), endedAt: new Date(T0 + 60000).toISOString(), cutShortByARestart: true, tookIn: [{ name: "Company", variable: "company", value: "Brightwater Studio" }], gaveOut: [] });
  for (const l of again.lines()) expect(l.wayOut).toBeUndefined();
});
