// What Isoplan reads of a session through Codex's own interface (src/codex/interface), in real Codex: all
// that was said, also while a turn runs, and which session a copy was made from. It is one Codex that is
// asked, whichever way the person's window was opened.

import { expect, onTestFinished, test, vi } from "vitest";
import { readCodexRecord } from "../src/runner/codex-record.js";
import { createSessionReader, type SessionReader } from "../src/codex/interface/session-reader.js";
import { codexKit, KEYS, shellStep, sleep, type CodexKit } from "./kit.js";
import type { Step } from "./scripted-model.js";
import type { Screen } from "./screen.js";
import { tellWhereCodexIs } from "./where-codex-is.js";

const WINDOWS = [
  ["as Codex opens one by default", true],
  ["in a window of its own", false],
] as const;

async function withReader(background: boolean, scripts: Record<string, Step[]> = {}): Promise<{ kit: CodexKit; codex: Screen; reader: SessionReader }> {
  const kit = await codexKit({ background }, scripts);
  await tellWhereCodexIs(kit.computer);
  for (const [name, value] of Object.entries(kit.computer.env)) vi.stubEnv(name, value);
  onTestFinished(() => void vi.unstubAllEnvs());
  const reader = createSessionReader({ codex: () => readCodexRecord(kit.computer.claudeDir) });
  onTestFinished(reader.stop);
  return { kit, codex: await kit.open(), reader };
}

/** The ids of the sessions the app was told of, the newest last: Codex's ids begin with their time. */
const sessions = (kit: CodexKit) => kit.app.sessions().sort();

test.each(WINDOWS)("all that was said is read while the turn runs, each under an id that stays, in a session %s", async (_, background) => {
  let goOn = () => {};
  const held = new Promise<void>((resolve) => (goOn = resolve));
  const { kit, codex, reader } = await withReader(background, { talk: [{ ...shellStep("echo one"), words: "I will use a table." }, { ...shellStep("echo two"), words: "No, a list: ✓ “fits”." }, { say: "All done.", after: () => held }] });
  await codex.type("hello there");
  await codex.until(/Done\./, { ms: 40_000 });
  const [id = ""] = sessions(kit);
  const read = async (count: number) => {
    const found = await reader.newestTurns(id, count);
    if ("problem" in found) throw new Error(found.problem);
    return found;
  };
  const first = await read(5);
  expect(first.turns.map(({ said }) => said.map(({ by, text }) => [by, text]))).toEqual([[["person", "hello there"], ["agent", "Done."]]]);
  expect(first.hasEarlier).toBe(false);

  await codex.type("RUN:talk");
  const during = [["person", "RUN:talk"], ["agent", "I will use a table."], ["agent", "No, a list: ✓ “fits”."]];
  await expect.poll(async () => (await read(1)).turns.map(({ said }) => said.map(({ by, text }) => [by, text])), { timeout: 40_000 }).toEqual([during]);
  const running = await read(1);
  expect(running.hasEarlier).toBe(true);
  goOn();
  await codex.until(/All done\./, { ms: 40_000 });
  await expect.poll(async () => (await read(1)).turns[0]!.said.length, { timeout: 20_000 }).toBe(4);
  const over = await read(2);
  expect(over.turns.map((turn) => turn.id)).toEqual([first.turns[0]!.id, running.turns[0]!.id]);
  expect(over.turns[0]).toEqual(first.turns[0]);
  // What was read in the middle of the turn has the ids it has at the end of it.
  expect(over.turns[1]!.said.slice(0, 3)).toEqual(running.turns[0]!.said);
  const ids = over.turns.flatMap(({ said }) => said.map((one) => one.id));
  expect(new Set(ids).size).toBe(ids.length);
  // Codex keeps the time of each, to the millisecond.
  const times = over.turns.flatMap(({ said }) => said.map(({ at }) => at ?? 0));
  expect(times[0]).toBeGreaterThan(Date.now() - 300_000);
  expect([...times].sort((a, b) => a - b)).toEqual(times);
  expect(await reader.forkedFrom(id)).toEqual({ from: null });
});

test("a question the agent asks its person while it works is read with its choices", async () => {
  const ask = { call: { name: "request_user_input_async", arguments: JSON.stringify({ questions: [{ title: "Table or list?", options: ["Table", "List"] }] }) } };
  const { kit, codex, reader } = await withReader(false, { ask: [{ ...ask, words: "One thing first." }, { say: "Going on." }] });
  await codex.type("RUN:ask");
  await codex.until(/Table or list\?/, { ms: 40_000 });
  const read = async () => {
    const found = await reader.newestTurns(sessions(kit)[0] ?? "", 1);
    return "problem" in found ? [] : found.turns.flatMap(({ said }) => said.map(({ by, text, questions }) => ({ by, text, ...(questions && { questions }) })));
  };
  await expect.poll(read, { timeout: 20_000 }).toEqual([
    { by: "person", text: "RUN:ask" },
    { by: "agent", text: "One thing first." },
    // Codex writes it out in words too.
    { by: "agent", text: "Table or list?\n- Table\n- List", questions: [{ title: "Table or list?", options: ["Table", "List"] }] },
    { by: "agent", text: "Going on." },
  ]);
});

test.each(WINDOWS)("a copy made with /fork says which session it was made from, in a session %s", async (_, background) => {
  const { kit, codex, reader } = await withReader(background);
  await codex.type("hello there");
  await codex.until(/Done\./, { ms: 40_000 });
  await codex.type("/fork");
  await sleep(3000);
  if (/Where should the (new|forked) conversation run/.test(codex.text())) await codex.press(KEYS.enter);
  await sleep(2000);
  await codex.type("and now this");
  await expect.poll(() => sessions(kit).length, { timeout: 40_000 }).toBe(2);
  const [first = "", fork = ""] = sessions(kit);
  expect(await reader.forkedFrom(fork)).toEqual({ from: first });
  await expect.poll(async () => JSON.stringify(await reader.newestTurns(fork, 5)), { timeout: 20_000 }).toMatch(/hello there[^]*and now this/);
});

test("a session Codex knows nothing of can't be asked about, and it says why", async () => {
  const { reader } = await withReader(false);
  for (const asked of [reader.forkedFrom("01a2c268-8b98-72e3-8a21-9a49c67d53b8"), reader.newestTurns("01a2c268-8b98-72e3-8a21-9a49c67d53b8", 1)]) expect(await asked).toMatchObject({ problem: expect.stringMatching(/01a2c268-8b98/) });
});
