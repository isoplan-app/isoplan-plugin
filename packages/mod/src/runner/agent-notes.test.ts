// Each note reaches the agent it is for, once and only once, whichever way it gets there.

import { expect, test } from "vitest";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { by, madeUpRepo, storeIn, type Store } from "../data-layer/agent-events/sessions-fixture.js";
import type { AgentAnswerToGive } from "../pipe/pipe.js";
import { createAgentNotes } from "./agent-notes.js";

const LINE = "Isoplan: check whether your change to cart.ts conflicts with someone else's.";
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim";
const LATE = "Nothing left to check.";
const NOTHING: AgentAnswerToGive = {};

/** The notes of a store's sessions, and how the runner puts an event through them (agent-sessions.ts). */
function notesOn(store: Store, { stored = true } = {}) {
  let now = 0;
  const queued: string[] = [];
  const notes = createAgentNotes({
    sessions: store.sessions,
    config: async () => ({ footerFreshSeconds: 5, lightsOffHours: 12, stalledMinutes: 5, failedCallSeconds: 45 }),
    queue: async (_session, line) => (queued.push(line), stored),
    nothingLeft: async () => LATE,
    now: () => now,
  });
  return {
    notes,
    queued,
    /** Sets the clock to `ms`. */
    at: (ms: number) => void (now = ms),
    /** The session's footer is read, a second later. */
    async shows(ready?: boolean) {
      now += 1000;
      await store.sessions.footer("s1", { name: null, contextWindow: 1, used: true, ...(ready === undefined ? {} : { ready }), at: now });
      await notes.wake("s1");
    },
    /** The event's answer, with whether it was written. */
    async said(event: AgentEvent, written = true) {
      now = event.at;
      const { shown, ...answer } = await notes.answer(event);
      await store.sessions.take(event, { goesOn: answer.hold !== undefined });
      await shown?.(written);
      return answer;
    },
  };
}

const isAtWork = (store: Store) => store.sessions.state("s1")!.agents.s1!.turn.open;

async function editing() {
  const repo = madeUpRepo("/w/app");
  const store = await storeIn(repo);
  const lead = by("s1", "/w/app");
  const sub = by("s1", "/w/app", { thread: "t2" });
  const n = notesOn(store);
  for (const e of [lead.start(), lead.prompt("Fix the cart"), lead.patch("cart.ts")]) await n.said(e);
  return { store, lead, sub, ...n };
}

test("a note goes with the next tool result of the agent that made the change, and with no other's, once", async () => {
  const { notes, said, lead, sub } = await editing();
  await notes.add("s1", "t2", { line: LINE, text: NOTE });
  expect(await said(lead.done())).toEqual(NOTHING);
  expect(await said(lead.stop())).toEqual(NOTHING);
  expect(await said(lead.prompt("And the total"))).toEqual(NOTHING);
  expect(await said(sub.done())).toEqual({ context: NOTE });
  expect(await said(sub.done())).toEqual(NOTHING);
});

test("two tools that end at once don't both carry it, and one whose answer didn't get there leaves it for the next", async () => {
  const { notes, said, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  const [first, second] = [await notes.answer(lead.done()), await notes.answer(lead.done())];
  expect([first.context, second.context]).toEqual([NOTE, undefined]);
  await first.shown?.(false);
  expect(await said(lead.done())).toEqual({ context: NOTE });
  expect(await said(lead.done())).toEqual(NOTHING);
});

test("the office saying the same again while the note waits doesn't tell the agent twice; two notes go together, whole", async () => {
  const { notes, said, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await notes.add("s1", "s1", { line: LINE, text: "Possible conflict: total.ts" });
  expect(await said(lead.done())).toEqual({ context: `${NOTE}\n\nPossible conflict: total.ts` });
});

test("a turn that would end with a note waiting goes on once, with the one plain sentence; the note follows with the next tool result", async () => {
  const { store, notes, said, shows, queued, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  expect(await said(lead.stop())).toEqual({ hold: LINE });
  expect(isAtWork(store)).toBe(true);
  expect(await said(lead.done())).toEqual({ context: NOTE });
  expect(await said(lead.stop("Done.", true))).toEqual(NOTHING);
  expect(isAtWork(store)).toBe(false);
  await shows();
  expect(queued).toEqual([]);
});

test("an agent held once that didn't look isn't held or started again: it has the note with the person's next prompt", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await said(lead.stop());
  expect(await said(lead.stop("Done.", true))).toEqual(NOTHING);
  await shows();
  expect(queued).toEqual([]);
  expect(await said(lead.prompt("And the total"))).toEqual({ context: NOTE });
  expect(await said(lead.stop())).toEqual(NOTHING);
});

test("a hold that didn't get there didn't happen: the note is still to be told", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await said(lead.stop(), false);
  await said(lead.stop("Done.", true));
  await shows();
  expect(queued).toEqual([LINE]);
});

test("an idle session on a screen is started with the sentence alone, once, and has the note as it comes back", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  await said(lead.stop());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await shows();
  await shows();
  expect(queued).toEqual([LINE]);
  expect(await said(lead.prompt(LINE))).toEqual({ context: NOTE });
  expect(await said(lead.done())).toEqual(NOTHING);
});

