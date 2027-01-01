// What the owner and their agent say in a Codex session, from a stand-in for Codex's interface and for its
// hooks; kit-codex has both as real Codex gives them.

import { beforeEach, expect, test, vi } from "vitest";
import type { Said, SessionReader, Turn } from "../../codex/interface/session-reader.js";
import type { TypedBy } from "../../codex/prompt/typed-by.js";
import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { ownerSaid } from "../../multiplayer/owner-said.js";
import { createRelay } from "../../multiplayer/relay.js";
import { createCodexConversation } from "./conversation-from-codex.js";

const T0 = Date.parse("2026-12-29T12:00:00Z");
beforeEach(() => void vi.useFakeTimers({ now: T0, toFake: ["Date"] }));

const reply = (...answers: [question: string, answer: unknown][]) => `<send_user_message_question_reply>\n${JSON.stringify(answers.map(([question, answer]) => ({ answer, question, questionItemId: "x" })))}\n</send_user_message_question_reply>`;

function session({ by = {} as Record<string, TypedBy> } = {}) {
  const turns: Turn[] = [];
  const asked: number[] = [];
  let problem: string | null = null;
  const log: string[] = [];
  const newestTurns: SessionReader["newestTurns"] = async (_session, count) => {
    asked.push(count);
    return problem ? { problem } : { turns: structuredClone(turns.slice(-count)), hasEarlier: turns.length > count };
  };
  const conversation = createCodexConversation({ session: "s1", transcript: () => "/t", newestTurns, beganBy: async (_transcript, turn) => by[turn] ?? "person", log: (text) => void log.push(text) });
  let n = 0;
  const event = (name: AgentEvent["event"], turn: string, more: object = {}) => conversation.heard({ source: "codex", session: "s1", thread: "s1", event: name, at: Date.now(), data: { turn_id: turn, ...more } } as unknown as AgentEvent);
  return {
    conversation,
    asked,
    log,
    breaks: (why: string | null) => void (problem = why),
    /** Codex has it, as its interface would say it. */
    has(turn: string, by: Said["by"], text: string, more: Partial<Said> = {}) {
      if (turns.at(-1)?.id !== turn) turns.push({ id: turn, said: [] });
      turns.at(-1)!.said.push({ id: `i${++n}`, by, at: Date.now(), text, ...more });
    },
    event,
    prompt: (turn: string, prompt: string) => event("UserPromptSubmit", turn, { prompt }),
    stop: (turn: string, last: string) => event("Stop", turn, { last_assistant_message: last, stop_hook_active: false }),
    /** The passes of the next seconds, a second apart. */
    async passes(count = 1, turnOpen = false, since = T0) {
      let read = conversation.read({ turnOpen, working: turnOpen }, since);
      for (let i = 0; i < count; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        vi.setSystemTime(Date.now() + 1000);
        read = conversation.read({ turnOpen, working: turnOpen }, since);
      }
      return read;
    },
  };
}
const words = ({ said }: { said: readonly { from: string; text: string }[] }) => said.map(({ from, text }) => `${from}: ${text}`);

test("all that is said is read from Codex as its hooks tell of something, in order, each under the id Codex has for it", async () => {
  const s = session();
  s.has("t1", "person", "Add a refund limit");
  s.prompt("t1", "Add a refund limit");
  s.has("t1", "agent", " I'll use a table. ");
  s.event("PreToolUse", "t1");
  const during = await s.passes(1, true);
  expect(words(during)).toEqual(["owner: Add a refund limit", "agent: I'll use a table."]);
  expect(during).toMatchObject({ turnOpen: true, working: true, missingUntil: null });
  // Added to the running turn, which has the same turn_id.
  s.has("t1", "person", "No, a list");
  s.prompt("t1", "No, a list");
  s.has("t1", "agent", "Done.");
  s.stop("t1", "Done.");
  const over = await s.passes(2);
  expect(words(over)).toEqual(["owner: Add a refund limit", "agent: I'll use a table.", "owner: No, a list", "agent: Done."]);
  expect(over.said.map(({ id }) => id)).toEqual(["i1", "i2", "i3", "i4"]);
  expect(over.turnOpen).toBe(false);
});

test("a turn isn't over before its last words were read, which Codex may have a moment after its hook", async () => {
  const s = session();
  s.has("t1", "person", "go");
  s.prompt("t1", "go");
  s.stop("t1", "Done.");
  expect(await s.passes(2)).toMatchObject({ turnOpen: true, said: [{ text: "go" }] });
  s.has("t1", "agent", "Done.");
  expect(await s.passes(2)).toMatchObject({ turnOpen: false, said: [{ text: "go" }, { text: "Done." }] });
});

test("a prompt that never went in, as another tool's hook kept it, isn't waited for long, nor taken for said", async () => {
  const s = session();
  s.prompt("t1", "never mind");
  expect(await s.passes(2)).toMatchObject({ turnOpen: true, said: [] });
  expect(await s.passes(12)).toMatchObject({ turnOpen: false, said: [] });
});

