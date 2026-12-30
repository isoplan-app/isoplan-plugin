// Reading a session through Codex's interface, of a stand-in that answers as `codex app-server` does.

import fs from "node:fs";
import path from "node:path";
import { afterEach, expect, test } from "vitest";
import { tempRoot } from "../../data-layer/fixture.js";
import { createSessionReader, type SessionReader } from "./session-reader.js";

const readers: SessionReader[] = [];
afterEach(() => readers.splice(0).forEach((reader) => reader.stop()));

/** A Codex whose app-server runs `body` for each message `m` it gets, and writes down each time it is started. */
function codexThat(body: string, over: { timeoutMs?: number; idleMs?: number } = {}) {
  const home = tempRoot();
  const script = path.join(home, "codex.mjs");
  const starts = path.join(home, "starts.jsonl");
  fs.writeFileSync(
    script,
    `import fs from "node:fs"; import { createInterface } from "node:readline";
fs.appendFileSync(${JSON.stringify(starts)}, JSON.stringify({ args: process.argv.slice(2), home: process.env.CODEX_HOME, isRemoteOff: process.env.CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED }) + "\\n");
const say = (m) => console.log(JSON.stringify(m));
createInterface({ input: process.stdin }).on("line", (line) => { const m = JSON.parse(line); ${body} });`,
  );
  const reader = createSessionReader({ codex: async () => ({ command: [process.execPath, script], home }), timeoutMs: 5000, ...over });
  readers.push(reader);
  return { reader, home, starts: () => fs.readFileSync(starts, "utf8").trim().split("\n").map((line) => JSON.parse(line) as object) };
}

const item = (type: string, id: string, more: object) => ({ type, id, ...more });
const typed = (id: string, ...texts: string[]) => item("userMessage", id, { content: texts.map((text) => ({ type: "text", text })) });

/** Something said, as it is read when Codex kept no time of it. */
const said = (id: string, by: "person" | "agent", text: string) => ({ id, by, at: null, text });

test("the newest turns come oldest first, with each thing said under an id of its own, and nothing the agent did", async () => {
  const turns = [
    { id: "t2", status: "inProgress", items: [typed("u2", "now the cart"), item("reasoning", "r1", { summary: ["think"] }), item("agentMessage", "a2", { text: "Looking." }), item("commandExecution", "c1", { command: "ls" }), typed("u3", "and the tests"), item("agentMessage", "a3", { text: "" })] },
    { id: "t1", status: "completed", items: [item("userMessage", "u1", { content: [{ type: "text", text: "hello" }, { type: "localImage", path: "a.png" }, { type: "text", text: "there" }] }), item("agentMessage", "a1", { text: "Hi." })] },
  ];
  const { reader, starts, home } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: ${JSON.stringify(turns)}, nextCursor: "more", asked: m.params } })`);
  expect(await reader.newestTurns("s1", 2)).toEqual({
    turns: [
      { id: "t1", said: [said("u1", "person", "hello\nthere"), said("a1", "agent", "Hi.")] },
      { id: "t2", said: [said("u2", "person", "now the cart"), said("a2", "agent", "Looking."), said("u3", "person", "and the tests")] },
    ],
    hasEarlier: true,
  });
  // It opens no session, looks for no updates, and is out of reach of Codex's remote control.
  expect(starts()).toEqual([{ args: ["-c", "features.plugins=false", "app-server"], home, isRemoteOff: "1" }]);
});

test("each has the time Codex kept of it, and a question to the person comes with its choices, also with no words beside it", async () => {
  const items = [
    item("agentMessage", "a1", { startedAtMs: 1000, completedAtMs: 2000, text: "Which?", questions: [{ title: "Table or list?", options: ["Table", "List"] }, { title: "Its name?", options: null }] }),
    item("agentMessage", "a2", { startedAtMs: 3000, completedAtMs: null, text: "", questions: [{ title: "Sure?", options: [] }] }),
    item("agentMessage", "a3", { text: "Going on.", questions: null }),
  ];
  const { reader } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: [{ id: "t1", items: ${JSON.stringify(items)} }] } })`);
  expect(await reader.newestTurns("s1", 1)).toEqual({
    turns: [
      {
        id: "t1",
        said: [
          { id: "a1", by: "agent", at: 2000, text: "Which?", questions: [{ title: "Table or list?", options: ["Table", "List"] }, { title: "Its name?", options: [] }] },
          { id: "a2", by: "agent", at: 3000, text: "", questions: [{ title: "Sure?", options: [] }] },
          { id: "a3", by: "agent", at: null, text: "Going on." },
        ],
      },
    ],
    hasEarlier: false,
  });
});

