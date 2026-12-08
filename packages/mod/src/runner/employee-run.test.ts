import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { employeeDisallowed } from "./employee-claude.js";
import { draftTo, GROUNDS, setUpEmployee, until, type EmployeeRule } from "./employee-fixture.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
for (const [k, v] of Object.entries({ GIT_AUTHOR_NAME: "Adam", GIT_AUTHOR_EMAIL: "adam@example.invalid", GIT_COMMITTER_NAME: "Adam", GIT_COMMITTER_EMAIL: "adam@example.invalid" })) vi.stubEnv(k, v);
vi.setConfig({ testTimeout: 120000 });

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closing.splice(0)) await c();
});

async function started(rules: EmployeeRule[], o: Parameters<typeof setUpEmployee>[0] = {}) {
  const s = await setUpEmployee({ rules: [...GROUNDS, ...rules], ...o });
  closing.push(s.close);
  await s.ready();
  return s;
}

// The run due at 09:00, started at 09:01 and waited for: ticked until it ran, as the runner ticks every minute.
async function runAt(s: Awaited<ReturnType<typeof started>>, iso = "2026-11-26T09:01:00Z") {
  const before = s.e().runs!.listing().ended.length;
  s.clock.t = Date.parse(iso);
  await until(async () => (await s.e().runs!.tick(), s.e().runs!.listing().ended.length > before && !s.e().runs!.running()), 90000, "the run ended");
  return s.e().runs!.listing().ended[0]!;
}

test("the trunk's turns and a run are given the job's tools and only those, the same flags but the session's and what each may use, the process's own MCP config, and Isoplan's tools must connect", async () => {
  const s = await started([{ kind: "fork", text: "Today's run", reply: "done" }], { job: { tools: ["Read", "Grep", "WebSearch"] } });
  expect((await runAt(s)).outcome).toBe("ran");
  const starts = s.claude().filter((x) => x.argv);
  const trunk = starts.find((x) => x.kind === "trunk")!.argv!;
  const run = starts.find((x) => x.kind === "fork")!.argv!;
  const flag = (argv: string[], f: string) => argv[argv.indexOf(f) + 1]!;
  for (const argv of [trunk, run]) {
    expect(flag(argv, "--tools")).toBe("Read,Grep,WebSearch");
    expect(flag(argv, "--disallowedTools")).toBe(employeeDisallowed({ tools: ["Read", "Grep", "WebSearch"] }).join(","));
    expect(flag(argv, "--disallowedTools").split(",")).not.toContain("WebSearch");
    expect(argv).toEqual(expect.arrayContaining(["--strict-mcp-config", "--setting-sources", "", "dontAsk"]));
    expect(argv.join(" ")).toContain("disableAllHooks");
  }
  expect(run).toEqual(expect.arrayContaining(["--fork-session", "--no-session-persistence", "--resume-session-at"]));
  // A grounding may use only Isoplan's two, which answer that it isn't a run; a run, its job's tools too.
  expect(flag(trunk, "--allowedTools")).toBe("mcp__isoplan__ask_expert,mcp__isoplan__leave_draft");
  expect(flag(run, "--allowedTools")).toBe("mcp__isoplan__ask_expert,mcp__isoplan__leave_draft,Read,Grep,WebSearch");
  // Each process had a config of its own, gone once it ended; the run's wait for an answer is under Claude Code's.
  expect(flag(trunk, "--mcp-config")).not.toBe(flag(run, "--mcp-config"));
  await until(() => !fs.existsSync(flag(run, "--mcp-config")), 10000, "the run's config removed once it ended");
  expect(Number(starts.find((x) => x.kind === "fork")!.env!.MCP_TOOL_TIMEOUT)).toBeGreaterThan(s.settings.employees.expertAnswerWaitMinutes * 60000);
  const strip = (argv: string[]) => argv.filter((a, i) => !["--session-id", "--resume", "--resume-session-at", "--mcp-config", "--model", "--allowedTools"].includes(argv[i - 1] ?? "") && !["-p", "--session-id", "--resume", "--fork-session", "--no-session-persistence", "--resume-session-at"].includes(a));
  // The run takes the model id its grounding resolved to.
  expect(strip(run)).toEqual(strip(trunk));

  // A job with WebSearch whose subagent uses it isn't failed; one whose init offers Bash is; one whose init lacks Isoplan's server or a tool fails with its words.
  s.rules([...GROUNDS, { kind: "fork", text: "Today's run", subagentTools: ["WebSearch"], reply: "done" }]);
  expect((await runAt(s, "2026-11-27T09:01:00Z")).outcome).toBe("ran");
  s.rules([...GROUNDS, { kind: "fork", text: "Today's run", initTools: ["Bash"], reply: "done" }]);
  expect(await runAt(s, "2026-11-28T09:01:00Z")).toMatchObject({ outcome: "failed", why: expect.stringContaining("Bash") });
  s.rules([...GROUNDS, { kind: "fork", text: "Today's run", mcp: "failed", reply: "done" }]);
  expect(await runAt(s, "2026-11-29T09:01:00Z")).toMatchObject({ outcome: "failed", why: expect.stringContaining("Isoplan's tools didn't connect") });
  s.rules([...GROUNDS, { kind: "fork", text: "Today's run", dropTools: ["mcp__isoplan__leave_draft"], reply: "done" }]);
  expect(await runAt(s, "2026-11-30T09:01:00Z")).toMatchObject({ outcome: "failed", why: expect.stringContaining("mcp__isoplan__leave_draft isn't offered") });
});

