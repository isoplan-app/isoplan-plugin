// agree_on_conflict and conflict_resolved as a Codex session's model calls them while two agents settle a
// file. What becomes of a call is tested in conflicts/agree.test.ts; here, who hears what.

import path from "node:path";
import { expect, test, vi } from "vitest";
import { NOT_CONNECTED } from "../../conflicts/request.js";
import { CONFLICT_ACK } from "../../hooks/conflict-notice.js";
import type { FromApp } from "../runner-link/ask-app.js";
import { agreeOnConflict } from "./agree-on-conflict.js";
import { conflictResolved } from "./conflict-resolved.js";
import { codexSession } from "./session-fixture.js";

vi.setConfig({ testTimeout: 60000 });

const SAID = { outcome: "propose", file: "app.js", title: "Cart total", severity: "medium", summary: "Kept both.", why: "Yours rounds." };
const REPORT = { title: "Cart total", severity: "medium", summary: "Kept both.", with: "Sam", file: "app.js" };

test("what the agent says goes to Isoplan's app as its session's, a subagent's too, and it is told what came of it", async () => {
  const s = await codexSession();
  s.app.text = ({ type }) => (type === "conflict" ? { text: "Proposed to Sam's agent." } : { text: "" });
  expect(await agreeOnConflict(s.parts).run(SAID, s.call())).toEqual({ text: "Proposed to Sam's agent." });
  expect(s.told).toEqual([{ type: "conflict", session: s.thread.id, cwd: s.clone, request: { do: "agree-on-conflict", key: "call-1", said: SAID } }]);
  await agreeOnConflict(s.parts).run(SAID, s.call({ thread: "a-subagents" }));
  expect(s.told.at(-1)).toMatchObject({ session: s.thread.id });
  // Its person reads how it ended once both agree, not what their agent sent.
  expect([s.thread.toSay, s.thread.shown.conflict, s.thread.shown.said]).toEqual([[], null, null]);
  s.app.text = () => ({ text: "Nothing was sent.", failed: true });
  expect(await agreeOnConflict(s.parts).run(SAID, s.call())).toEqual({ text: "Nothing was sent.", failed: true });
});

test("with no app to ask, or no session named, it says that nothing was sent; with one that stopped meanwhile, that it isn't known", async () => {
  const s = await codexSession();
  const without = (answer: FromApp<never>) => agreeOnConflict({ ...s.parts, askApp: async () => answer }).run(SAID, s.call());
  expect(await without("unreachable")).toEqual({ text: NOT_CONNECTED, failed: true });
  expect(await without("refused")).toMatchObject({ failed: true, text: expect.stringContaining("it isn't known whether this was sent") });
  expect(await without("called-off")).toMatchObject({ failed: true, text: expect.stringContaining("it isn't known whether this was sent") });
  expect(await agreeOnConflict(s.parts).run(SAID, s.call({ session: null }))).toMatchObject({ failed: true });
  expect(s.told).toEqual([]);
});

test("conflict_resolved about a file that two agents settle is refused, in a subagent's process too, and any other is reported as before", async () => {
  const s = await codexSession();
  Object.assign(s.app.about!, { conflictFiles: [{ path: path.join(s.clone, "app.js"), with: REPORT.with }] });
  for (const call of [s.call(), s.call({ thread: "a-subagents" })]) expect(await conflictResolved(s.parts).run(REPORT, call)).toMatchObject({ failed: true, text: expect.stringMatching(/^Not reported: .*app\.js.*Call agree_on_conflict/) });
  expect([s.thread.toSay, s.thread.shown.conflict]).toEqual([[], null]);
  expect(await conflictResolved(s.parts).run({ ...REPORT, file: "other.js" }, s.call())).toEqual({ text: CONFLICT_ACK });
  // A third person's change to the same file is another conflict.
  expect(await conflictResolved(s.parts).run({ ...REPORT, with: "Alex" }, s.call())).toEqual({ text: CONFLICT_ACK });
  // With the app away nobody can say; the person hears of it as they always did.
  s.app.about = null;
  expect(await conflictResolved(s.parts).run(REPORT, s.call())).toEqual({ text: CONFLICT_ACK });
  expect(s.thread.toSay).toHaveLength(3);
});