test("what it asks for is the newest turns with all their items", async () => {
  const { reader } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: [{ id: "t1", status: "completed", items: [{ type: "agentMessage", id: "a", text: JSON.stringify(m.params) }] }], nextCursor: null } })`);
  const read = await reader.newestTurns("s1", 3);
  if ("problem" in read) throw new Error(read.problem);
  expect(JSON.parse(read.turns[0]!.said[0]!.text)).toEqual({ threadId: "s1", limit: 3, sortDirection: "desc", itemsView: "full" });
  expect(read.hasEarlier).toBe(false);
});

test("an id too long for an office is the same shorter one each time, and two of them stay apart", async () => {
  const long = (end: string) => `msg_${"x".repeat(200)}${end}`;
  const { reader } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: [{ id: "t1", status: "completed", items: ${JSON.stringify([item("agentMessage", long("1"), { text: "One" }), item("agentMessage", long("2"), { text: "Two" })])} }] } })`);
  const ids = async () => {
    const read = await reader.newestTurns("s1", 1);
    return "problem" in read ? [read.problem] : read.turns.flatMap(({ said }) => said.map(({ id }) => id));
  };
  const first = await ids();
  expect(new Set(first).size).toBe(2);
  expect(first.every((id) => id.length <= 100)).toBe(true);
  expect(await ids()).toEqual(first);
});

test("whose fork a session is, null for one that is nobody's", async () => {
  const { reader, starts } = codexThat(`if (m.method === "thread/read") say({ id: m.id, result: { thread: { id: m.params.threadId, forkedFromId: m.params.threadId === "fork" ? "first" : null } } })`);
  expect(await Promise.all([reader.forkedFrom("fork"), reader.forkedFrom("first")])).toEqual([{ from: "first" }, { from: null }]);
  expect(starts()).toHaveLength(1);
});

test("one that can't be asked is said to be so in words, whatever went wrong, and within the time given", async () => {
  for (const [body, why] of [
    [`if (m.method === "thread/read") say({ id: m.id, error: { code: -32600, message: "thread not loaded: s1" } })`, /thread not loaded: s1/],
    [`process.exit(0)`, /ended/],
    [``, /no answer in time/],
    [`if (m.method === "thread/read") say({ id: m.id, result: { thread: {} } })`, /something else/],
    [`if (m.method === "thread/read") say({ id: m.id, result: null })`, /something else/],
  ] as const) {
    const { reader } = codexThat(body, { timeoutMs: 1500 });
    const read = await reader.forkedFrom("s1");
    expect("problem" in read ? read.problem : read, body).toMatch(why);
  }
  const { reader } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: "none" } })`);
  expect(await reader.newestTurns("s1", 1)).toMatchObject({ problem: expect.stringMatching(/something else/) });
});

test("no Codex known on this computer, or one that can't be started, can't be asked either", async () => {
  const unknown = createSessionReader({ codex: async () => null });
  expect(await unknown.forkedFrom("s1")).toMatchObject({ problem: expect.stringMatching(/where Codex is/) });
  const home = tempRoot();
  const gone = createSessionReader({ codex: async () => ({ command: [path.join(home, "no-codex.exe")], home }) });
  readers.push(gone);
  expect(await gone.forkedFrom("s1")).toMatchObject({ problem: expect.any(String) });
});

test("Codex is started again after one that ended or stopped answering, and ends once it isn't asked for a while", async () => {
  const answering = `if (m.method === "thread/read") { say({ id: m.id, result: { thread: { forkedFromId: null } } }); if (m.params.threadId === "last") process.exit(0); }`;
  const ends = codexThat(answering);
  expect(await ends.reader.forkedFrom("last")).toEqual({ from: null });
  await expect.poll(async () => (await ends.reader.forkedFrom("s1"), ends.starts().length), { timeout: 5000 }).toBe(2);
  expect(await ends.reader.forkedFrom("s1")).toEqual({ from: null });

  const silent = codexThat(`if (m.params?.threadId === "s1") say({ id: m.id, result: { thread: { forkedFromId: null } } })`, { timeoutMs: 1500 });
  expect(await silent.reader.forkedFrom("never")).toHaveProperty("problem");
  expect(await silent.reader.forkedFrom("s1")).toEqual({ from: null });
  expect(silent.starts()).toHaveLength(2);

  const idle = codexThat(answering, { idleMs: 100 });
  await idle.reader.forkedFrom("s1");
  await new Promise((resolve) => setTimeout(resolve, 400));
  await idle.reader.forkedFrom("s1");
  expect(idle.starts()).toHaveLength(2);
});

test("what the session's own agent wrote to it isn't something said, and a prompt that Codex names no window for is marked", async () => {
  const wrote = (id: string, to: string, prompt: string) => item("collabAgentToolCall", id, { tool: "sendInput", status: "completed", receiverThreadIds: [to], prompt });
  const items = [
    { ...typed("u1", "Go on"), clientId: "w1" },
    wrote("c1", "s1", "yes, the table"),
    { ...typed("u2", "yes, the table"), clientId: null },
    wrote("c2", "sub", "look at the cart"),
    { ...typed("u3", "look at the cart"), clientId: null },
    { ...typed("u4", "yes, the table"), clientId: "w2" },
  ];
  const { reader } = codexThat(`if (m.method === "thread/turns/list") say({ id: m.id, result: { data: [{ id: "t1", items: ${JSON.stringify(items)} }] } })`);
  expect(await reader.newestTurns("s1", 1)).toMatchObject({ turns: [{ said: [said("u1", "person", "Go on"), { ...said("u3", "person", "look at the cart"), isUnsigned: true }, said("u4", "person", "yes, the table")] }] });
});
