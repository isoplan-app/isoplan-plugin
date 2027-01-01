// Experts switched off on this computer (runner.json's experts.enabled, isoplan-app#545): nothing starts
// and nobody is answered, and everything on disk waits as it is until they are on again.

import fs from "node:fs";
import path from "node:path";
import { PROTOCOL_VERSION, type ExpertDirectoryEntry, type ExpertRecordMessage } from "@isoplan/protocol";
import { expect, test, vi } from "vitest";
import { modDir, tempRoot } from "../data-layer/fixture.js";
import { BASE, until } from "./expert-fixture.js";
import { ADA, computer, DEFINITION, directoryOf, entryOf, installedInstance, OTHER_RECORD, readJsonFile, RECORD, SAM, SERVER, sharingDirectoryOf, writeExpertFile, type Computer } from "./expert-stack-fixture.js";
import { waitingPath, type WaitingThing } from "./what-was-learned-waiting-to-be-sent.js";

// The empty folder git runs with as its hooks (handoff/take.ts noHooks) is made in the Claude folder: a temp one, never this machine's.
vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(tempRoot(), "claude"));
vi.setConfig({ testTimeout: 60000 });

const THIRD_RECORD = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const OWN = entryOf({ key: "billing", expertRecordId: OTHER_RECORD, owner: SAM, yours: true });
const NEW = entryOf({ key: "pricing", expertRecordId: THIRD_RECORD });
const ALL = [entryOf(), OWN];
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const listed = (c: Computer) => c.of("expert-instance-states").at(-1)?.instances ?? null;
const trunkStarts = (c: Computer) => c.claude().filter((l) => l.kind === "trunk" && l.argv).length;

const trunkOf = (c: Computer, key: string) => readJsonFile<{ generations: { trunk: string }[] }>(c.file("experts", key, "state.json")).generations[0]!.trunk;

/** Every file of this computer's experts, its trunks' transcripts included, with its text and when it was written. */
function onDisk(c: Computer) {
  const out: Record<string, string> = {};
  for (const folder of [c.file("experts"), c.file("expert-instances"), c.file("deleted-experts"), path.join(c.root, "projects")]) {
    for (const f of fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }) : []) {
      const file = path.join(f.parentPath, f.name);
      if (f.isFile()) out[path.relative(c.file(), file)] = `${fs.statSync(file).mtimeMs} ${fs.readFileSync(file, "utf8")}`;
    }
  }
  return out;
}

/** A computer that ran an instance of Ada's expert and its person's own published one while experts were on, each ready, with a thing learned waiting to be sent; stopped since. */
async function ranWhileOn() {
  const c = await computer({ rules: BASE, before: installedInstance(SERVER, RECORD) });
  writeExpertFile(c, { name: "billing" });
  await c.experts.refresh("billing");
  c.take(directoryOf([entryOf()]));
  await until(() => c.of("expert-definition").length === 1, 30000);
  c.take({ type: "expert-definition-result", v: PROTOCOL_VERSION, key: "billing", outcome: "published", expertRecordId: OTHER_RECORD, revision: 1 });
  c.take(directoryOf(ALL));
  await until(() => listed(c)?.length === 2 && listed(c)!.every((i) => i.state === "ready"), 30000);
  await c.close();
  await settle();
  const thing: WaitingThing = { id: "7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a", text: "A thing learned.", files: [], learnedAt: new Date().toISOString(), generation: 1, firstLine: "A thing learned.", parts: { [RECORD]: { server: SERVER } }, added: true };
  fs.writeFileSync(waitingPath(c.file("experts", "adr")), JSON.stringify({ version: 1, things: [thing] }));
  // The trunks' transcripts, which the fake claude doesn't write.
  for (const key of ["adr", "billing"]) {
    fs.mkdirSync(path.join(c.root, "projects", key), { recursive: true });
    fs.writeFileSync(path.join(c.root, "projects", key, `${trunkOf(c, key)}.jsonl`), "");
  }
  return c;
}

