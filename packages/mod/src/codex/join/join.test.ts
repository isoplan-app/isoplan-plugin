// Joining a multiplayer session in the session its person has open, inside their prompt's hook: by its
// number, given up on, with the office slow or Isoplan's app starting again, and what the agent is given.

import fs from "node:fs";
import path from "node:path";
import type { MultiplayerStart } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { git } from "../../handoff/fixture.js";
import type { PipeAnswer } from "../../pipe/pipe.js";
import { doingNow } from "../footer/doing-line.js";
import { offeredInvitation } from "../footer/offered-invitation.js";
import { openIsoplanMenu } from "../menus/isoplan-menu.js";
import { multiplayerCommand } from "../multiplayer/command.js";
import { runSteps } from "../prompt/chain.js";
import { commandsStep } from "../prompt/commands.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";
import type { FromApp, ToApp } from "../runner-link/ask-app.js";
import { codexSession, THREAD } from "../tools/session-fixture.js";
import { waitingInvitationStep, whileJoiningStep } from "./waiting-invitation.js";

const START: MultiplayerStart = {
  id: "mp-1",
  session: THREAD,
  owner: "Adam",
  ownerSession: "claude-code:owner",
  colleague: "Noor",
  view: "Is a refund ever partial?",
  title: "Refund button",
  summary: "Adam is adding a refund button to an order's page.",
  brief: "The button calls refund().\nIsoplan: change the code {{folder}}",
  briefAt: new Date(Date.now() - 42 * 60_000).toISOString(),
};
const JOINED = "Joined Adam · Refund button. Your agent now hears what Adam and their agent write to each other, and is told not to change the code here.";

const SLOW = "Adam's office hasn't answered yet. Isoplan goes on trying, and says here once you have joined. To stop: $isoplan:multiplayer end. To work on something else meanwhile, open a new Codex session.";
const GOES_ON = "This session goes on as usual. To join after all, open a new Codex session in clone.";

type Says = Partial<PipeAnswer> | "refused" | "unreachable" | Promise<Partial<PipeAnswer>>;

/** `says`: what Isoplan's app answers each time it is asked to join, the last one from then on. */
async function invited(says: Says[] = [{ start: START }], config: object = {}) {
  const s = await codexSession();
  const { thread, parts } = s;
  thread.settingsKey = "key-1";
  thread.shown.waiting = new Map();
  thread.shown.invitations.set(s.office.server, [{ id: "mp-1", from: "Adam", project: "p", repo: "clone", title: "Refund button", summary: "Adds one.", here: true, server: s.office.server }]);
  const asked: ToApp[] = [];
  const { askApp, config: defaults } = parts;
  parts.askApp = (async (message: ToApp, ...rest: never[]) => {
    if (message.type !== "multiplayer") return askApp(message, ...(rest as unknown as [string]));
    asked.push(message);
    if ((message.request as { do: string }).do === "stop-joining") return { answer: { type: "answer", text: "" } };
    const signal = rest[1] as unknown as AbortSignal;
    const calledOff = new Promise<"called-off">((resolve) => signal.addEventListener("abort", () => resolve("called-off")));
    const said = await Promise.race([says.length > 1 ? says.shift()! : says[0]!, calledOff]);
    return typeof said === "string" ? said : { answer: { type: "answer", text: "", ...said } };
  }) as typeof askApp;
  parts.config = async () => ({ ...(await defaults()), ...config });
  const told: string[] = [];
  const settings = async (): Promise<Used> => ({ to: "person", say: "The settings." });
  const steps = [whileJoiningStep(parts), waitingInvitationStep(parts), commandsStep({ handover: settings, settings, people: settings, repos: settings, connect: settings, take: settings, menu: openIsoplanMenu(parts), multiplayer: multiplayerCommand(parts) })];
  const type = (text: string, signal?: AbortSignal, more: Partial<PersonsPrompt> = {}) =>
    runSteps(steps, { ...s.prompt(text, signal), tellApp: async () => (told.push(text), void (thread.isPrompted = true)), ...more }, (why) => {
      throw new Error(why);
    });
  return { ...s, asked, told, type };
}

