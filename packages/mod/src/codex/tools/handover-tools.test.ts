// The model's handover tools in a Codex session, against a stand-in office and real git: from Codex's call
// to its answer. What the commands themselves do and say is tested in handoff/handover-tools.test.ts.

import fs from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { git } from "../../handoff/fixture.js";
import { prepareFolder } from "../../handoff/prepare-folder.js";
import { handOver } from "./hand-over.js";
import { prepareHandover } from "./prepare-handover.js";
import { codexSession } from "./session-fixture.js";
import { takeHandover } from "./take-handover.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const WRITTEN = { title: "Refund button", summary: "Finish the refund button.", brief: "Goal: the refund button." };

test("the model prepares and hands over the session's changes, from the folder the app has for it", async () => {
  const s = await codexSession();
  fs.writeFileSync(path.join(s.clone, "app.js"), "console.log(2);\n");
  // A subagent's own process knows neither.
  const call = s.call({ thread: "019b4f3a-0000-7d40-9a5e-3f2b1c0d9e8f" });
  const prepared = await prepareHandover(s.parts).run({ to: "Sam" }, call);
  const id = /^Handoff id: (\S+)$/m.exec(prepared.text)![1]!;
  onTestFinished(() => fs.rmSync(prepareFolder(id), { recursive: true, force: true }));
  const told = await handOver(s.parts).run({ id, to: "Sam", ...WRITTEN, push_anyway: null }, call);
  expect(told.failed).toBeUndefined();
  expect(told.text).toContain("$isoplan:take WXYZ-2345");
  expect(git(s.remote, "show", `isoplan/handoff/${id}:app.js`)).toBe("console.log(2);");
}, 60000);

test("a hand-over the person stops with Esc never goes out: the office isn't told, whatever git was doing", async () => {
  const stop = new AbortController();
  // Stopped as the office says that it may go, so just before the push.
  const s = await codexSession({ on: { "hand-over-check": () => stop.abort() } });
  fs.writeFileSync(path.join(s.clone, "app.js"), "console.log(2);\n");
  expect(await handOver(s.parts).run({ id: "h1", to: "Sam", ...WRITTEN }, s.call({ signal: stop.signal }))).toMatchObject({ failed: true });
  expect(s.heard()).not.toContain("hand-over");
  expect(git(s.remote, "branch", "--list", "isoplan/handoff/h1")).toBe("");
}, 60000);

test("a fork that may be of a colleague's session, as the app knows it, isn't handed over", async () => {
  const s = await codexSession();
  fs.writeFileSync(path.join(s.clone, "app.js"), "console.log(2);\n");
  s.app.about = { ...s.app.about!, mayBeACopy: true };
  expect(await handOver(s.parts).run({ id: "h1", to: "Sam", ...WRITTEN }, s.call())).toMatchObject({ failed: true, text: expect.stringContaining("copy of another one") });
  expect(s.heard()).toEqual([]);
}, 60000);

test("the model takes a handover with its code; a take stopped after the office gave it reaches the agent with its next hook", async () => {
  const s = await codexSession();
  const told = await takeHandover(s.parts).run({ code: "ABCD-EFGH" }, s.call());
  expect(told).toEqual({ text: expect.stringContaining("Goal: the refund button.") });
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.thread.owed).toEqual([]);

  const stop = new AbortController();
  const late = await codexSession({ on: { taken: () => stop.abort() } });
  await takeHandover(late.parts).run({ code: "ABCD-EFGH" }, late.call({ signal: stop.signal }));
  expect(late.thread.owed).toEqual([expect.stringMatching(/pressed Esc[^]*Goal: the refund button\./)]);
}, 60000);

test("without an office, or a session Codex names, a tool says what is missing and does nothing", async () => {
  const s = await codexSession();
  expect(await prepareHandover(s.parts).run({ to: "Sam" }, s.call({ session: null }))).toMatchObject({ failed: true });
  fs.writeFileSync(path.join(s.parts.claudeDir, "isoplan", "config.json"), "{}");
  expect(await prepareHandover(s.parts).run({ to: "Sam" }, s.call())).toMatchObject({ text: expect.stringContaining("press Connect Codex"), failed: true });
  expect(s.told).toEqual([]);
});