test("runner.json ships with experts off", () => {
  expect(readJsonFile<{ experts: unknown }>(path.join(modDir, "runner.json")).experts).toEqual({ enabled: false });
});

test("switched off: nothing starts or is cloned, a set-up asked for is listed as failed with why, and no expert file, instance file, trunk or thing learned changes, whatever the office says, a deletion included; switched on again, both are ready as they were with no new grounding", async () => {
  const was = await ranWhileOn();
  const before = onDisk(was);
  expect(Object.keys(before)).toEqual(expect.arrayContaining([path.join("experts", "billing.json"), path.join("expert-instances", "adr.json"), path.join("experts", "adr", "state.json"), path.join("experts", "adr", "expert-records.json")]));
  const ran = was.claude().length;

  const c = await computer({ root: was.root, rules: BASE, checkout: null, expertsEnabled: false, clone: () => "never" });
  try {
    expect(c.experts.hosted()).toEqual([]);
    expect(c.experts.idle()).toBe(true);
    // Its trunks are still known as an expert's, so none is taken for a person's session.
    expect(c.experts.isExpertSession(trunkOf(was, "adr"))).toBe(true);
    expect(onDisk(c)).toEqual(before);

    const says = async (experts: ExpertDirectoryEntry[]) => (c.take(sharingDirectoryOf(experts)), await settle());
    await says([...ALL, NEW]);
    const record = (o: Partial<ExpertRecordMessage>): ExpertRecordMessage => ({ type: "expert-record", v: PROTOCOL_VERSION, expertRecordId: RECORD, revision: 2, owner: ADA, definition: { ...DEFINITION, subject: "Changed." }, ...o });
    c.take(record({}));
    c.take(record({ expertRecordId: OTHER_RECORD, owner: SAM, yours: true, definition: { ...DEFINITION, key: "billing", subject: "Changed." } }));
    for (const [key, expertRecordId] of [["pricing", THIRD_RECORD], ["adr", RECORD]] as const) c.take({ type: "set-up-expert-instance", v: PROTOCOL_VERSION, request: `r-${key}`, key, expertRecordId, by: SAM });
    await settle();
    expect(onDisk(c)).toEqual(before);
    const refused = (key: string, expertRecordId: string) => ({ key, expertRecordId, state: "failed", failure: { why: "other", detail: "experts are switched off on this computer" } });
    expect(listed(c)).toEqual([refused("pricing", THIRD_RECORD), refused("adr", RECORD)]);

    // Their owner changed, then their records gone from the directory, then deleted.
    await says([entryOf({ owner: SAM, yours: true }), { ...OWN, owner: ADA, yours: undefined }]);
    await says([]);
    c.reconnect();
    await says([]);
    c.take({ type: "expert-deleted", v: PROTOCOL_VERSION, key: "adr", expertRecordId: RECORD, by: ADA });
    c.take({ type: "expert-deleted", v: PROTOCOL_VERSION, key: "billing", expertRecordId: OTHER_RECORD, by: SAM });
    await settle();
    expect(onDisk(c)).toEqual(before);

    expect(c.claude()).toHaveLength(ran);
    expect(c.cloned).toEqual([]);
    expect(c.git.calls).toEqual([]);
    // Only listings: no definition that could overwrite a record, nothing asked for and nothing learned.
    expect(new Set(c.sent.get(SERVER)!.map((m) => m.type))).toEqual(new Set(["expert-instance-states"]));
    expect(listed(c)).toEqual([]);
  } finally {
    await c.close();
  }

  const again = await computer({ root: was.root, rules: BASE });
  try {
    again.take(directoryOf(ALL));
    await until(() => listed(again)?.length === 2 && listed(again)!.every((i) => i.state === "ready"), 30000);
    expect(listed(again)!.map((i) => [i.key, i.expertRecordId])).toEqual([["adr", RECORD], ["billing", OTHER_RECORD]]);
    expect(trunkStarts(again)).toBe(2);
    expect(again.of("expert-definition")).toEqual([]);
  } finally {
    await again.close();
  }
});

