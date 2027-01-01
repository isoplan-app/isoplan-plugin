// check_conflict and conflict_resolved as a Codex session's model calls them, with real git. Which changes
// conflict is tested in handoff/check-conflict.test.ts; here, what the agent and its person are told.

import fs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { git } from "../../handoff/fixture.js";
import { CONFLICT_ACK } from "../../hooks/conflict-notice.js";
import { checkConflict, whereChanged } from "./check-conflict.js";
import { conflictResolved } from "./conflict-resolved.js";
import { heardForTools } from "./heard.js";
import { codexSession } from "./session-fixture.js";
import { resolvedLine } from "./settled-conflict.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const NOTE = "Possible conflict: app.js was also edited 1m ago by Sam";
const REPORT = { title: "Cart rounding", severity: "medium", summary: "Kept both.", with: "Sam", file: "app.js" };

test("a conflict is answered with its blocks and what to do, a clean merge and one that can't be told with nothing to report", async () => {
  const s = await codexSession();
  const check = async (branch: string) => (await checkConflict(s.parts).run({ file: "app.js", branch }, s.call())).text;
  fs.writeFileSync(path.join(s.clone, "app.js"), "console.log(2);\n");
  const conflict = await check("isoplan/handoff/h9");
  expect(conflict).toMatch(/conflict in git[^]*call the Isoplan conflict_resolved tool once[^]*<<<<<<< yours\nconsole\.log\(2\);[^]*=======\nconsole\.log\(9\);\n>>>>>>> isoplan\/handoff\/h9/);
  expect(git(s.clone, "status", "--porcelain")).toBe("M app.js");

  expect(await check("no-such-branch")).toMatch(/couldn't check[^]*don't report anything/);
  fs.writeFileSync(path.join(s.clone, "app.js"), "console.log(9);\n");
  expect(await check("isoplan/handoff/h9")).toMatch(/don't conflict in git\. Carry on, and don't report anything\./);
}, 60000);

test("an agent told only the file is given the note that waits for it, and one it has had already names the branch", async () => {
  const s = await codexSession();
  s.app.notes = NOTE;
  expect(await checkConflict(s.parts).run({ file: "app.js" }, s.call())).toEqual({ text: NOTE });
  // A note that is given counts as told, so it is never left out.
  expect(await checkConflict(s.parts).run({}, s.call())).toMatchObject({ text: expect.stringContaining(NOTE), failed: true });
  expect((await checkConflict(s.parts).run({ file: "app.js", branch: "no-such-branch" }, s.call())).text).toMatch(new RegExp(`^${NOTE}[^]*couldn't check`));
  s.app.notes = null;
  expect(await checkConflict(s.parts).run({ file: "app.js" }, s.call())).toEqual({ text: expect.stringContaining("call this again with it as `branch`") });
}, 60000);

test("the file is checked where the agent changed it, which may be a checkout beside the session's folder", () => {
  const edited = ["/work/beside/src/Cart.ts", "/work/app/src/cart.ts"];
  expect(whereChanged("src/cart.ts", edited)).toBe(edited[0]);
  expect(whereChanged("art.ts", edited)).toBe("art.ts");
  const full = path.resolve("/work/app/src/cart.ts");
  expect(whereChanged(full, edited)).toBe(full);
});

test("a settled conflict is one line for the person and the footer's notice; one that isn't a report is neither", async () => {
  const s = await codexSession();
  expect(await conflictResolved(s.parts).run({ ...REPORT, severity: "huge" }, s.call())).toMatchObject({ failed: true });
  expect([s.thread.toSay, s.thread.shown.conflict]).toEqual([[], null]);
  expect(await conflictResolved(s.parts).run(REPORT, s.call())).toEqual({ text: CONFLICT_ACK });
  expect(s.thread.toSay).toEqual(["Conflict resolved with Sam's agent · Cart rounding · medium"]);
  expect(s.thread.shown.conflict).toEqual(REPORT);
});

test("one a subagent settled in its own process is told to the session's person as the lead's own is", async () => {
  const s = await codexSession();
  heardForTools(s.thread, { type: "conflict-settled", report: { ...REPORT, severity: "low" } });
  expect(s.thread.toSay).toEqual(["Conflict resolved with Sam's agent · Cart rounding · low"]);
  expect(s.thread.shown.conflict).toMatchObject({ title: "Cart rounding" });
});

test("a conflict its people still have to agree on isn't said to be resolved, but what it is and whom to talk to", () => {
  const line = (who: string) => resolvedLine({ with: who, title: "Rounding up or down", severity: "high", summary: "Kept rounding up.\nKim rounds down." });
  const kims = "Conflict with Kim · Rounding up or down · high severity: talk to Kim about it. Kept rounding up. Kim rounds down.";
  for (const who of ["Kim", "Kim's agent", "Kim’s session"]) expect(line(who)).toBe(kims);
  expect(line('your session "Voucher codes"')).toBe('Conflict with your session "Voucher codes" · Rounding up or down · high severity: decide which of the two stays. Kept rounding up. Kim rounds down.');
});

test("the line names a session of the person's own as one, and stays one line", () => {
  const line = (who: string, title = "Cart") => resolvedLine({ with: who, title, severity: "low", summary: "Kept both." });
  expect(line('your session "Voucher codes"')).toBe('Conflict resolved with your session "Voucher codes" · Cart · low');
  expect(line("Sam's agent")).toBe("Conflict resolved with Sam's agent · Cart · low");
  expect(line("Sam\n\u001b[31m", "Cart\nrounding")).toBe("Conflict resolved with Sam [31m's agent · Cart rounding · low");
});