test("a card-made job's grounding and runs keep their command lines byte for byte, in its read clone, so its trunks grounded before still read from the cache", async () => {
  const s = await started([{ kind: "fork", text: "Today's run", reply: "done" }], { job: { tools: ["Read", "Grep"], afterApproval: { brief: "Send it from my mail.", tools: ["WebFetch"] } } });
  expect((await runAt(s)).outcome).toBe("ran");
  const starts = s.claude().filter((x) => x.argv);
  const trunk = starts.find((x) => x.kind === "trunk")!;
  const run = starts.find((x) => x.kind === "fork")!;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const config = expect.stringMatching(/[\\/]employees[\\/]adams-outreach[\\/]mcp[\\/][0-9a-f-]{36}\.json$/);
  const tools = (allowed: string) => ["--tools", "Read,Grep,WebFetch", "--disallowedTools", "Bash,PowerShell,Edit,Write,NotebookEdit,WebSearch,Glob,Agent", "--setting-sources", "", "--settings", '{"disableAllHooks":true}', "--mcp-config", config, "--strict-mcp-config", "--allowedTools", allowed, "--permission-mode", "dontAsk", "--autocompact", "1000000", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
  expect(trunk.argv).toEqual(["-p", "--session-id", trunk.trunk, "--model", "sonnet", ...tools("mcp__isoplan__ask_expert,mcp__isoplan__leave_draft")]);
  expect(run.argv).toEqual(["-p", "--resume", trunk.trunk, "--fork-session", "--no-session-persistence", "--resume-session-at", expect.stringMatching(uuid), "--model", "claude-sonnet-5-5", ...tools("mcp__isoplan__ask_expert,mcp__isoplan__leave_draft,Read,Grep")]);
  const read = fs.realpathSync(path.join(s.dir, "read"));
  expect([trunk, run].map((x) => fs.realpathSync(x.cwd!))).toEqual([read, read]);
});

test("an approved draft of a job that says what happens after approval: a fork of its trunk, given the job's tools and allowed only after approval's, with the draft as its owner changed it; finished, or failed with why, a tool it may not use there included", async () => {
  const s = await started(
    [
      { kind: "fork", text: "Today's run", calls: ["ana", "bo", "cy"].map((n) => draftTo(`${n}@agency.example`)), reply: "done" },
      { kind: "fork", text: "for bo@agency.example", reply: "<failed>Nothing was sent: the mail tool refused it.</failed>" },
      { kind: "fork", text: "for cy@agency.example", calls: [draftTo("di@agency.example")], reply: "done" },
      { kind: "fork", text: "now do what happens after approval", reply: "done" },
    ],
    { job: { tools: ["Read", "Grep"], afterApproval: { brief: "Send it from my mail.", tools: ["WebFetch"] } } },
  );
  await runAt(s);
  const drafts = s.e().drafts.toSend().flatMap((x) => x.drafts);
  const idOf = (address: string) => drafts.find((d) => d.to?.address === address)!.id;
  const states = () => Object.fromEntries(s.e().drafts.afterApprovalToSend(false).map((x) => [x.draft, x.why ? `${x.state}: ${x.why}` : x.state]));
  const flag = (argv: string[], f: string) => argv[argv.indexOf(f) + 1]!;
  const forks = () => s.claude().filter((x) => x.kind === "fork" && x.argv).map((x) => x.argv!);

  await s.decided("approved", idOf("ana@agency.example"), { edited: { text: "Hello Ana, a shorter one.", subject: "A question" } });
  await until(() => states()[idOf("ana@agency.example")] === "finished", 60000, "ana's finished");
  const prompt = s.claude().find((x) => x.kind === "fork" && x.text?.includes("now do what happens after approval"))!.text!;
  expect(prompt).toContain("approved this draft from one of your runs, after changing it.");
  expect(prompt).toContain("Send it from my mail.");
  expect(prompt).toContain("To: ana <ana@agency.example>, Agency\nSubject: A question\n\nHello Ana, a shorter one.");
  const [run, after] = forks();
  expect(flag(run!, "--tools")).toBe("Read,Grep,WebFetch");
  expect(flag(run!, "--allowedTools")).toBe("mcp__isoplan__ask_expert,mcp__isoplan__leave_draft,Read,Grep");
  expect(flag(after!, "--tools")).toBe("Read,Grep,WebFetch");
  expect(flag(after!, "--allowedTools")).toBe("WebFetch");

  await s.decided("approved", idOf("bo@agency.example"));
  await until(() => states()[idOf("bo@agency.example")]?.startsWith("failed") === true, 60000, "bo's failed");
  expect(states()[idOf("bo@agency.example")]).toBe("failed: Nothing was sent: the mail tool refused it.");
  await s.decided("approved", idOf("cy@agency.example"));
  await until(() => states()[idOf("cy@agency.example")]?.startsWith("failed") === true, 60000, "cy's failed");
  expect(states()[idOf("cy@agency.example")]).toContain("mcp__isoplan__leave_draft, which it may not use here");
});

test("a run of a job that says what happens after approval is given after approval's tools, for the cache, but one that uses one fails", async () => {
  const s = await started([{ kind: "fork", text: "Today's run", uses: ["WebFetch"], reply: "done" }], { job: { tools: ["Read", "Grep"], afterApproval: { brief: "Send it from my mail.", tools: ["WebFetch"] } } });
  expect(await runAt(s)).toMatchObject({ outcome: "failed", why: expect.stringContaining("it used WebFetch, which it may not use here") });
});

test("leave_draft keeps a draft before it answers, refuses past the batch and a recipient already waiting; the run's end holds a secret draft and sends the rest", async () => {
  const s = await started(
    [
      {
        kind: "fork",
        text: "Today's run",
        calls: [draftTo("ana@studio.example"), draftTo("ana@studio.example"), draftTo("bo@agency.example", "SECRET plans for Bo"), draftTo("di@agency.example"), draftTo("ed@agency.example")],
        reply: "done",
      },
    ],
    { settings: { draftsPerRun: 3 } },
  );
  const ended = await runAt(s);
  expect(s.results()).toEqual([
    "Left draft 1 of 3.",
    "A draft to ana@studio.example waits for your owner already: pick another.",
    "Left draft 2 of 3.",
    "Left draft 3 of 3.",
    "This run's 3 drafts are left: end the run now.",
  ]);
  expect(ended).toMatchObject({ outcome: "ran", drafts: 2, heldBySecretCheck: 1 });
  const sent = s.e().drafts.toSend();
  expect(sent.flatMap((x) => x.drafts.map((d) => d.to!.address))).toEqual(["ana@studio.example", "di@agency.example"]);
  expect(JSON.stringify(sent)).not.toContain("SECRET");
});

test("the runner stopped mid-run after two drafts, its fork ended: at its next start, before anything else is due, the run's end is done, its drafts waiting to be sent, and its try again refuses their recipients", async () => {
  const root = tempRoot();
  const s = await started([{ kind: "fork", text: "Today's run", calls: [draftTo("ana@studio.example"), draftTo("bo@agency.example")], hang: true }], { root });
  s.clock.t = Date.parse("2026-11-26T09:01:00Z");
  await s.e().runs!.tick();
  await until(() => s.results().length === 2, 60000, "two drafts left");
  await s.close();
  closing.length = 0;

  // The runner starts again, its run's process ended with it.
  const again = await setUpEmployee({ root, rules: [...GROUNDS, { kind: "fork", text: "Today's run", calls: [draftTo("ana@studio.example")], reply: "done" }] });
  closing.push(again.close);
  await until(() => (again.e().runs?.listing().ended.length ?? 0) === 1, 60000, "the end of the run the runner stopped in");
  const leftover = again.e().runs!.listing().ended[0]!;
  expect(leftover).toMatchObject({ outcome: "failed", drafts: 2, tryingAgainAt: expect.any(String) });
  expect(again.e().drafts.toSend()[0]!.drafts).toHaveLength(2);
  await again.ready();
  const retry = await runAt(again, "2026-11-26T09:12:00Z");
  expect(retry).toMatchObject({ wasTheTryAgain: true });
  expect(again.results().at(-1)).toBe("A draft to ana@studio.example waits for your owner already: pick another.");
});
