import { expect, test, vi } from "vitest";
import type { DataLayerLine } from "../lines.js";
import { createOutbox, type Sent } from "./outbox.js";

const offline: Sent = { text: "Isoplan couldn't reach the office (couldn't reach the office server at wss://office).", failed: true, offline: true };

test("outbox: a report the office couldn't take is held and sent again under the same call until it is taken; the agent is told not to send it again (isoplan-app#356)", async () => {
  vi.useFakeTimers();
  try {
    const lines: DataLayerLine[] = [];
    const outbox = createOutbox({ hooked: () => ({ send: (line) => lines.push(line) }), log: () => {}, retryMs: 1000 });
    const answers: Sent[] = [offline, offline, { text: "Reported task t-1: succeeded." }];
    const attempt = vi.fn(async () => answers.shift()!);
    expect((await outbox.send("report", "s1", attempt)).text).toMatch(/holds your report and sends it once it can, as this same call\. Don't send it again\. End your turn now/);
    expect(outbox.held()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(outbox.held()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(outbox.held()).toBe(0);
    expect(lines).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(attempt).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

test("outbox: one the office refuses once it is back reaches the agent's hooks module, as a note, once one is connected; one it answers at once isn't held", async () => {
  vi.useFakeTimers();
  try {
    const lines: DataLayerLine[] = [];
    let connected = false;
    const outbox = createOutbox({ hooked: () => (connected ? { send: (line) => lines.push(line) } : null), log: () => {}, retryMs: 1000 });
    expect(await outbox.send("message", "lead", async () => ({ text: "Session s2 is working on attempt a-1." }))).toEqual({ text: "Session s2 is working on attempt a-1." });
    const answers: Sent[] = [offline, { text: "Your lead wasn't asked. The attempt ended.", failed: true }];
    await outbox.send("question", "s2", async () => answers.shift()!);
    await vi.advanceTimersByTimeAsync(1000);
    expect(lines).toEqual([]);
    expect(outbox.held()).toBe(1);
    connected = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(lines).toEqual([{ type: "held-ended", what: "question", text: expect.stringMatching(/^Isoplan: the office refused your question[\s\S]*> Your lead wasn't asked\. The attempt ended\.$/) }]);
    expect(outbox.held()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("outbox: the line its sender wants told once the office took what was held waits for the hooks module as a refusal does", async () => {
  vi.useFakeTimers();
  try {
    const lines: DataLayerLine[] = [];
    let connected = false;
    const outbox = createOutbox({ hooked: () => (connected ? { send: (line) => lines.push(line) } : null), log: () => {}, retryMs: 1000 });
    const answers: Sent[] = [offline, { text: "Sam is told." }];
    const taken: DataLayerLine = { type: "multiplayer-outcome-taken", point: "mpp-1" };
    await outbox.send("outcome", "s1", async () => answers.shift()!, { taken: () => taken });
    await vi.advanceTimersByTimeAsync(1000);
    expect([lines, outbox.held()]).toEqual([[], 1]);
    connected = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect([lines, outbox.held()]).toEqual([[taken], 0]);
  } finally {
    vi.useRealTimers();
  }
});

test("outbox: while a silent office makes a round last longer than the wait between rounds, no second one starts beside it, so each held goes once and none is lost (isoplan-app#530)", async () => {
  vi.useFakeTimers();
  try {
    const outbox = createOutbox({ hooked: () => null, log: () => {}, retryMs: 1000 });
    let up = false;
    const taken: string[] = [];
    const slowly = (name: string) => () => new Promise<Sent>((resolve) => setTimeout(() => resolve(up ? (taken.push(name), { text: "" }) : offline), 700));
    const hold = async (name: string) => { const sent = outbox.send("report", "s1", slowly(name)); await vi.advanceTimersByTimeAsync(700); await sent; };
    for (const name of ["a", "b", "c", "d"]) await hold(name);
    // In the middle of a round, one more; then, once a second round would have begun, the last.
    await vi.advanceTimersByTimeAsync(300);
    await hold("e");
    await vi.advanceTimersByTimeAsync(1000);
    await hold("the end");
    up = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(taken.sort()).toEqual(["a", "b", "c", "d", "e", "the end"]);
    expect(outbox.held()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test("outbox: an outcome or an invitation that is held says so apart from its words, since its owner is told of it as done; nothing else held does, nor an outcome the office took (isoplan-app#530)", async () => {
  const outbox = createOutbox({ hooked: () => null, log: () => {}, retryMs: 60_000 });
  for (const what of ["outcome", "invitation"] as const) expect(await outbox.send(what, "s1", async () => offline)).toEqual({ text: expect.stringMatching(/sends it once it can/), held: true });
  expect(await outbox.send("message", "s1", async () => offline)).not.toHaveProperty("held");
  expect(await outbox.send("outcome", "s1", async () => ({ text: "Sam is told." }))).toEqual({ text: "Sam is told." });
  outbox.stop();
});

test("outbox: a refusal says what was held and what it was about, apart from its words; one taken up from an earlier run too (isoplan-app#530)", async () => {
  vi.useFakeTimers();
  try {
    const lines: DataLayerLine[] = [];
    const outbox = createOutbox({ hooked: () => ({ send: (line) => lines.push(line) }), log: () => {}, retryMs: 1000 });
    const answers: Sent[] = [offline, { text: "It has an outcome already.", failed: true, settled: true }];
    await outbox.send("outcome", "s1", async () => answers.shift()!, { about: { point: "mpp-1" } });
    outbox.resume("end of the multiplayer session", "s1", async () => ({ text: "It goes on.", failed: true, forPerson: true }), { multiplayer: "mp-1" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(lines).toEqual([
      { type: "held-ended", what: "outcome", point: "mpp-1", settled: true, text: expect.stringContaining("> It has an outcome already.") },
      { type: "held-ended", what: "end of the multiplayer session", multiplayer: "mp-1", forPerson: true, text: "It goes on." },
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test("outbox: of two outcomes of one message taken in the same round, only what the last left to do is told: the first is out of date by then (isoplan-app#530)", async () => {
  vi.useFakeTimers();
  try {
    const lines: DataLayerLine[] = [];
    const outbox = createOutbox({ hooked: () => ({ send: (line) => lines.push(line) }), log: () => {}, retryMs: 1000 });
    let up = false;
    const goes = (point: string, text?: string) => outbox.send("outcome", "s1", async () => (up ? { text: "" } : offline), { about: { point }, taken: () => ({ type: "multiplayer-outcome-taken", point, ...(text !== undefined && { text }) }) });
    await goes("mpp-1", "It waits for your person.");
    await goes("mpp-2", "This one waits for your person.");
    await goes("mpp-1");
    up = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(lines).toEqual([{ type: "multiplayer-outcome-taken", point: "mpp-2", text: "This one waits for your person." }, { type: "multiplayer-outcome-taken", point: "mpp-1" }]);
  } finally {
    vi.useRealTimers();
  }
});
