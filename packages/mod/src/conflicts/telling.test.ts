// What waits to be shown in a session, and to whom.

import { expect, test } from "vitest";
import type { ConflictMessage } from "@isoplan/protocol";
import type { ConflictsLine } from "./lines.js";
import { createTelling } from "./telling.js";

const LEAD = "claude-code:kim:lead";
const about = { server: "https://a.example", id: "cf-1" };
const held: ConflictMessage = { type: "conflict", v: 1, agent: LEAD, file: "cart.ts", key: "k1", text: "Sam's agent edited cart.ts.", between: { id: "cf-1", session: "claude-code:sam", person: "Sam", waitHours: 4 } };
function start(who: (agent: string) => { agent: string; subagent?: string | null } = (agent) => ({ agent })) {
  const lines: (ConflictsLine | ConflictMessage)[] = [];
  const telling = createTelling({ whoHears: who, forLead: async (task) => `For ${task ?? "one"}.` });
  return { lines, telling, emit: (line: ConflictsLine | ConflictMessage) => void lines.push(line) };
}

test("a note is said to whoever listens, and again to one that starts over, until it was shown", async () => {
  const { lines, telling, emit } = start();
  telling.to(emit);
  await telling.note(about, { agent: LEAD, text: "Fit them together.", revision: 2 });
  const note = { type: "conflict-note", v: 1, ...about, agent: LEAD, text: "Fit them together.", revision: 2 };
  expect(lines).toEqual([note]);
  telling.to(emit);
  await telling.settled();
  expect(lines).toEqual([note, note]);
  expect(telling.waits("cf-1", 2)).toBe(true);
  expect(telling.shown({ ...about, revision: 1 })).toBe(false);
  expect(telling.shown({ ...about, revision: 2 })).toBe(true);
  telling.to(emit);
  await telling.settled();
  expect(lines).toHaveLength(2);
});

test("nobody listens yet: it waits for someone who does", async () => {
  const { lines, telling, emit } = start();
  await telling.note(about, { agent: LEAD, text: "Fit them together." });
  telling.to(emit);
  await telling.settled();
  expect(lines).toEqual([{ type: "conflict-note", v: 1, ...about, agent: LEAD, text: "Fit them together." }]);
});

test("a newer note takes the older one's place, and one not needed any more is taken back", async () => {
  const { lines, telling, emit } = start();
  telling.to(emit);
  telling.held(about, held);
  telling.today(about, held);
  await telling.note(about, { agent: LEAD, text: "New." });
  telling.drop(about);
  telling.drop(about);
  await telling.settled();
  expect(lines.map((l) => l.type)).toEqual(["conflict-note-held", "conflict", "conflict-note", "conflict-note-dropped"]);
  expect(lines[1]).toBe(held);
  telling.to(emit);
  await telling.settled();
  expect(lines).toHaveLength(4);
});

test("a subagent's note goes to its lead once it has finished, also when that is after it was said", async () => {
  let finished = false;
  const { lines, telling, emit } = start((agent) => (finished && agent !== LEAD ? { agent: LEAD, subagent: "Fix it" } : { agent }));
  telling.to(emit);
  await telling.note(about, { agent: "claude-code:w1", text: "Fit them together." });
  finished = true;
  telling.agentsChanged();
  telling.agentsChanged();
  await telling.settled();
  expect(lines).toEqual([expect.objectContaining({ agent: "claude-code:w1", text: "Fit them together." }), expect.objectContaining({ agent: LEAD, text: "For Fix it.\n\nFit them together." })]);
});

test("a notice for the person waits beside the note, by itself", async () => {
  const { lines, telling, emit } = start();
  telling.to(emit);
  await telling.note(about, { agent: LEAD, text: "It is left to them.", quiet: true });
  const notice = { how: "for-people", with: "Sam", title: "Total", severity: "high", summary: "Two ways." } as const;
  telling.notice(about, 3, notice);
  expect(lines.at(-1)).toEqual({ type: "conflict-notice", v: 1, ...about, revision: 3, ...notice });
  expect(telling.shown({ ...about })).toBe(true);
  expect(telling.waits("cf-1", 3)).toBe(true);
  expect(telling.shown({ ...about, revision: 3 })).toBe(true);
  expect(telling.waits("cf-1", 3)).toBe(false);
});

test("the files that agree_on_conflict is for are said when they change", () => {
  const { lines, telling, emit } = start();
  telling.to(emit);
  telling.open([]);
  const files = () => [{ path: "/r/a.ts", with: "Sam" }];
  telling.open(files());
  telling.open(files());
  expect(lines).toEqual([{ type: "conflicts-open", v: 1, files: [] }, { type: "conflicts-open", v: 1, files: files() }]);
  telling.to(emit);
  expect(lines).toHaveLength(3);
});
