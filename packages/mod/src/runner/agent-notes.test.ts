// Each note reaches the agent it is for, once and only once, whichever way it gets there.

import { expect, test } from "vitest";
import type { AgentEvent } from "../data-layer/agent-events/event.js";
import { by, madeUpRepo, storeIn, type Store } from "../data-layer/agent-events/sessions-fixture.js";
import type { AgentAnswerToGive } from "../pipe/pipe.js";
import { createAgentNotes } from "./agent-notes.js";

const LINE = "Isoplan: check whether your change to cart.ts conflicts with someone else's.";
const NOTE = "Possible conflict: cart.ts was also edited 1m ago by Kim";
const LATE = "Nothing left to check.";
const REJECTION = { line: 'Isoplan: Kim rejected your handover in app: "I am away"', text: 'Isoplan: Kim rejected your handover in app: "I am away"', key: "rejection:h1", starts: false as const };
const REPLY = { line: "Isoplan: a reply has come.", text: "Isoplan: a late reply to your question q1: > For the audit.", key: "reply:q1", reply: { question: "q1", server: "ws://acme" } };
const NOTHING: AgentAnswerToGive = {};

/** The notes of a store's sessions, and how the runner puts an event through them (agent-sessions.ts). */
function notesOn(store: Store, { stored = true } = {}) {
  let now = 0;
  const queued: string[] = [];
  const read: string[] = [];
  const notes = createAgentNotes({
    sessions: store.sessions,
    config: async () => ({ footerFreshSeconds: 5, lightsOffHours: 12, stalledMinutes: 5, failedCallSeconds: 45 }),
    queue: async (_session, line) => (queued.push(line), stored),
    nothingLeft: async () => LATE,
    replyRead: (session, { question, server }) => void read.push(`${session} ${question} ${server}`),
    now: () => now,
  });
  return {
    notes,
    queued,
    read,
    /** Sets the clock to `ms`. */
    at: (ms: number) => void (now = ms),
    /** The session's footer is read, a second later. */
    async shows(ready?: boolean) {
      now += 1000;
      await store.sessions.footer("s1", { name: null, contextWindow: 1, used: true, ...(ready === undefined ? {} : { ready }), at: now });
      await notes.wake("s1", store.sessions.footerAt("s1")!);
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

test("an agent held that ends without looking hasn't had the note: it is started for it, once, and has it whole then", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  expect(await said(lead.stop())).toEqual({ hold: LINE });
  // It works on, so it may look yet.
  await shows();
  expect(queued).toEqual([]);
  expect(await said(lead.stop("Done.", true))).toEqual(NOTHING);
  await shows();
  await shows();
  expect(queued).toEqual([LINE]);
  expect(await said(lead.prompt(LINE))).toEqual({ context: NOTE });
  expect(await said(lead.stop())).toEqual(NOTHING);
  await shows();
  expect(queued).toEqual([LINE]);
});

test("one held whose window closes, or whose person stops it, before it looks has the note with the next prompt", async () => {
  for (const isStopped of [false, true]) {
    const { store, notes, said, queued, shows, lead } = await editing();
    await notes.add("s1", "s1", { line: LINE, text: NOTE });
    await said(lead.stop());
    if (isStopped) {
      await said(lead.interrupt());
      await shows();
    }
    // A runner that starts again meanwhile keeps it too.
    const after = notesOn(await storeIn(madeUpRepo("/w/app"), { claudeDir: store.claudeDir }));
    expect(await after.said(lead.prompt("And the total"))).toEqual({ context: NOTE });
    expect([...queued, ...after.queued]).toEqual([]);
  }
});

test("a rejected handover is told once: with the next tool result, or whole at the end of the turn", async () => {
  const { notes, said, lead } = await editing();
  await notes.add("s1", "s1", REJECTION);
  expect(await said(lead.done())).toEqual({ context: REJECTION.text });
  // The office lists it until it hears that it was seen.
  await notes.add("s1", "s1", REJECTION);
  expect(await said(lead.done())).toEqual(NOTHING);

  await notes.add("s1", "s1", { ...REJECTION, key: "rejection:h2" });
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  expect(await said(lead.stop())).toEqual({ hold: `${REJECTION.line}\n${LINE}` });
  // Told by that, unlike the note, which only its sentence was said of.
  expect(await said(lead.done())).toEqual({ context: NOTE });
  expect(await said(lead.stop("Done.", true))).toEqual(NOTHING);
});

test("an agent with nothing to do isn't started for a rejected handover: it goes with the person's next prompt, also long after", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  await said(lead.stop());
  await notes.add("s1", "s1", REJECTION);
  await shows();
  expect(queued).toEqual([]);
  lead.wait(13 * 3600000);
  expect(await said(lead.prompt("And the total"))).toEqual({ context: REJECTION.text });
  expect(await said(lead.stop())).toEqual(NOTHING);
});

test("a late reply starts an agent with nothing to do, and its office hears that it was read once the agent has it", async () => {
  const { notes, said, shows, queued, read, lead } = await editing();
  await notes.add("s1", "s1", REPLY);
  // The agent has no tool to ask for it with, so its turn isn't held for it.
  expect(await said(lead.stop())).toEqual(NOTHING);
  await shows();
  // Said again to the session's new link before it was read.
  await notes.add("s1", "s1", REPLY);
  await shows();
  expect([queued, read]).toEqual([[REPLY.line], []]);
  expect(await said(lead.prompt(REPLY.line))).toEqual({ context: REPLY.text });
  expect(read).toEqual(["s1 q1 ws://acme"]);
  // Said once more, since the office couldn't be told: only that is done again.
  await notes.add("s1", "s1", REPLY);
  expect(await said(lead.done())).toEqual(NOTHING);
  expect(read).toEqual(["s1 q1 ws://acme", "s1 q1 ws://acme"]);
});

test("a late reply waits for the person's next prompt after they stopped the turn, and goes with a tool result while the agent works", async () => {
  const { notes, said, shows, queued, read, lead } = await editing();
  await said(lead.interrupt());
  await notes.add("s1", "s1", REPLY);
  await shows();
  expect([queued, read]).toEqual([[], []]);
  expect(await said(lead.prompt("Go on"))).toEqual({ context: REPLY.text });
  await notes.add("s1", "s1", { ...REPLY, key: "reply:q2", text: "Another", reply: { question: "q2", server: "ws://acme" } });
  expect(await said(lead.done(), false)).toEqual({ context: "Another" });
  expect(read).toEqual(["s1 q1 ws://acme"]);
  expect(await said(lead.done())).toEqual({ context: "Another" });
  expect(read).toEqual(["s1 q1 ws://acme", "s1 q2 ws://acme"]);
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
  const { store, notes, said, shows, queued, at, lead } = await editing();
  await said(lead.interrupt());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  await shows();
  expect(queued).toEqual([]);
  expect(await said(lead.prompt("Go on"))).toEqual({ context: NOTE });

  await said(lead.stop());
  await shows();
  // Its window may have been closed in the moment since.
  at(lead.now() + 1200);
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  at(lead.now() + 1500);
  await notes.wake("s1", store.sessions.footerAt("s1")!);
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
    await notes.wake("s1", store.sessions.footerAt("s1")!);
    expect(queued).toEqual([]);
    lead.wait(60_000);
    await footer(true);
    await notes.wake("s1", store.sessions.footerAt("s1")!);
    expect(queued).toEqual([LINE]);
    expect(await said(lead.prompt(LINE))).toEqual({ context: NOTE });
  }
});

test("a turn that ended as Isoplan used a prompt typed in it is over like any other: a note starts the agent, unless the person stops it themselves", async () => {
  const { notes, said, shows, queued, lead } = await editing();
  // They opened a menu while the agent worked, and closed it.
  await said(lead.usedUp());
  await notes.add("s1", "s1", { line: LINE, text: NOTE });
  // What a tool that still ran says of that turn doesn't open it again.
  expect(await said(lead.model({ input: 1, output: 1 }))).toEqual(NOTHING);
  await shows();
  expect(queued).toEqual([LINE]);
  expect(await said(lead.prompt(LINE))).toEqual({ context: NOTE });

  const esc = await editing();
  await esc.said(esc.lead.usedUp());
  await esc.said(esc.lead.interrupt());
  await esc.notes.add("s1", "s1", { line: LINE, text: NOTE });
  await esc.shows();
  expect(esc.queued).toEqual([]);
});