test("Isoplan's own lines and what another program queued aren't the owner's words, and what they type into such a turn is", async () => {
  const s = session({ by: { t1: "program", t2: "program", t3: "unknown", t4: "unknown" } });
  s.has("t1", "person", "Isoplan: a message from Adam has come.");
  s.has("t1", "person", "The table, please");
  s.has("t2", "person", "use a list, says the program");
  s.has("t3", "person", "Isoplan: a message from Adam has come.");
  s.has("t4", "person", "typed, as far as is known");
  s.event("PreToolUse", "t4");
  const { said } = await s.passes(3);
  expect(words({ said })).toEqual(["owner: The table, please", "owner: typed, as far as is known"]);
  const at = new Date(T0).toISOString();
  expect(ownerSaid(said, "The table, please", at)).toBe(true);
  // Who sent it isn't known, so it isn't proof of what the owner wants.
  expect(ownerSaid(said, "typed, as far as is known", at)).toBe(false);
});

test("who began a turn is asked again while it isn't known", async () => {
  const by: Record<string, TypedBy> = { t1: "unknown" };
  const s = session({ by });
  s.has("t1", "person", "the table");
  s.event("PreToolUse", "t1");
  expect(ownerSaid((await s.passes(1)).said, "the table", new Date(T0).toISOString())).toBe(false);
  by.t1 = "person";
  s.event("PreToolUse", "t1");
  expect(ownerSaid((await s.passes(1)).said, "the table", new Date(T0).toISOString())).toBe(true);
});

test("a question of the agent's and its answer are read as people say them, and a short answer counts as the owner's own", async () => {
  const s = session();
  s.has("t1", "agent", "Table or list?\n- Table\n- List", { questions: [{ title: "Table or list?", options: ["Table", "List"] }] });
  s.has("t1", "person", reply(["Table or list?", "Table"]));
  s.has("t1", "person", reply(["Table or list?", "Table"], ["How many?", " Up to 5 "], ["And then?", null]));
  s.prompt("t1", reply(["Table or list?", "Table"]));
  const { said } = await s.passes(1);
  expect(words({ said })).toEqual(["agent: Table or list?\n- Table\n- List", "owner: Table", "owner: Table or list?\nTable", "owner: How many?\nUp to 5"]);
  expect(said.map(({ id }) => id)).toEqual(["i1", "i2", "i3:1", "i3:2"]);
  expect(ownerSaid(said, "table", new Date(T0).toISOString())).toBe(true);
  expect(ownerSaid(said.slice(3), "Up to 5", new Date(T0).toISOString())).toBe(true);
});

test("a skill picked from Codex's list reads as it is typed, without the path on this computer", async () => {
  const s = session();
  s.has("t1", "person", "[$isoplan:handover](C:\\Users\\noor\\SKILL.md) to Kim, see [the notes](notes.md)");
  s.event("PreToolUse", "t1");
  expect(words(await s.passes(1))).toEqual(["owner: $isoplan:handover to Kim, see [the notes](notes.md)"]);
});

test("while Codex can't be asked, what its hooks tell is used, and what they don't tell is there once it can, with nothing twice", async () => {
  const s = session();
  s.breaks("Codex didn't start");
  s.has("t1", "person", "Which one?");
  s.prompt("t1", "Which one?");
  s.has("t1", "agent", "Let me look.");
  s.event("PreToolUse", "t1");
  s.has("t1", "agent", "The table.");
  s.stop("t1", "The table.");
  const without = await s.passes(1);
  expect(words(without)).toEqual(["owner: Which one?", "agent: The table."]);
  expect(without.turnOpen).toBe(false);
  s.has("t2", "person", "Thanks");
  s.prompt("t2", "Thanks");
  expect(words(await s.passes(2, true))).toEqual(["owner: Which one?", "agent: The table.", "owner: Thanks"]);
  // Said once in the log, not at every try.
  expect(s.log).toHaveLength(1);
  expect(s.log[0]).not.toMatch(/Which one|table/);
  s.breaks(null);
  const after = await s.passes(30, true);
  expect(words(after)).toEqual(["owner: Which one?", "agent: Let me look.", "agent: The table.", "owner: Thanks"]);
  // Under the ids they went out with.
  expect([after.said[0]!.id, after.said[2]!.id]).toEqual(without.said.map(({ id }) => id));
  s.has("t2", "agent", "Welcome.");
  s.stop("t2", "Welcome.");
  expect((await s.passes(2)).said.slice(0, 4)).toEqual(after.said);
});

test("the same words said twice while Codex couldn't be asked stay two", async () => {
  const s = session();
  s.breaks("no");
  for (const _ of [1, 2]) {
    s.has("t1", "person", "go on");
    s.prompt("t1", "go on");
  }
  const { said } = await s.passes(1, true);
  expect(said).toHaveLength(2);
  s.breaks(null);
  expect((await s.passes(30, true)).said).toEqual(said);
});

