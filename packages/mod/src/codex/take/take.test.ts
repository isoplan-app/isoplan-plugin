// A person's take inside their prompt's hook, against a stand-in office and real git: by its number, by
// the command, and given up on; and the two other things the footer offers beside it.

import { expect, test } from "vitest";
import { HAD_TURNS } from "../../runner/take-in-session.js";
import { codexSession } from "../tools/session-fixture.js";
import { offeredHandover } from "./offered.js";
import { takeAsked, takeCommand } from "./take-command.js";
import { waitingHandoverStep } from "./waiting-handover.js";

test("1 takes the handover the footer offers: a line for the person, the brief for the agent, the branch checked out", async () => {
  const s = await codexSession();
  const step = waitingHandoverStep(s.parts);
  expect(offeredHandover(s.thread)).toMatchObject({ handover: { id: "h9" }, of: 1, choices: [{ number: 1, label: "Take it" }, { number: 2, label: "Remind me later" }, { number: 3, label: "Reject" }] });
  const taking = step(s.prompt("1"));
  // Meanwhile the footer says so, and offers nothing.
  expect(s.thread.shown.doing).toBe("Taking Sam's handover…");
  expect(offeredHandover(s.thread)).toBeNull();
  expect(await taking).toEqual({ to: "model", say: "Took over Sam's handover · Refund button", context: expect.stringContaining("The brief:\n\nGoal: the refund button.") });
  expect(s.thread.shown.doing).toBeNull();
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.heard()).toEqual(["hello", "take", "taken"]);
}, 60000);

test("a number is the model's in a session that was asked something, in another repo, and where it offers nothing", async () => {
  const s = await codexSession();
  const step = waitingHandoverStep(s.parts);
  expect(await step(s.prompt("4"))).toBeNull();
  expect(await step(s.prompt("1 more thing"))).toBeNull();
  s.thread.shown.waiting = new Map([[s.office.server, [{ ...s.handover, here: false }]]]);
  expect(await step(s.prompt("1"))).toBeNull();
  s.thread.shown.waiting = new Map([[s.office.server, [{ ...s.handover, rejectable: undefined }]]]);
  expect(await step(s.prompt("3"))).toBeNull();
  s.thread.isPrompted = true;
  expect(await step(s.prompt("1"))).toBeNull();
  expect(s.heard()).toEqual([]);
});

test("a session the app knows to have had a turn takes none by its number, though this process saw no prompt; the command takes it there", async () => {
  const s = await codexSession();
  s.app.about!.hasTurns = true;
  expect(await waitingHandoverStep(s.parts)(s.prompt("1"))).toEqual({ to: "person", say: HAD_TURNS });
  expect(s.heard()).toEqual([]);
  expect(await takeCommand(s.parts)(s.prompt("$isoplan:take abcdefgh"), "abcdefgh")).toMatchObject({ to: "model", say: "Took over Sam's handover · Refund button" });
}, 60000);

test("the command with no code, or something else than one, says what to type, and asks nobody", async () => {
  const s = await codexSession();
  const take = takeCommand(s.parts);
  for (const args of ["", "Sam", "ABCD-EFGH please", "ABCD-EFGH; rm"]) expect(await take(s.prompt(""), args), args).toMatchObject({ to: "person", say: expect.stringContaining("$isoplan:take ABCD-EFGH") });
  expect([s.told, s.office.asked]).toEqual([[], []]);
  expect(takeAsked("ABCD-EFGH")).toEqual({ code: "ABCD-EFGH", office: null });
  for (const args of ['ABCD-EFGH --office "The Shop"', "ABCD-EFGH --office The Shop", 'ABCD-EFGH --office="The Shop"']) expect(takeAsked(args), args).toEqual({ code: "ABCD-EFGH", office: "The Shop" });
});

