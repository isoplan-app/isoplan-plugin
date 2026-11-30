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
    expect(lines).toEqual([{ type: "held-ended", text: expect.stringMatching(/^Isoplan: the office refused your question[\s\S]*> Your lead wasn't asked\. The attempt ended\.$/) }]);
    expect(outbox.held()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