test("a long conversation is read back to where it is wanted from, and says when some of it wasn't", async () => {
  const s = session();
  for (let i = 0; i < 40; i++) {
    s.has(`t${i}`, "person", `p${i}`, { at: T0 + i });
    s.has(`t${i}`, "agent", `a${i}`, { at: T0 + i });
  }
  s.event("PreToolUse", "t39");
  const { said, missingUntil } = await s.passes(1, false, T0 + 30);
  expect(said[0]!.text).toBe("p15");
  // Older than what is wanted, so nothing of that is missing.
  expect(missingUntil).toBe(T0 + 15);
  // From then on only the newest is read again.
  s.asked.length = 0;
  s.has("t39", "agent", "more");
  s.event("PreToolUse", "t39");
  expect((await s.passes(1)).said.at(-1)!.text).toBe("more");
  expect(new Set(s.asked)).toEqual(new Set([1]));
});

test("turns that came while nothing was read are found again back to the last one that was", async () => {
  const s = session();
  s.has("t0", "person", "first");
  s.event("PreToolUse", "t0");
  await s.passes(1);
  s.has("t0", "agent", "the end of the first");
  for (let i = 1; i < 8; i++) s.has(`t${i}`, "agent", `a${i}`);
  s.event("PreToolUse", "t7");
  const { said, missingUntil } = await s.passes(1);
  expect(said.map(({ text }) => text)).toEqual(["first", "the end of the first", ...Array.from({ length: 7 }, (_, i) => `a${i + 1}`)]);
  expect(missingUntil).toBe(null);
});

test("a message Codex kept no time of never seems newer than it can be", async () => {
  const s = session();
  s.has("t1", "person", "long ago", { at: null });
  s.event("PreToolUse", "t1");
  expect(Date.parse((await s.passes(1)).said[0]!.at)).toBeLessThan(T0);
  s.has("t1", "agent", "now", { at: null });
  s.event("PreToolUse", "t1");
  expect(Date.parse((await s.passes(1)).said[1]!.at)).toBeGreaterThanOrEqual(T0);
});

test("nothing is asked of Codex while nothing happens", async () => {
  const s = session();
  s.has("t1", "person", "hello");
  s.prompt("t1", "hello");
  await s.passes(5);
  s.asked.length = 0;
  await s.passes(20);
  expect(s.asked).toEqual([]);
});

test("a prompt added to a turn, which Codex names no window for, goes on as the owner's and proves nothing", async () => {
  const s = session();
  s.has("t1", "person", "Which is better?", { isUnsigned: true });
  s.has("t1", "person", "the table", { isUnsigned: true });
  s.event("PreToolUse", "t1");
  const { said } = await s.passes(1);
  const at = new Date(T0).toISOString();
  expect(words({ said })).toEqual(["owner: Which is better?", "owner: the table"]);
  // Codex's own file says who began a turn.
  expect([ownerSaid(said, "Which is better?", at), ownerSaid(said, "the table", at)]).toEqual([true, false]);
});

/** What goes to a colleague who joined a minute ago, from an app that starts now. `from`: how long ago the last was said that they have. */
async function passedOn(s: ReturnType<typeof session>, from: number | null, liveSeconds = 60) {
  const sent: string[] = [];
  let isMissed = false;
  const relay = createRelay({ send: (m) => (sent.push(...m.said.map(({ text }) => text!)), (isMissed ||= !!m.missed), true) });
  relay.state({ type: "multiplayer-state", v: 1, sessions: [{ id: "mp-1", role: "owner", other: "Adam", state: "live", listening: true, liveSeconds, passOn: from === null ? {} : { from: new Date(T0 - from * 1000).toISOString() } }] });
  for (let i = 0; i < 3; i++) relay.pass(await s.passes(i && 1, false, T0 - (from ?? liveSeconds) * 1000), []);
  return { sent, isMissed };
}

test("an app that starts again sends a colleague only what their agent hasn't had, though Codex wasn't read yet as it first looked", async () => {
  const s = session();
  for (const [ago, text] of [[90, "before he joined"], [50, "one"], [40, "two"], [5, "while the app was away"]] as const) s.has(`t${ago}`, "person", text, { at: T0 - ago * 1000 });
  expect(await passedOn(s, 40)).toEqual({ sent: ["while the app was away"], isMissed: false });
});

test("of a session that Codex keeps no times of, what was said before the app could look is never sent, and a colleague's agent is told that some may be missing, but not as they join", async () => {
  const said = () => {
    const s = session();
    for (const text of ["before he joined", "while the app was away"]) s.has(text, "person", text, { at: null });
    return s;
  };
  expect(await passedOn(said(), 40)).toEqual({ sent: [], isMissed: true });
  expect(await passedOn(said(), null)).toEqual({ sent: [], isMissed: true });
  expect(await passedOn(said(), null, 1)).toEqual({ sent: [], isMissed: false });
});