test("while the app can't be reached nothing is taken, and the person is told so in words that name none of Isoplan's parts", async () => {
  const s = await codexSession();
  s.app.about = null;
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 100);
  const used = await waitingHandoverStep(s.parts)(s.prompt("1", { signal: stop.signal }));
  expect(used).toMatchObject({ to: "person", say: expect.stringContaining("Isoplan isn't answering on this computer") });
  expect(JSON.stringify(used)).not.toMatch(/runner|pipe/);
  expect(s.heard()).toEqual([]);
});

test("a take stopped with Esc once the office had given it: the brief goes with the next message, and nothing more is offered here", async () => {
  const stop = new AbortController();
  // The office hears "taken" once the branch is checked out.
  const s = await codexSession({ on: { taken: () => stop.abort() } });
  expect(await waitingHandoverStep(s.parts)(s.prompt("1", { signal: stop.signal }))).toMatchObject({ to: "person" });
  expect(s.branch()).toBe("isoplan/handoff/h9");
  expect(s.thread.shown.said).toBe("Took over Sam's handover · Refund button");
  expect(s.thread.owed).toEqual([expect.stringMatching(/^Isoplan: your person pressed Esc[^]*Goal: the refund button\./)]);
  s.thread.shown.waiting!.get(s.office.server)!.push({ ...s.handover, id: "h10", code: "JKLM-2345" });
  expect(offeredHandover(s.thread)).toBeNull();
}, 60000);

test("2 asks when to remind of it: from the menu where Codex shows one, else by the number typed next", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Isoplan will remind you at 15:00." });
  const step = waitingHandoverStep(s.parts);
  expect(await step(s.prompt("2", { at: { did: "picked", value: "later-0" } }))).toEqual({ to: "person", say: "Isoplan will remind you at 15:00." });
  expect(s.asked).toEqual([{ message: 'Remind me about "Refund button" in:', asks: { title: "Choose", choices: [{ value: "later-0", label: "1 hour" }, { value: "back", label: "Back" }] } }]);
  const [first] = s.told;
  expect(first).toMatchObject({ type: "remind-later", ids: ["h9"] });
  expect(Math.abs((first!.until as number) - Date.now() - 3_600_000)).toBeLessThan(10_000);

  expect(await step(s.prompt("2"))).toMatchObject({ say: expect.stringMatching(/Remind me about "Refund button" in: +1\. 1 hour +2\. Back/) });
  expect(s.thread.shown.list?.screen.items).toHaveLength(2);
  // Its numbers are the question's until it is answered, or something else is typed.
  expect(await step(s.prompt("7"))).toMatchObject({ say: expect.stringContaining("1. 1 hour") });
  expect(await step(s.prompt("1"))).toEqual({ to: "person", say: "Isoplan will remind you at 15:00." });
  expect(s.thread.shown.list).toBeNull();
  expect(s.told).toHaveLength(2);
  await step(s.prompt("2"));
  expect(await step(s.prompt("Fix the login"))).toBeNull();
  expect(s.thread.shown.list).toBeNull();
});

test("3 rejects it only once that is confirmed, and closing the menu leaves it waiting", async () => {
  const s = await codexSession();
  s.app.text = () => ({ text: "Rejecting the handover." });
  const step = waitingHandoverStep(s.parts);
  for (const at of [{ did: "closed" }, { did: "picked", value: "keep" }] as const) expect(await step(s.prompt("3", { at }))).toEqual({ to: "person", say: "The handover still waits for you." });
  expect(s.told).toEqual([]);
  expect(await step(s.prompt("3", { at: { did: "picked", value: "confirm-reject" } }))).toEqual({ to: "person", say: "Rejecting the handover." });
  expect(s.told).toMatchObject([{ type: "reject", id: "h9" }]);
  // Another menu opened since has the footer, and its numbers.
  await step(s.prompt("3"));
  s.thread.shown.list = null;
  s.thread.isPrompted = true;
  expect(await step(s.prompt("2"))).toBeNull();
  expect(s.told).toHaveLength(1);
});
