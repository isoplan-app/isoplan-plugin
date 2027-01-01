// ask_earlier_session: when the question is asked, and what the model is told. An answer that comes after it
// stopped waiting is Isoplan's app's to tell (runner/agent-sessions.ts).

import { expect, test, vi } from "vitest";
import { colleagueSessionsPath, createColleagueSessions } from "../../multiplayer/colleague-sessions.js";
import { recordTakenOffice } from "../../handoff/taken-office.js";
import { askEarlierSession } from "./ask-earlier-session.js";
import { codexSession } from "./session-fixture.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const QUESTION = { question: "Why the voucher table?" };

test("the question goes to the offices that let the session ask, under the call's own id, and is answered as the office answers", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Answer from the earlier session" });
  s.thread.mayAsk = new Map([[s.office.server, true], ["ws://other/data-layer", false]]);
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "Answer from the earlier session" });
  expect(s.told.at(-1)).toEqual({ type: "ask", session: s.thread.id, cwd: s.clone, servers: [s.office.server], key: "call-1", ...QUESTION });
  s.app.text = () => ({ text: "It was dropped.", failed: true });
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "It was dropped.", failed: true });
  expect(await askEarlierSession(s.parts).run({ question: " " }, s.call())).toMatchObject({ failed: true });
});

test("a session that took no handover is told that asking is off, at once; one that has just taken one waits for the office's word", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Answer" });
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toMatchObject({ text: expect.stringContaining("off now"), failed: true });
  expect(s.told).toEqual([]);
  await recordTakenOffice(s.parts.claudeDir, s.thread.id, s.office.server);
  setTimeout(() => s.thread.mayAsk.set(s.office.server, true), 300);
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "Answer" });
  // A subagent's process hears none of it: the office says whether it may.
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call({ thread: "a-subagent" }))).toEqual({ text: "Answer" });
  expect(s.told.at(-1)).toMatchObject({ session: s.thread.id, servers: [s.office.server] });
});

test("a colleague's session in a multiplayer session asks the owner's in the office it joined in, its subagents too", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Answer" });
  await createColleagueSessions({ file: colleagueSessionsPath(s.parts.claudeDir), log: () => {} }).add({ session: s.thread.id, server: s.office.server, owner: "Adam", at: "2026-12-29T10:00:00.000Z" });
  setTimeout(() => s.thread.mayAsk.set(s.office.server, true), 300);
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call())).toEqual({ text: "Answer" });
  expect(await askEarlierSession(s.parts).run(QUESTION, s.call({ thread: "a-subagent" }))).toEqual({ text: "Answer" });
  expect(s.told.at(-1)).toMatchObject({ session: s.thread.id, servers: [s.office.server] });
});