test("an expert deleted while they were off goes once they are on again, its owner's file moved aside and not published as a new expert", async () => {
  const was = await ranWhileOn();
  const before = onDisk(was);
  const off = await computer({ root: was.root, expertsEnabled: false });
  off.take(directoryOf([]));
  await settle();
  await off.close();
  expect(onDisk(was)).toEqual(before);

  const c = await computer({ root: was.root, rules: BASE });
  try {
    c.take(directoryOf([]));
    c.take({ type: "expert-deleted", v: PROTOCOL_VERSION, key: "billing", expertRecordId: OTHER_RECORD, by: ADA });
    await until(() => !fs.existsSync(c.file("experts", "adr")) && !fs.existsSync(c.file("experts", "billing")), 30000);
    expect(fs.existsSync(c.file("expert-instances", "adr.json"))).toBe(false);
    expect(fs.existsSync(c.file("experts", "billing.json"))).toBe(false);
    expect(fs.readdirSync(c.file("deleted-experts"))).toHaveLength(1);
  } finally {
    await c.close();
  }
});

test("switched off, nobody asks an expert: a session the office lets ask one is told of none, a question from it, one still waiting from before and an employee's run are each told experts are off, and no set-up is offered", async () => {
  const was = await ranWhileOn();
  const waiting = { id: "toolu_0", session: "s1", server: SERVER, key: "adr", expertRecordId: RECORD, blocking: false, text: "Where is it held?", state: "asking", askedAt: Date.now(), shown: false, counts: true, restarts: 0, sent: "asking" };
  const c = await computer({ root: was.root, expertsEnabled: false, setUpWithoutAsking: true, before: ({ file }) => fs.writeFileSync(file("runner", "expert-questions-asked-here.json"), JSON.stringify({ version: 1, questions: [waiting] })) });
  try {
    c.take(directoryOf([...ALL, NEW]));
    c.connect("s1");
    expect(c.lines("s1")).toMatchObject([{ type: "asked", question: "toolu_0", state: "dropped", note: "experts are switched off on this computer" }]);
    c.rights.tap("s1", c.sessionFolder, { type: "expert-rights", v: PROTOCOL_VERSION, experts: [{ name: "adr", subject: DEFINITION.subject, repo: "app", host: "Ada" }], server: SERVER });
    await until(() => c.lines("s1").some((l) => l.type === "expert-rights"));
    expect(c.lines("s1").at(-1)).toEqual({ type: "expert-rights", v: PROTOCOL_VERSION, experts: [], server: SERVER });
    expect(c.rights.rights("s1", SERVER)).toEqual([]);

    const told = await c.asking.ask({ type: "ask-expert", v: 1, token: "", session: "s1", cwd: c.sessionFolder, servers: [SERVER], expert: "adr", question: "Where is it held?", blocking: true, key: "toolu_1" });
    expect(told).toEqual({ text: "Expert adr, question toolu_1: experts are switched off on this computer. Explore this yourself (EXPERT_UNKNOWN)", failed: true, code: "EXPERT_UNKNOWN" });
    for (const expert of ["adr", "pricing"]) {
      const run = await c.asking.askForAnEmployeeRun({ employee: "adams-outreach", server: SERVER, run: "5d2c1b0a-9f8e-4d7c-8b6a-5f4e3d2c1b0a", expert, question: "Which tone?", waitMs: 5000 });
      expect(run.text).toContain("experts are switched off on this computer. Carry on without it");
      expect(run.answer).toBeUndefined();
    }
    expect(c.cloned).toEqual([]);
    expect(c.of("expert-set-up-offered")).toEqual([]);
    expect(c.lines("s1").some((l) => l.type === "expert-set-up-offer")).toBe(false);
  } finally {
    await c.close();
  }
});
