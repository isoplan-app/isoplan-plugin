// A person's take inside their prompt's hook, against a stand-in office and real git: by its number, by
// the command, and given up on.

import { expect, test } from "vitest";
import { HAD_TURNS } from "../../runner/take-in-session.js";
import { codexSession } from "../tools/session-fixture.js";
import { takeAsked, takeCommand } from "./take-command.js";
import { waitingHandoverStep } from "./waiting-handover.js";

test("1 takes the first handover that waits in this repo: a line for the person, the brief for the agent, the branch checked out", async () => {
  const s = await codexSession();
  const step = waitingHandoverStep(s.parts);
  s.thread.shown.waiting!.get(s.office.server)!.unshift({ ...s.handover, id: "h8", code: "JKLM-2345", here: false });
  const taking = step(s.prompt("1"));
  // Meanwhile the footer says so, and another number takes nothing.
  await expect.poll(() => s.thread.shown.doing).toBe("Taking Sam's handover…");
  expect(await step(s.prompt("1"))).toBeNull();
  expect(await taking).toEqual({ to: "model", say: "Took over Sam's handover · Refund button", context: expect.stringContaining("The brief:\n\nGoal: the refund button.") });
  expect(s.thread.shown.doing).toBeNull();
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.heard()).toEqual(["hello", "take", "taken"]);
}, 60000);

test("a number is the model's in a session that was asked something, in another repo, and when it isn't 1", async () => {
  const s = await codexSession();
  const step = waitingHandoverStep(s.parts);
  expect(await step(s.prompt("2"))).toBeNull();
  expect(await step(s.prompt("1 more thing"))).toBeNull();
  s.thread.shown.waiting = new Map([[s.office.server, [{ ...s.handover, here: false }]]]);
  expect(await step(s.prompt("1"))).toBeNull();
  s.thread.shown.waiting = new Map([[s.office.server, [s.handover]]]);
  s.thread.isPrompted = true;
  expect(await step(s.prompt("1"))).toBeNull();
  expect(s.heard()).toEqual([]);
}, 60000);

test("1 that a program sent takes nothing and is the model's; one of which Codex doesn't say who sent it is the person's; two at once take it once", async () => {
  const s = await codexSession();
  const step = waitingHandoverStep(s.parts);
  expect(await step({ ...s.prompt("1"), typedBy: async () => "program" })).toBeNull();
  expect([s.thread.shown.doing, s.heard()]).toEqual([null, []]);
  const both = await Promise.all([step({ ...s.prompt("1"), typedBy: async () => "unknown" }), step(s.prompt("1"))]);
  expect(both).toEqual([expect.objectContaining({ to: "model" }), null]);
  expect(s.heard()).toEqual(["hello", "take", "taken"]);
}, 60000);

test("a session the app knows to have had a turn takes none by its number, though this process saw no prompt; the command takes it there", async () => {
  const s = await codexSession();
  s.app.about!.hasTurns = true;
  expect(await waitingHandoverStep(s.parts)(s.prompt("1"))).toEqual({ to: "person", say: HAD_TURNS });
  expect(s.heard()).toEqual([]);
  expect(await takeCommand(s.parts)(s.prompt("$isoplan:take abcdefgh"), "abcdefgh")).toMatchObject({ to: "model", say: "Took over Sam's handover · Refund button" });
}, 60000);

test("a session just opened takes it though nobody here has read the office's list of repos for an hour", async () => {
  const s = await codexSession({ old: true });
  expect(await waitingHandoverStep(s.parts)(s.prompt("1"))).toMatchObject({ to: "model" });
  expect(s.office.asked.map(({ at }) => at)).toEqual(["/repos", "/handoff-room"]);
}, 60000);

test("the command with no code, or something else than one, says what to type, and asks nobody", async () => {
  const s = await codexSession();
  const take = takeCommand(s.parts);
  for (const args of ["", "Sam", "ABCD-EFGH please", "ABCD-EFGH; rm"]) expect(await take(s.prompt(""), args), args).toMatchObject({ to: "person", say: expect.stringContaining("$isoplan:take ABCD-EFGH") });
  expect([s.told, s.office.asked]).toEqual([[], []]);
  expect(takeAsked("ABCD-EFGH")).toEqual({ code: "ABCD-EFGH", office: null });
  for (const args of ['ABCD-EFGH --office "The Shop"', "ABCD-EFGH --office The Shop", 'ABCD-EFGH --office="The Shop"']) expect(takeAsked(args), args).toEqual({ code: "ABCD-EFGH", office: "The Shop" });
}, 60000);

test("while the app can't be reached nothing is taken, and the person is told so in words that name none of Isoplan's parts", async () => {
  const s = await codexSession();
  s.app.about = null;
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  const used = await waitingHandoverStep(s.parts)(s.prompt("1", stop.signal));
  expect(used).toMatchObject({ to: "person", say: expect.stringContaining("Isoplan isn't answering on this computer") });
  expect(JSON.stringify(used)).not.toMatch(/runner|pipe/);
  expect(s.heard()).toEqual([]);
}, 60000);

test("a take stopped with Esc once the office had given it: the brief goes with the next message, and nothing more is offered here", async () => {
  const stop = new AbortController();
  // The office hears "taken" once the branch is checked out.
  const s = await codexSession({ on: { taken: () => stop.abort() } });
  expect(await waitingHandoverStep(s.parts)(s.prompt("1", stop.signal))).toMatchObject({ to: "person" });
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.thread.shown.said).toBe("Took over Sam's handover · Refund button");
  expect(s.thread.owed).toEqual([expect.stringMatching(/^Isoplan: your person pressed Esc[^]*Goal: the refund button\./)]);
  expect(await waitingHandoverStep(s.parts)(s.prompt("1"))).toBeNull();
}, 60000);
