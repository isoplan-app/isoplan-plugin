import fs from "node:fs";
import path from "node:path";
import { newFlowchartJob, outreachFlowchartJob } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { builderEmployeeFilePath, parseBuilderEmployeeFile, writeBuilderEmployeeFile, type BuilderEmployeeFile } from "./builder-employee-file.js";
import { setUpEmployee } from "./employee-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
for (const [k, v] of Object.entries({ GIT_AUTHOR_NAME: "Adam", GIT_AUTHOR_EMAIL: "adam@example.invalid", GIT_COMMITTER_NAME: "Adam", GIT_COMMITTER_EMAIL: "adam@example.invalid" })) vi.stubEnv(k, v);
vi.setConfig({ testTimeout: 120000 });

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

const file: BuilderEmployeeFile = {
  version: 2,
  server: "ws://127.0.0.1:4799/data-layer",
  employee: "3f6b1c2d-8a4e-4b7f-9c1d-2e3f4a5b6c7d",
  save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
  on: true,
  job: newFlowchartJob("Brightwater Studio follow-ups"),
};
const parse = (o: unknown, name = "brightwater-follow-ups.json") => parseBuilderEmployeeFile(JSON.stringify(o), name);

test("a job file the runner writes parses back to the same; each bad field is named with why, a newer version and a step this computer can't run yet refused in words", async () => {
  const dir = tempRoot();
  await writeBuilderEmployeeFile(dir, "brightwater-follow-ups", file);
  expect(parseBuilderEmployeeFile(fs.readFileSync(builderEmployeeFilePath(dir, "brightwater-follow-ups"), "utf8"), "brightwater-follow-ups.json")).toEqual({ ok: true, employee: file });

  expect(parse({ ...file, version: 3 })).toMatchObject({ ok: false, field: "version", reason: expect.stringContaining("written for a newer runner") });
  expect(parse({ ...file, version: 1 })).toMatchObject({ ok: false, field: "version" });
  expect(parse({ ...file, employee: undefined })).toEqual({ ok: false, field: "employee", reason: "is required" });
  expect(parse({ ...file, save: "save-1" })).toMatchObject({ ok: false, field: "save" });
  expect(parse({ ...file, on: "yes" })).toMatchObject({ ok: false, field: "on" });
  expect(parse({ ...file, job: { ...file.job, steps: [] } })).toMatchObject({ ok: false, field: "job.steps" });
  expect(parse(file, "Brightwater.json")).toMatchObject({ ok: false, field: "(file)" });
  expect(parseBuilderEmployeeFile("{", "brightwater-follow-ups.json")).toMatchObject({ ok: false, field: "(file)" });
  // The outreach job holds storage and feedback steps, which isoplan-app#452 builds.
  expect(parse({ ...file, job: outreachFlowchartJob() })).toMatchObject({ ok: false, field: "job.steps", reason: expect.stringMatching(/^The step ".+" is a (get|set|remove|feedback) step, which the Isoplan app on this computer can't run yet\.$/) });
});

test("a version 2 job file beside the card-made ones is left to its own registry: no card-made employee, no log line", async () => {
  const s = await setUpEmployee();
  closing.push(s.close);
  await writeBuilderEmployeeFile(s.employeesDir, "brightwater-follow-ups", file);
  await s.employees.refresh("brightwater-follow-ups");
  expect(s.employees.get("brightwater-follow-ups")).toBeNull();
  expect(s.logs.filter((l) => l.includes("brightwater-follow-ups"))).toEqual([]);
  expect(s.e().file?.name).toBe("adams-outreach");
});
