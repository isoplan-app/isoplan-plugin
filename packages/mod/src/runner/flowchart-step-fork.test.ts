import fs from "node:fs";
import path from "node:path";
import { FlowchartJobSchema, newFlowchartJob, newFlowchartStep, withTheWaysOutOfItsKind, type FlowchartJob, type FlowchartStep, type FlowchartStepInput, type FlowchartStepKind, type FlowchartVariable } from "@isoplan/protocol";
import { afterEach, expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { createRunGit } from "../handoff/git.js";
import { remoteAndClone } from "../handoff/fixture.js";
import { flowchartRepoFolder, trunkJobOfBuilderEmployee } from "./builder-employee-trunk.js";
import { openLedger } from "./caps.js";
import { FAKE_EMPLOYEE_CLAUDE, until, type EmployeeRule } from "./employee-fixture.js";
import { createEmployeeTools } from "./employee-tools.js";
import { createEmployeeTrunk, type EmployeeSettings } from "./employee.js";
import { NOTHING_TIED } from "./expert-fixture.js";
import { createHealthLog } from "./expert-health.js";
import type { FlowchartValues } from "./flowchart-run-state.js";
import { flowchartStepHandlers, type StepHandler, type StepResult } from "./flowchart-step-handlers.js";
import { createWhatWasLearnedForOneExpert } from "./what-was-learned-for-one-expert.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 120000 });

const KEY = "brightwater-follow-ups";
const GROUNDS: EmployeeRule = { kind: "trunk", text: "Reply with only the word: ready", reply: "ready", context: 20000 };
const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

const v = (id: string, type: FlowchartVariable["type"], options?: string[]): FlowchartVariable => ({ id, name: id[0]!.toUpperCase() + id.slice(1), type, ...(options && { options }) });
const step = (kind: FlowchartStepKind, id: string, title: string, fields: object = {}): FlowchartStep => withTheWaysOutOfItsKind({ ...newFlowchartStep(kind, id), title, ...fields } as FlowchartStepInput);
const VARIABLES = [v("company", "text"), v("size", "number"), v("stage", "one-of", ["new", "met"]), v("why", "text")];
// The start, then each step in turn, joined by its first way out.
const joined = (steps: FlowchartStep[]): FlowchartStep[] => steps.map((s, i) => ({ ...s, waysOut: s.waysOut.map((w, j) => (j === 0 && steps[i + 1] ? { ...w, to: steps[i + 1]!.id } : w)) }) as FlowchartStep);
const jobOf = (steps: FlowchartStep[]): FlowchartJob => FlowchartJobSchema.parse({ ...newFlowchartJob("Brightwater follow-ups"), rules: ["Write as Adam does."], variables: VARIABLES, steps: joined([step("start", "start", "Start"), ...steps]) });
const ai = (id: string, title: string, fields: object = {}) => step("ai", id, title, { brief: `${title}, from what the company's site says.`, inputs: ["company"], outputs: ["size", "stage"], ...fields });
const gives = (outputs: Record<string, unknown>) => ({ tool: "give_outputs" as const, arguments: { outputs } });

// A builder-made employee's trunk on the fake claude, grounded, and its steps' handlers.
async function grounded(job: FlowchartJob, rules: EmployeeRule[], more: Partial<EmployeeSettings["employees"]> = {}, checkouts: Record<string, string> = {}) {
  const root = tempRoot();
  const claudeDir = path.join(root, "claude");
  const dir = path.join(claudeDir, "isoplan", "employees", KEY);
  const rulesFile = path.join(root, "rules.json");
  const claudeLog = path.join(root, "claude.jsonl");
  const bin = path.join(root, "claude.js");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(bin, FAKE_EMPLOYEE_CLAUDE);
  fs.writeFileSync(claudeLog, "");
  const setRules = (r: EmployeeRule[]) => fs.writeFileSync(rulesFile, JSON.stringify([GROUNDS, ...r]));
  setRules(rules);
  const base = JSON.parse(fs.readFileSync(path.join(modDir, "runner.json"), "utf8")) as EmployeeSettings;
  const settings: EmployeeSettings = { ...base, employees: { ...base.employees, ...more } };
  const tools = createEmployeeTools({ log: () => {} });
  await tools.start();
  const file = { version: 2 as const, server: "ws://127.0.0.1:4799/data-layer", employee: "3f2e1d0c-9b8a-4c7d-8e6f-5a4b3c2d1e0f", save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", on: true, job };
  const whatWasLearned = createWhatWasLearnedForOneExpert({ dir, log: () => {} });
  whatWasLearned.bind(NOTHING_TIED);
  const asked: string[] = [];
  const trunk = createEmployeeTrunk({
    key: KEY,
    job: () => trunkJobOfBuilderEmployee(file, dir, settings.employees.stepModels.ai),
    dir,
    read: path.join(dir, "read"),
    health: createHealthLog(path.join(root, "health.log")),
    projectsDir: path.join(claudeDir, "projects"),
    appDir: modDir,
    binary: async () => bin,
    settings: async () => settings,
    git: createRunGit(),
    gitTimeoutMs: async () => 20000,
    checkoutOf: async (repo) => checkouts[repo] ?? null,
    cloneFrom: () => true,
    env: { ...process.env, FAKE_RULES: rulesFile, FAKE_LOG: claudeLog, FAKE_PROJECTS: path.join(claudeDir, "projects") },
    log: () => {},
    onChange: () => {},
    onTrunk: () => {},
    whatWasLearned,
    tools,
    experts: () => [{ key: "adams-writing", subject: "How Adam writes." }],
    ledger: await openLedger(path.join(dir, "ledger.json")),
    minuteMs: 2000,
  });
  closing.push(async () => (trunk.close(), await tools.stop()));
  await trunk.start();
  await until(() => trunk.state().state === "ready", 60000, "the trunk grounded");
  const handlers = flowchartStepHandlers({ trunk, dir, appDir: modDir, settings: async () => settings, ask: async (_run, expert, question) => (asked.push(`${expert}: ${question}`), `${expert} answered: write warmly.`), now: Date.now });
  const run = (id: string, variables: FlowchartValues = { company: "Brightwater Studio" }): Promise<StepResult> => {
    const s = job.steps.find((x) => x.id === id)!;
    const handler = handlers[s.kind] as StepHandler;
    return Promise.resolve(handler({ key: KEY, run: "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a", save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", job, step: s, variables, of: [], try: 1, deadline: Date.now() + 600000, limitAt: () => null }));
  };
  const claude = () => fs.readFileSync(claudeLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind: string; argv?: string[]; turn?: number; text?: string; call?: string; result?: string });
  const results = () => claude().filter((x) => x.call).map((x) => x.result!);
  const starts = () => claude().filter((x) => x.argv);
  return { run, claude, results, starts, asked, setRules, dir, trunk };
}

const flag = (argv: string[], f: string) => argv[argv.indexOf(f) + 1]!;

test("an AI step's outputs come back by name through give_outputs, each checked: one that doesn't fit is refused naming why and given again; past outputAttempts it fails; a turn that ends with none is asked again once; <failed> fails it in its words", async () => {
  const job = jobOf([ai("size", "Find its size")]);
  const s = await grounded(job, [{ kind: "fork", text: "Find its size", calls: [gives({ Size: "twelve", Stage: "new", Owner: "Ana" }), gives({ Size: 12, Stage: "new" }), gives({ Size: 13, Stage: "met" })], reply: "done" }], { outputAttempts: 2 });
  expect(await s.run("size")).toMatchObject({ wayOut: "next", sets: { size: 12, stage: "new" }, tokens: expect.any(Number) });
  expect(s.results()).toEqual([`"Owner" isn't one of this step's outputs. "Size" holds a number. Give all of them again with give_outputs.`, "Your outputs are in. Reply with only the word: done.", "Your outputs are in already: reply with only the word: done."]);
  // Its prompt gives its inputs by name with their values, and what it gives back, as the job holds them.
  const prompt = s.claude().find((x) => x.kind === "fork" && x.turn === 1)!.text!;
  expect(prompt).toContain('- Company: "Brightwater Studio"');
  expect(prompt).toContain('- Size: a number\n- Stage: one of "new", "met"');
  expect(prompt).toContain("Find its size, from what the company's site says.");

  s.setRules([{ kind: "fork", text: "Find its size", calls: [gives({ Size: "twelve", Stage: "new" }), gives({ Size: 12, Stage: "later" })], reply: "done" }]);
  expect(await s.run("size")).toEqual({ failed: `Its outputs didn't fit, 2 times: "Stage" holds one of: new, met.`, tokens: expect.any(Number) });
  expect(s.results().slice(-1)[0]).toContain("That was the last attempt");

  s.setRules([{ kind: "fork", text: "You ended this step without giving", calls: [gives({ Size: 40, Stage: "met" })], reply: "done" }, { kind: "fork", text: "Find its size", reply: "done" }]);
  expect(await s.run("size")).toMatchObject({ wayOut: "next", sets: { size: 40, stage: "met" } });
  s.setRules([{ kind: "fork", text: "Find its size", reply: "done" }]);
  expect(await s.run("size")).toMatchObject({ failed: "It ended without giving what it gives back, even when asked again." });
  s.setRules([{ kind: "fork", text: "Find its size", reply: "<failed>Its site lists no team.</failed>" }]);
  expect(await s.run("size")).toMatchObject({ failed: "Its site lists no team." });
  // An input no step has set fails it in words, with no fork.
  const forks = s.starts().length;
  expect(await s.run("size", {})).toEqual({ failed: `"Find its size" can't use "Company": no step has set it on this path.` });
  expect(s.starts()).toHaveLength(forks);
});

test("every process is given every step's tools, the same flags as its trunk; an AI step is allowed only its own, give_outputs, and ask_expert for its own experts; a tool step only its tool and give_outputs, on the tool model, with its input built from its values", async () => {
  const job = jobOf([
    ai("research", "Research the company", { tools: ["Read", "Grep"], experts: ["adams-writing"] }),
    ai("search", "Search for news", { tools: ["WebSearch"] }),
    step("tool", "fetch", "Fetch its page", { tool: "WebFetch", inputs: [{ name: "url", from: { fixed: "https://brightwater.example" } }, { name: "values.stage", from: { variable: "stage" } }], outputs: ["why"] }),
  ]);
  const s = await grounded(job, [
    { kind: "fork", text: "Research the company", calls: [{ tool: "ask_expert", arguments: { expert: "adams-writing", question: "Which tone?" } }, gives({ Size: 12, Stage: "new" })], reply: "done" },
    { kind: "fork", text: "Search for news", uses: ["Read"], reply: "done" },
    { kind: "fork", text: "Fetch its page", calls: [gives({ Why: "Its page is up." })], reply: "done" },
  ]);
  expect(await s.run("research")).toMatchObject({ wayOut: "next", sets: { size: 12, stage: "new" } });
  expect(s.asked).toEqual(["adams-writing: Which tone?"]);
  expect(await s.run("search")).toMatchObject({ failed: expect.stringContaining("it used Read, which it may not use here") });
  expect(await s.run("fetch", { stage: "met" })).toMatchObject({ wayOut: "next", sets: { why: "Its page is up." } });

  const [trunk, research, search, fetch] = s.starts().map((x) => x.argv!);
  expect(flag(trunk!, "--tools")).toBe("Read,Grep,WebSearch,WebFetch");
  expect(flag(trunk!, "--allowedTools")).toBe("mcp__isoplan__ask_expert,mcp__isoplan__give_outputs");
  expect(flag(research!, "--allowedTools")).toBe("mcp__isoplan__ask_expert,mcp__isoplan__give_outputs,Read,Grep");
  expect(flag(search!, "--allowedTools")).toBe("mcp__isoplan__give_outputs,WebSearch");
  expect(flag(fetch!, "--allowedTools")).toBe("mcp__isoplan__give_outputs,WebFetch");
  expect(flag(fetch!, "--model")).toBe("haiku");
  const strip = (argv: string[]) => argv.filter((a, i) => !["--session-id", "--resume", "--resume-session-at", "--mcp-config", "--model", "--allowedTools"].includes(argv[i - 1] ?? "") && !["-p", "--session-id", "--resume", "--fork-session", "--no-session-persistence", "--resume-session-at"].includes(a));
  for (const fork of [research, search, fetch]) expect(strip(fork!)).toEqual(strip(trunk!));
  const prompt = s.claude().find((x) => x.text?.includes("Fetch its page"))!.text!;
  expect(prompt).toContain(JSON.stringify({ url: "https://brightwater.example", values: { stage: "met" } }, null, 2));
});

test("a repo an AI step names is a read clone made from this computer's checkout of it, in the employee's repos folder, given with --add-dir on its trunk and every fork and named in the step's prompt", async () => {
  const repo = { id: "git.example.invalid/acme/docs", name: "docs" };
  const { clone } = remoteAndClone(tempRoot(), "docs");
  const job = jobOf([ai("research", "Research the company", { tools: ["Read"], repo })]);
  const s = await grounded(job, [{ kind: "fork", text: "Research the company", calls: [gives({ Size: 12, Stage: "new" })], reply: "done" }], {}, { [repo.id]: clone });
  const read = flowchartRepoFolder(s.dir, repo);
  expect(fs.readFileSync(path.join(read, "app.js"), "utf8")).toContain("console.log(1);");
  expect(await s.run("research")).toMatchObject({ wayOut: "next" });
  const [trunk, research] = s.starts().map((x) => x.argv!);
  for (const argv of [trunk!, research!]) expect(flag(argv, "--add-dir")).toBe(read);
  expect(s.claude().find((x) => x.kind === "fork" && x.turn === 1)!.text).toContain(read);
});

test("a step no arrow reaches gives its trunk none of its tools, experts or repo, and changing it grounds no new generation", () => {
  const reached = jobOf([ai("research", "Research the company", { tools: ["Read"] })]);
  const half = ai("half", "Look it up in Notion", { tools: ["mcp__claude_ai_Notion__search"], experts: ["adams-writing"], repo: { id: "git.example.invalid/acme/docs", name: "docs" } });
  const file = (job: FlowchartJob) => ({ version: 2 as const, server: "ws://127.0.0.1:4799/data-layer", employee: "3f2e1d0c-9b8a-4c7d-8e6f-5a4b3c2d1e0f", save: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", on: true, job });
  const trunk = trunkJobOfBuilderEmployee(file({ ...reached, steps: [...reached.steps, half] }), tempRoot(), "sonnet");
  expect(trunk.tools).toEqual({ research: ["Read"] });
  expect(trunk).toMatchObject({ experts: [], addDirs: [], clones: [] });
  expect(trunk.fingerprint).toBe(trunkJobOfBuilderEmployee(file(reached), tempRoot(), "sonnet").fingerprint);
});

test("Bash and the tools that write files are given only when an AI step runs commands and writes files, and allowed only to that step", async () => {
  const without = await grounded(jobOf([ai("research", "Research the company", { tools: ["Read"] })]), []);
  const plain = without.starts()[0]!.argv!;
  expect(flag(plain, "--tools")).toBe("Read");
  expect(flag(plain, "--disallowedTools").split(",")).toEqual(expect.arrayContaining(["Bash", "PowerShell", "Write", "Edit", "NotebookEdit"]));

  const job = jobOf([ai("research", "Research the company", { tools: ["Read"] }), ai("build", "Build the report", { tools: ["Read"], runsCommandsAndWritesFiles: true })]);
  const s = await grounded(job, [
    { kind: "fork", text: "Research the company", uses: ["Bash"], reply: "done" },
    { kind: "fork", text: "Build the report", uses: ["Bash", "Write"], calls: [gives({ Size: 12, Stage: "new" })], reply: "done" },
  ]);
  expect(await s.run("research")).toMatchObject({ failed: expect.stringContaining("it used Bash, which it may not use here") });
  expect(await s.run("build")).toMatchObject({ wayOut: "next" });
  const [trunk, research, build] = s.starts().map((x) => x.argv!);
  expect(flag(trunk!, "--tools")).toBe("Read,Bash,PowerShell,Write,Edit,NotebookEdit");
  expect(flag(trunk!, "--disallowedTools").split(",")).not.toEqual(expect.arrayContaining(["Bash"]));
  expect(flag(research!, "--allowedTools")).toBe("mcp__isoplan__give_outputs,Read");
  expect(flag(build!, "--allowedTools")).toBe("mcp__isoplan__give_outputs,Read,Bash,PowerShell,Write,Edit,NotebookEdit");
});