test("a queued sentence that comes back after the note was given is told that nothing is left", async () => {
  const { notes, said, shows, lead } = await editing();
  await said(lead.stop());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await shows();
  expect(await said(lead.prompt("And the total"))).toEqual({ context: NOTE });
  expect(await said(lead.prompt(LINE))).toEqual({ context: LATE });
  // Typed by the person, it is a prompt like any other.
  expect(await said(lead.prompt(LINE))).toEqual(NOTHING);
});

test("after the person stops a turn, or until the session is seen on a screen again, nothing is started: the note waits for the next prompt", async () => {
  const { notes, said, shows, queued, at, lead } = await editing();
  await said(lead.interrupt());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await shows();
  expect(queued).toEqual([]);
  expect(await said(lead.prompt("Go on"))).toEqual({ context: NOTE });

  await said(lead.stop());
  await shows();
  // Its window may have been closed in the moment since.
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  at(lead.now() + 1500);
  await notes.wake("s1");
  expect(queued).toEqual([]);
  await shows();
  expect(queued).toEqual([LINE]);
});

test("a subagent's note never starts the session or holds its lead, and a subagent isn't held", async () => {
  const { notes, said, shows, queued, lead, sub } = await editing();
  await notes.add("s1", "t2", { line: LINE, text: NOTE });
  expect(await said(sub.event("SubagentStop", { agent_id: "t2", agent_type: "default", agent_transcript_path: null, stop_hook_active: false, last_assistant_message: "Done." }))).toEqual(NOTHING);
  expect(await said(lead.stop())).toEqual(NOTHING);
  await shows();
  expect(queued).toEqual([]);
});

test("one that couldn't be queued isn't tried again and again, and stays for the next turn", async () => {
  const { store, lead } = await editing();
  const { notes, said, shows, queued } = notesOn(store, { stored: false });
  await said(lead.stop());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await shows();
  await shows();
  expect(queued).toEqual([LINE]);
  expect(await said(lead.prompt("And the total"))).toEqual({ context: NOTE });
});

test("the tool the agent asks for its notes with gives them, and nothing does after it", async () => {
  const { notes, said, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await said(lead.stop());
  const taken = notes.take("s1", "s1");
  expect(taken.texts).toEqual([NOTE]);
  await taken.shown(true);
  expect(await said(lead.done())).toEqual(NOTHING);
  expect(notes.take("s1", "s1").texts).toEqual([]);
});

test("a runner that starts again loses no note and gives none twice", async () => {
  const { store, notes, said, lead, sub } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await notes.add("s1", "t2", { line: LINE, text: "For the subagent" });
  await said(lead.done());

  const again = await storeIn(madeUpRepo("/w/app"), { claudeDir: store.claudeDir });
  const after = notesOn(again);
  expect(await after.said(lead.done())).toEqual(NOTHING);
  expect(await after.said(sub.done())).toEqual({ context: "For the subagent" });
  expect(await after.said(sub.done())).toEqual(NOTHING);
});

test("a note from a session closed long ago isn't given once it is opened again", async () => {
  const { notes, said, lead } = await editing();
  await said(lead.interrupt());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  lead.wait(13 * 3600000);
  expect(await said(lead.prompt("Go on"))).toEqual(NOTHING);
  expect(await said(lead.done())).toEqual(NOTHING);
});

test("a turn whose end was never told is over once its lead shows as idle, and a note starts it then", async () => {
  // The Stop was lost, or the model call failed and nothing followed.
  for (const [quietMs, last] of [[6 * 60_000, null], [60_000, "failed"]] as const) {
    const { store, notes, said, at, queued, lead } = await editing();
    if (last) await said(lead.model({ input: 0, output: 0 }, { status: last, token_usage: null }));
    const footer = async (ready?: boolean) => (at(lead.now()), await store.sessions.footer("s1", { name: null, contextWindow: 1, used: true, ...(ready === undefined ? {} : { ready }), at: lead.now() }));
    lead.wait(10_000);
    await footer();
    await notes.add("s1", "s1", { line: LINE, text: NOTE });
    expect(queued).toEqual([]);
    lead.wait(quietMs);
    // One that goes on without a word, a long command say, isn't.
    await footer(false);
    await notes.wake("s1");
    expect(queued).toEqual([]);
    lead.wait(60_000);
    await footer(true);
    await notes.wake("s1");
    expect(queued).toEqual([LINE]);
    expect(await said(lead.prompt(LINE))).toEqual({ context: NOTE });
  }
});