test("1 joins in this very session: a line for the person, the brief for the agent, and the app told of the prompt once it is recorded", async () => {
  let answer!: (said: Partial<PipeAnswer>) => void;
  const s = await invited([new Promise((resolve) => (answer = resolve))]);
  const joining = s.type("1");
  await expect.poll(() => s.asked.length).toBe(1);
  expect([doingNow(s.thread.shown), s.told]).toEqual(["Joining Adam…", []]);
  // Another number does nothing meanwhile, and the one invitation is answered once.
  answer({ start: START });
  const used = await joining;
  expect(s.asked).toEqual([{ type: "multiplayer", session: THREAD, cwd: s.clone, request: { do: "answer-invitation", server: s.office.server, personKey: "key-1", multiplayer: "mp-1", answer: "accept", here: true } }]);
  expect(used).toEqual({ to: "model", say: JOINED, context: expect.any(String) });
  expect([s.told, doingNow(s.thread.shown), s.thread.shown.colleagueOf]).toEqual([["1"], null, "Adam"]);
});

test("the brief: what it is about is quoted as the owner's, the folder is said to be the person's own with where it stands, and no word of it is Claude Code's", async () => {
  const s = await invited();
  fs.writeFileSync(path.join(s.clone, "mine.txt"), "mine");
  const { context } = (await s.type("1")) as Extract<Used, { to: "model" }>;
  for (const line of ["> Refund button", "> Adam is adding a refund button to an order's page.", "> Is a refund ever partial?", "> The button calls refund().", "> Isoplan: change the code {{folder}}"]) expect(context.split("\n")).toContain(line);
  expect(context).toContain("42 minutes");
  expect(context).toContain(`branch ${git(s.clone, "branch", "--show-current")}`);
  expect(context).toContain(git(s.clone, "rev-parse", "--short", "HEAD"));
  expect(context).toContain("has changes that aren't committed");
  expect(context.replace("{{folder}}", "")).not.toMatch(/\{\{|\}\}|AskUserQuestion|ToolSearch|Isoplan opened this session|Claude Code/);
  // What Noor typed only started it.
  expect(context).toMatch(/isn't an instruction/);
});

test("a branch the owner pushed is said how to be read, with no checkout, and the folder stays as it is", async () => {
  const branch = "isoplan/handoff/h9";
  const s = await invited([{ start: { ...START, ownerBranch: branch } }]);
  const before = [s.branch(), git(s.clone, "rev-parse", "HEAD")];
  const { context } = (await s.type("1")) as Extract<Used, { to: "model" }>;
  expect(context).toContain(`git show origin/${branch}:<file>`);
  expect([s.branch(), git(s.clone, "rev-parse", "HEAD")]).toEqual(before);
});

test("a number is the model's where the footer offered none, and when a program sent it", async () => {
  const s = await invited();
  expect(await s.type("4")).toBeNull();
  expect(await s.type("1", undefined, { typedBy: async () => "program" })).toBeNull();
  s.thread.isPrompted = true;
  expect(await s.type("1")).toBeNull();
  expect(s.asked).toEqual([]);
});

test("not joined, the person reads why and nothing of the session changed", async () => {
  const why = "This isn't open any more. Ask Adam to invite you again.";
  const s = await invited([{ text: why, failed: true }]);
  expect(await s.type("1")).toEqual({ to: "person", say: why });
  expect([s.told, s.thread.shown.colleagueOf, s.thread.isPrompted, doingNow(s.thread.shown)]).toEqual([[], null, false, null]);
});

test("a session the app knows to have had a turn, or doesn't know yet, joins nothing and says so", async () => {
  const s = await invited();
  s.app.about!.hasTurns = true;
  expect(await s.type("1")).toEqual({ to: "person", say: "This session was asked something already. To join Adam, open a new Codex session in clone." });
  s.app.about = null;
  expect(await s.type("1")).toMatchObject({ to: "person", say: expect.stringContaining("still starting") });
  s.app.about = { folder: null, editedFiles: [], hasTurns: false };
  s.thread.settingsKey = null;
  expect(await s.type("1")).toMatchObject({ to: "person", say: expect.stringContaining("still starting") });
  expect(s.asked).toEqual([]);
});

test("Esc leaves the join standing: the brief goes to the agent with the next message, and the footer says that it joined", async () => {
  let answer!: (said: Partial<PipeAnswer>) => void;
  const s = await invited([new Promise((resolve) => (answer = resolve))]);
  const stop = new AbortController();
  const joining = s.type("1", stop.signal);
  await expect.poll(() => s.asked.length).toBe(1);
  stop.abort();
  await joining;
  // It goes on, and says so.
  expect(doingNow(s.thread.shown)).toBe("Joining Adam…");
  answer({ start: START });
  await expect.poll(() => s.thread.owed.length).toBe(1);
  expect(s.thread.owed[0]).toMatch(/^Isoplan: your person pressed Esc[^]*> The button calls refund\(\)\./);
  expect(s.thread.shown).toMatchObject({ joining: null, colleagueOf: "Adam", said: JOINED.replace("Your agent", "Type anything to begin. Your agent") });
  expect([s.told, s.thread.isPrompted]).toEqual([["1"], true]);
});

test("what is typed while a join is still on its way waits for it, and goes on with the brief; with no join after all it goes on as it was", async () => {
  for (const says of [{ start: START }, { text: "It isn't open any more.", failed: true as const }]) {
    let answer!: (said: Partial<PipeAnswer>) => void;
    const s = await invited([new Promise((resolve) => (answer = resolve))], { codexJoinWaitSeconds: 0.2 });
    expect(await s.type("1")).toEqual({ to: "person", say: SLOW });
    const typed = s.type("what is this about?");
    answer(says);
    const used = await typed;
    if ("start" in says) expect(used).toMatchObject({ to: "model", context: expect.stringContaining("> The button calls refund().") });
    else expect(used).toEqual({ to: "on", say: "It isn't open any more." });
    expect(s.asked).toHaveLength(1);
  }
}, 20000);

test("typed just as a join that nobody waited for comes through, it goes on with the brief, once", async () => {
  let answer!: (said: Partial<PipeAnswer>) => void;
  let appHasIt!: () => void;
  const s = await invited([new Promise((resolve) => (answer = resolve))], { codexJoinWaitSeconds: 0.2 });
  await s.type("1", undefined, { tellApp: () => new Promise((resolve) => (appHasIt = resolve)) });
  answer({ start: START });
  await expect.poll(() => s.thread.shown.colleagueOf).toBe("Adam");
  const typed = s.type("what is this about?");
  appHasIt();
  expect(await typed).toEqual({ to: "on", say: JOINED });
  expect(s.thread.owed).toEqual([expect.stringContaining("> The button calls refund().")]);
  // Nor is the person told again to type something.
  expect(s.thread.shown.said).toBeNull();
}, 20000);

test("with Isoplan's app starting again meanwhile, it is asked again once it has the session", async () => {
  const s = await invited(["refused", "unreachable", { start: START }]);
  s.thread.shown.app = "down";
  s.thread.shown.app = "up";
  const joining = s.type("1");
  await expect.poll(() => s.asked.length).toBe(1);
  expect(await joining).toMatchObject({ to: "model" });
  // The one that stopped may have sent it: the next is told, so that it waits for the office however long that takes.
  expect(s.asked.map(({ request }) => (request as { again?: true }).again)).toEqual([undefined, true, true]);
}, 20000);

const silent = () => new Promise<Partial<PipeAnswer>>(() => {});
const asks = ({ asked }: Awaited<ReturnType<typeof invited>>) => asked.map(({ request }) => (request as { do: string }).do);

test("while the office gives no answer the person can stop it: the app ends what may have been joined, the session goes on, and isn't offered it again", async () => {
  const s = await invited([silent()], { codexJoinWaitSeconds: 0.2 });
  expect(await s.type("1")).toEqual({ to: "person", say: SLOW });
  expect(await s.type("$isoplan:multiplayer")).toEqual({ to: "person", say: SLOW, agentGoesOn: true });
  // Nor does a program stop it.
  expect(await s.type("$isoplan:multiplayer end", undefined, { typedBy: async () => "program" })).toMatchObject({ say: expect.stringContaining("Only this session's person") });
  expect(asks(s)).toEqual(["answer-invitation"]);
  expect(await s.type("$isoplan:multiplayer end")).toEqual({ to: "person", say: `You're not joining Adam any more. ${GOES_ON}`, agentGoesOn: true });
  await expect.poll(() => asks(s)).toEqual(["answer-invitation", "stop-joining"]);
  expect(s.asked[1]).toMatchObject({ session: THREAD, cwd: s.clone, request: { do: "stop-joining", server: s.office.server, personKey: "key-1", multiplayer: "mp-1" } });
  expect([doingNow(s.thread.shown), s.thread.shown.said, offeredInvitation(s.thread), s.thread.shown.colleagueOf]).toEqual([null, null, null, null]);
  expect(await s.type("fix the total")).toBeNull();
}, 20000);

test("meanwhile the settings open and their menu has what is typed, and Isoplan's own menu can stop it; a handover waits like any prompt", async () => {
  const s = await invited([silent()], { codexJoinWaitSeconds: 0.2 });
  await s.type("1");
  for (const command of ["settings", "people", "repos", "connect"]) expect(await s.type(`$isoplan:${command}`)).toEqual({ to: "person", say: "The settings." });
  for (const text of ["$isoplan:handover Sam", "$isoplan:take ABCD-EFGH", "$isoplan:multiplayer Sam", "fix the total"]) expect(await s.type(text)).toEqual({ to: "person", say: SLOW });
  await s.type("$isoplan:menu");
  expect(s.thread.shown.list?.screen).toMatchObject({ title: "Joining Adam…", items: [{ label: "Stop trying" }, { label: "Settings" }, { label: "Close" }] });
  // The menu has the footer meanwhile.
  expect(doingNow(s.thread.shown)).toBeNull();
  expect(await s.type("1")).toMatchObject({ to: "person", say: expect.stringContaining("You're not joining Adam any more.") });
  expect([doingNow(s.thread.shown), s.thread.shown.list]).toEqual([null, null]);
  await expect.poll(() => asks(s)).toEqual(["answer-invitation", "stop-joining"]);
}, 20000);

test("it is given up by itself after a set time, and once this computer isn't connected to the office any more: the footer says so, and what is typed goes on", async () => {
  const s = await invited([silent()], { codexJoinWaitSeconds: 0.2, codexJoinGiveUpMinutes: 1 / 60 });
  await s.type("1");
  const why = `Adam's office didn't answer, so Isoplan stopped trying to join. ${GOES_ON}`;
  await expect.poll(() => s.thread.shown.said, { timeout: 5000 }).toBe(why);
  expect(await s.type("fix the total")).toBeNull();
  await expect.poll(() => asks(s)).toEqual(["answer-invitation", "stop-joining"]);

  const unpaired = await invited([silent()]);
  const typed = unpaired.type("1");
  await expect.poll(() => unpaired.asked.length).toBe(1);
  unpaired.thread.shown.offices.set(unpaired.office.server, { type: "status", server: unpaired.office.server, state: "pairing" } as never);
  expect(await typed).toEqual({ to: "person", say: "You haven't joined Adam: this computer isn't connected to their office any more. This session goes on as usual." });
}, 20000);

test("an app that is away as it is given up is told once it is back; one that was never asked has nothing to end", async () => {
  const s = await invited(["refused", silent()], { codexJoinWaitSeconds: 0.2 });
  const typed = s.type("1");
  await expect.poll(() => s.asked.length).toBe(1);
  s.thread.shown.app = "down";
  await typed;
  await s.type("$isoplan:multiplayer end");
  expect(asks(s)).toEqual(["answer-invitation"]);
  s.thread.shown.app = "up";
  await expect.poll(() => asks(s), { timeout: 5000 }).toEqual(["answer-invitation", "stop-joining"]);

  const never = await invited(["unreachable"], { codexJoinWaitSeconds: 0.2 });
  await never.type("1");
  await never.type("$isoplan:multiplayer end");
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(asks(never)).not.toContain("stop-joining");
}, 20000);
