import fs from "node:fs";
import path from "node:path";
import type { MultiplayerSaid } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { modDir } from "../data-layer/fixture.js";
import type { SessionConversation } from "../data-layer/claude-code.js";
import type { Answered, Ask } from "../runner/answerer.js";
import { createForkSlots } from "../runner/runner.js";
import { createWatch, type Watched } from "./watch.js";

const USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const START = Date.parse("2026-12-25T12:00:00Z");
const waiting: MultiplayerSaid[] = [{ id: "a", from: "agent", at: new Date(START).toISOString(), text: "PRIVATE words" }];
const idle: SessionConversation = { said: [], missingUntil: null, turnOpen: false, working: false };

function open({ settings = {}, answer = async (): Promise<Answered> => ({ ok: true, text: '```json\n{"tell": "Adam dropped the limit."}\n```', usage: USAGE }) } = {}) {
  const asked: Ask[] = [];
  const logged: string[] = [];
  const clock = { now: START };
  const watch = createWatch({
    answerer: { lead: async () => ({ cwd: "", working: false, compacted: false, context: 0, lastActive: 0 }), ask: async (_s, _l, ask) => (asked.push(ask), answer()) },
    forks: createForkSlots(),
    settings: async () => ({ watchWhileAway: true, watchChecksPerHour: 20, watchTimeoutSeconds: 1, maxForks: 1, ...settings }),
    me: "Sam",
    prompt: () => fs.promises.readFile(path.join(modDir, "prompts", "multiplayer-watch.md"), "utf8"),
    log: (text) => void logged.push(text),
    now: () => clock.now,
  });
  const check = (more: Partial<Watched> = {}, still = waiting) => watch.check({ session: "claude-code:c", owner: "Adam", view: "the limits", waiting, conversation: idle, ...more }, () => still);
  return { watch, asked, logged, clock, check };
}

test("a check runs only once the owner's turn ended, with something waiting and the colleague's session idle, and once for each such end", async () => {
  const { watch, asked, check } = open({ answer: async () => ({ ok: true, text: '{"tell": null}', usage: USAGE }) });
  expect(await check()).toBeNull();
  watch.turnEnded();
  await check({ waiting: [] });
  await check({ conversation: { ...idle, working: true } });
  expect(asked).toHaveLength(0);
  expect(await check()).toBeNull();
  await check();
  expect(asked).toHaveLength(1);
  watch.turnEnded();
  watch.taken();
  await check();
  expect(asked).toHaveLength(1);
  // The prompt file is filled whole: nobody's name is left as a placeholder.
  expect(asked[0]!.instructions).toMatch(/Sam's view on what is quoted here[^]*\n> the limits\n/);
  expect(asked[0]!.instructions).not.toMatch(/\{\{/);
  expect(asked[0]!.request).toContain("> PRIVATE words");
});

test("after a finding there is no other check until the colleague has said something", async () => {
  const { watch, asked, clock, check } = open();
  watch.turnEnded();
  expect((await check())!.text).toBe("Adam dropped the limit.");
  watch.turnEnded();
  clock.now += 60_000;
  const spoke = (ms: number, from: "owner" | "agent") => ({ conversation: { ...idle, said: [{ id: "x", from, at: new Date(START + ms).toISOString(), text: "hi" }] } });
  await check(spoke(-1, "owner"));
  await check(spoke(5000, "agent"));
  expect(asked).toHaveLength(1);
  await check(spoke(5000, "owner"));
  expect(asked).toHaveLength(2);
});

test("a finding about messages the agent was given meanwhile is dropped", async () => {
  const { watch, check } = open();
  watch.turnEnded();
  expect(await check({}, [])).toBeNull();
});

test("at most the hour's checks, and none when it is turned off", async () => {
  const off = open({ settings: { watchWhileAway: false } });
  off.watch.turnEnded();
  await off.check();
  expect(off.asked).toHaveLength(0);

  const { watch, asked, clock, check } = open({ settings: { watchChecksPerHour: 2 }, answer: async () => ({ ok: true, text: '{"tell":null}', usage: USAGE }) });
  for (let i = 0; i < 4; i++) {
    watch.turnEnded();
    await check();
  }
  expect(asked).toHaveLength(2);
  clock.now += 3_600_000;
  await check();
  expect(asked).toHaveLength(3);
});

test("a check that fails, answers nonsense or throws tells nothing, holds up nothing and puts no words in the log", async () => {
  for (const answer of [async (): Promise<Answered> => ({ ok: false, kind: "timed-out", detail: "PRIVATE detail", usage: null }), async (): Promise<Answered> => ({ ok: true, text: "PRIVATE nonsense", usage: USAGE }), async (): Promise<Answered> => { throw new Error("PRIVATE error"); }]) {
    const { watch, asked, logged, check } = open({ answer });
    watch.turnEnded();
    expect(await check()).toBeNull();
    expect(logged).toHaveLength(1);
    expect(logged[0]).not.toContain("PRIVATE");
    watch.turnEnded();
    await check();
    expect(asked).toHaveLength(2);
  }
});
