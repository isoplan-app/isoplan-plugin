// The owner's side of a multiplayer session in Codex, as its person has it: the command, what they read as
// something comes of it, the footer and the menu. Isoplan's app is made up.

import type { MultiplayerFact, MultiplayerPoint } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { ownerPieces } from "../footer/owner-line.js";
import { numberOf, picking, testSession, type SessionOptions, type TestSession } from "../menus/session-fixture.js";
import { takeLine } from "../runner-link/lines.js";
import type { PersonsPrompt } from "../prompt/step.js";
import { multiplayerCommand } from "./command.js";
import { endAgainOnceConnected } from "./end-again.js";
import { allowInvitation, invitationHeld, permission } from "./invitation.js";

const SERVER = "wss://acme.example/data-layer";
const about = { type: "agent-answer", about: { folder: null, editedFiles: [], hasTurns: true, isNew: false, officesTake: {} } };
const says = (answer: object): SessionOptions["app"] => (message) => (message.type === "agent-session" ? about : answer) as never;
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "owner", other: "Adam", state: "live", listening: true, ...more });
const point = (more: Partial<MultiplayerPoint> = {}): MultiplayerPoint => ({ id: "mpp-1", multiplayer: "mp-1", kind: "different-approach", from: "Adam", text: "Use a table.", round: 1, revision: 1, state: "sent", at: new Date().toISOString(), ...more });
const state = ({ thread }: TestSession, sessions: MultiplayerFact[], more: object = {}) => takeLine(thread, { type: "multiplayer-state", v: 1, sessions, server: SERVER, ...more });
/** A session that has had a prompt, in an office that can make it multiplayer. */
async function session(facts: MultiplayerFact[] = [], options: SessionOptions = {}): Promise<TestSession> {
  const s = await testSession({ app: says({ text: "" }), ...options });
  s.office.repos.push("github.com/team/app");
  s.thread.isPrompted = true;
  state(s, facts);
  s.thread.toSay.length = 0;
  s.thread.shown.said = null;
  return s;
}
const requests = ({ asked }: TestSession) => asked.filter(({ type }) => type === "multiplayer").map(({ request }) => request as Record<string, unknown>);
const footer = ({ thread }: TestSession) => ownerPieces(thread).map(({ text }) => text);
const toSay = ({ thread }: TestSession) => thread.toSay.splice(0);

test("the command with a name goes on to the model, which may invite one person then; alone, it says how to begin or how it stands", async () => {
  const s = await session();
  expect(await s.type("$isoplan:multiplayer")).toEqual({ to: "person", say: expect.stringMatching(/^Bring in a colleague while you work: \$isoplan:multiplayer and their name or email/), agentGoesOn: true });
  expect(permission(s.thread)).toBeNull();
  expect(await s.type("$isoplan:multiplayer Adam the refund limits")).toBeNull();
  expect(permission(s.thread)).toEqual({ typed: "Adam the refund limits", busy: false });
  expect(await s.type("$isoplan:multiplayer end")).toEqual({ to: "person", say: "This session isn't multiplayer, so there is nothing to end.", agentGoesOn: true });

  const live = await session([fact()]);
  expect(await live.type("$isoplan:multiplayer")).toEqual({ to: "person", say: "This session is multiplayer with Adam. Adam's agent reads what you and your agent write to each other, without tool output. To end it: $isoplan:multiplayer end", agentGoesOn: true });
  expect(await live.type("$isoplan:multiplayer Sam")).toEqual({ to: "person", say: "This session is multiplayer with Adam already. To end that first: $isoplan:multiplayer end", agentGoesOn: true });
  expect(await (await session([fact({ otherAway: true })])).type("$isoplan:multiplayer")).toMatchObject({ say: expect.stringContaining("Adam's session is closed or offline now, so their agent isn't reading along.") });
  for (const [stands, says] of [["writing", "your agent is writing them a short brief"], ["invited", "hasn't joined yet"], ["starting", "Adam accepted"]] as const)
    expect(await (await session([fact({ state: stands })])).type("$isoplan:multiplayer")).toMatchObject({ say: expect.stringContaining(says) });
});

test("typed into a turn that runs, the command goes to the model with its skill's text, which Codex adds only as a turn begins", async () => {
  const s = await session();
  let isTold = false;
  const text = (file: string) => (file.endsWith("multiplayer/SKILL.md") ? "---\nname: multiplayer\ndescription: x\n---\n\nMake this a multiplayer session.\n" : "");
  const prompt = { text: "", thread: s.thread, folder: "", signal: new AbortController().signal, typedBy: async () => "person" as const, isAddedToTurn: true, tellApp: async () => void (isTold = true) };
  const command = multiplayerCommand({ ...s.parts, plugin: { ...s.parts.plugin, text } });
  expect(await command({ ...prompt } as unknown as PersonsPrompt, "Sam")).toEqual({ to: "model", context: expect.stringMatching(/^Isoplan: [^\n]+\n\nMake this a multiplayer session\.$/) });
  expect([isTold, permission(s.thread)]).toEqual([true, { typed: "Sam", busy: false }]);
});

test("the lines people read end with a full stop, so `end.` ends it too", async () => {
  const s = await session([fact()]);
  expect(await s.type("$isoplan:multiplayer end.")).toEqual({ to: "person", say: "Your multiplayer session with Adam ended.", agentGoesOn: true });
});

test("only what the person typed invites or ends: a program's is refused and its agent told, and so is one Codex says nothing of", async () => {
  const s = await session([fact()]);
  for (const text of ["$isoplan:multiplayer end", "$isoplan:multiplayer Sam"]) expect(await s.type(text, "program")).toEqual({ to: "person", say: "Only this session's person can invite someone or end a multiplayer session." });
  expect(s.thread.owed).toEqual([expect.stringMatching(/^Isoplan: nothing was done\./)]);
  expect(await s.type("$isoplan:multiplayer end", "unknown")).toMatchObject({ say: expect.stringContaining("can't tell") });
  const free = await session();
  expect(await free.type("$isoplan:multiplayer Sam", "unknown")).toMatchObject({ say: expect.stringContaining("on the Isoplan floor") });
  expect(permission(free.thread)).toBeNull();
  expect([requests(s), requests(free)]).toEqual([[], []]);
});

test("without an office that can, the person reads why; as a session's first prompt it goes on, since no office knows of the session yet", async () => {
  const s = await session();
  s.thread.shown.multiplayer.clear();
  expect(await s.type("$isoplan:multiplayer Sam")).toEqual({ to: "person", say: "This session isn't connected to your office yet. Try again in a few seconds.", agentGoesOn: true });
  takeLine(s.thread, { type: "status", state: "connected", server: SERVER, label: "Acme" });
  expect(await s.type("$isoplan:multiplayer Sam")).toEqual({ to: "person", say: "Your office needs updating before Codex can take part.", agentGoesOn: true });
  // One from before Codex takes none of its sessions, so it never says that this one is connected.
  takeLine(s.thread, { type: "status", state: "source-not-taken", server: SERVER, label: "Acme" });
  expect(await s.type("$isoplan:multiplayer Sam")).toEqual({ to: "person", say: "Your office needs updating before Codex can take part.", agentGoesOn: true });
  s.thread.shown.app = "down";
  expect(await s.type("$isoplan:multiplayer Sam")).toMatchObject({ say: expect.stringContaining("can't be reached") });
  s.thread.shown.isConnected = false;
  expect(await s.type("$isoplan:multiplayer Sam")).toMatchObject({ say: expect.stringContaining("isn't connected to an Isoplan office yet") });

  const first = await session();
  first.thread.shown.multiplayer.clear();
  first.thread.isPrompted = false;
  expect(await first.type("$isoplan:multiplayer Sam")).toBeNull();
  expect(permission(first.thread)).toMatchObject({ typed: "Sam" });
}, 60_000);

test("in a repo no office takes, an admin is offered to add it first", async () => {
  const s = await testSession({ app: says({ text: "" }) });
  expect(await s.type("$isoplan:multiplayer Sam")).toMatchObject({ to: "person", say: expect.stringContaining("team/app isn't in Team yet") });
  expect(permission(s.thread)).toBeNull();
  expect(await s.type("$isoplan:multiplayer")).toMatchObject({ say: expect.stringMatching(/^Bring in/) });
});

test("a colleague's session, and a copy of one, is there to read: nobody is invited into it, and it can be ended", async () => {
  const s = await session();
  takeLine(s.thread, { type: "multiplayer-colleague-session", owner: "Adam" });
  expect(await s.type("$isoplan:multiplayer Sam")).toEqual({ to: "person", say: "This session looks at Adam's work, so nobody can be invited into it. For work of your own, open a new Codex session.", agentGoesOn: true });
  state(s, [fact({ role: "colleague" })]);
  expect(await s.type("$isoplan:multiplayer")).toMatchObject({ say: expect.stringMatching(/^This session looks at Adam's work in a multiplayer session\. Your agent reads .* To end it: \$isoplan:multiplayer end$/) });
  expect(await s.type("$isoplan:multiplayer end")).toMatchObject({ to: "person", say: expect.stringContaining("Your multiplayer session with Adam ended.") });
  expect(requests(s)).toMatchObject([{ do: "end", multiplayer: "mp-1", server: SERVER, personKey: "key of lead" }]);
});

test("end ends it at once and is said once, also with the office's own word of it; an invitation is taken back", async () => {
  const s = await session([fact()]);
  expect(await s.type("$isoplan:multiplayer end")).toEqual({ to: "person", say: "Your multiplayer session with Adam ended.", agentGoesOn: true });
  expect(footer(s)).toEqual([]);
  state(s, [fact({ state: "ended", news: true })]);
  expect(toSay(s)).toEqual([]);
  expect(requests(s)).toHaveLength(1);

  const invited = await session([fact({ state: "invited" })]);
  expect(await invited.type("$isoplan:multiplayer end")).toEqual({ to: "person", say: "The invitation to Adam is taken back.", agentGoesOn: true });
});

test("an end that waits for the office is said to, there and in the footer, and that it ended once the office has it; refused, it goes on", async () => {
  const s = await session([fact()], { app: says({ text: "", held: true }) });
  expect(await s.type("$isoplan:multiplayer end")).toMatchObject({ say: "Your multiplayer session with Adam ends as soon as your office can be reached. Nothing is passed on until then." });
  expect(footer(s)).toEqual(["Multiplayer with Adam · ends once your office can be reached"]);
  expect(await s.type("$isoplan:multiplayer Sam")).toMatchObject({ say: expect.stringMatching(/After that you can invite someone\.$/) });
  state(s, [fact({ state: "ended", news: true })]);
  expect(toSay(s)).toEqual(["Your multiplayer session with Adam ended."]);
  expect(footer(s)).toEqual([]);

  const refused = await session([fact()], { app: says({ text: "", held: true }) });
  await refused.type("$isoplan:multiplayer end");
  takeLine(refused.thread, { type: "held-ended", what: "end of the multiplayer session", multiplayer: "mp-1", forPerson: true, text: "Your multiplayer session hasn't ended." });
  expect(toSay(refused)).toEqual(["Your multiplayer session hasn't ended."]);
  expect(footer(refused)).toEqual(["Multiplayer with Adam"]);

  const failed = await session([fact()], { app: says({ text: "The office said no.", failed: true }) });
  expect(await failed.type("$isoplan:multiplayer end")).toMatchObject({ say: "The multiplayer session with Adam couldn't be ended. The office said no." });
  expect(footer(failed)).toEqual(["Multiplayer with Adam"]);
});

test("who joined, that they read along, a message, and the end are said once each, in the footer until they are in the conversation", async () => {
  const s = await session([fact({ state: "writing" })]);
  expect(footer(s)).toEqual(["Multiplayer with Adam · your agent is writing a short brief"]);
  state(s, [fact({ state: "invited" })]);
  expect(footer(s)).toEqual(["Multiplayer with Adam · waiting for them to join"]);
  state(s, [fact({ state: "starting" })]);
  expect(toSay(s)).toEqual([]);
  state(s, [fact()]);
  const joined = "Adam joined. Adam's agent now reads what you and your agent write to each other, without tool output. To end it: $isoplan:multiplayer end.";
  expect(s.thread.shown.said).toBe(joined);
  state(s, [fact({ otherAway: true })]);
  expect(toSay(s)).toEqual([joined]);
  expect(footer(s)).toEqual(["Multiplayer with Adam · their session is closed or offline now"]);
  state(s, [fact()]);
  takeLine(s.thread, { type: "multiplayer-point", v: 1, point: point(), server: SERVER });
  takeLine(s.thread, { type: "multiplayer-point", v: 1, point: point({ state: "waiting-for-owner", revision: 2 }), server: SERVER });
  expect(toSay(s)).toEqual(["Adam: I'd do it differently. Use a table."]);
  state(s, [fact({ state: "ended", ended: "Adam ended it.", news: true })]);
  expect(toSay(s)).toEqual(["Your multiplayer session with Adam ended: Adam ended it."]);
  state(s, [fact({ state: "ended", ended: "Adam ended it." })]);
  expect([toSay(s), footer(s)]).toEqual([[], []]);
});

test("a session opened again that is multiplayer already says so, and that it is read along", async () => {
  const s = await testSession();
  state(s, [fact()]);
  expect(toSay(s)).toEqual(["This session is multiplayer with Adam. Adam's agent reads what you and your agent write to each other, without tool output. To end it: $isoplan:multiplayer end."]);
  // The app started again, which says all of it again.
  takeLine(s.thread, { type: "runner", state: "down" });
  takeLine(s.thread, { type: "runner", state: "up" });
  state(s, [fact()]);
  expect(toSay(s)).toEqual([]);
});

test("an invitation that waits for the office is said to, no other goes out meanwhile, and whoever it went to is named once it did", async () => {
  const s = await session();
  allowInvitation(s.thread, "adam the limits");
  invitationHeld(s.thread, permission(s.thread)!, "adam", "k1");
  expect(toSay(s)).toEqual(["Your office can't be reached now. Once it can, your invitation goes to adam."]);
  expect(footer(s)).toEqual(["Your invitation to adam waits until your office can be reached"]);
  expect(await s.type("$isoplan:multiplayer Sam")).toMatchObject({ say: expect.stringContaining("Your invitation to adam waits") });
  state(s, [fact({ state: "invited", other: "Adam Lee" })]);
  expect(toSay(s)).toEqual([expect.stringMatching(/^You invited Adam Lee\. Once they join, their agent reads/)]);

  // Refused once it got there: the agent may put it right and try again.
  const refused = await session();
  allowInvitation(refused.thread, "adam the limits");
  invitationHeld(refused.thread, permission(refused.thread)!, "adam", "k1");
  takeLine(refused.thread, { type: "held-ended", what: "invitation", key: "k1", text: "There are two." });
  expect(permission(refused.thread)).toEqual({ typed: "adam the limits", busy: false });
  expect(footer(refused)).toEqual([]);
  // The app that held it is gone.
  invitationHeld(refused.thread, permission(refused.thread)!, "adam", "k2");
  takeLine(refused.thread, { type: "runner", state: "down" });
  expect(footer(refused)).toEqual([]);
});

test("Isoplan's suggestion to bring someone in is said once, and not while one goes on", async () => {
  const suggestion = { person: "Sam", text: "Sam wrote this file." };
  const s = await session();
  for (let i = 0; i < 2; i++) state(s, [], { suggestion });
  expect(toSay(s)).toEqual(["Sam wrote this file. To bring Sam in: $isoplan:multiplayer Sam"]);
  const live = await session([fact()]);
  state(live, [fact()], { suggestion });
  expect(toSay(live)).toEqual([]);
});

test("who went on to another session reads that it stayed with the earlier one, how to go back and how to end it there", async () => {
  const s = await session();
  takeLine(s.thread, { type: "multiplayer-left-behind", role: "owner", state: "live", other: "Adam" });
  takeLine(s.thread, { type: "multiplayer-left-behind", role: "owner", state: "invited", other: "Adam" });
  takeLine(s.thread, { type: "multiplayer-left-behind", role: "owner", state: "held", other: "adam" });
  expect(toSay(s)).toEqual([
    "Your multiplayer session with Adam stayed with your earlier conversation, and goes on. To go back to it: /resume. To end it there: $isoplan:multiplayer end.",
    "Your invitation to Adam is still open, from your earlier conversation. To go back to it: /resume. To take the invitation back there: $isoplan:multiplayer end.",
    "Your invitation to adam stays with your earlier conversation, and goes to them once your office can be reached. To go back to it: /resume.",
  ]);
});

test("once its person has ended it, that the other person joined is told no more", async () => {
  const s = await session([fact({ state: "invited" })], { approvals: "on-request", arrows: picking("End it", "Yes, end it") });
  state(s, [fact()]);
  expect([s.thread.shown.said, s.thread.toSay]).toEqual([expect.stringMatching(/^Adam joined/), [expect.stringMatching(/^Adam joined/)]]);
  // While that stands in the footer, there is no saying it twice; that he is away since is more than it says.
  expect(footer(s)).toEqual([]);
  state(s, [fact({ otherAway: true })]);
  expect(footer(s)).toEqual(["Multiplayer with Adam · their session is closed or offline now"]);
  await s.type("$isoplan:menu");
  expect([s.thread.shown.said, s.thread.toSay]).toEqual([null, []]);
});

test("the menu says how it stands and ends it once that is confirmed; an invitation is taken back at once", async () => {
  const s = await session([fact()], { approvals: "on-request", arrows: picking("End it", "Yes, end it") });
  expect(await s.type("$isoplan:menu")).toEqual({ to: "person", say: "Your multiplayer session with Adam ended.", agentGoesOn: true });
  expect(s.forms.map(({ message }) => message)).toEqual([
    "Multiplayer with Adam\nAdam's agent reads what you and your agent write to each other, without tool output.",
    "End the multiplayer session with Adam?\nIt ends for both of you, and can't be started again: it takes a new invitation.",
  ]);
  const kept = await session([fact()]);
  await kept.type("$isoplan:menu");
  await kept.type(numberOf(kept.thread, "End it"));
  expect(kept.thread.shown.list!.screen.items.map(({ label }) => label)).toEqual(["Yes, end it", "No, keep it going"]);
  await kept.type(numberOf(kept.thread, "No"));
  expect(requests(kept)).toEqual([]);
  const invited = await session([fact({ state: "invited" })]);
  await invited.type("$isoplan:menu");
  expect(await invited.type(numberOf(invited.thread, "Take it back"))).toEqual({ to: "person", say: "The invitation to Adam is taken back." });
  expect(requests(invited)).toMatchObject([{ do: "end", multiplayer: "mp-1" }]);
});

test("an end that waits for the office is asked of each app that has the session next, as the same end: the one from before may have lost it", async () => {
  let answer: object = { text: "It waits.", held: true };
  const s = await session([fact()], { app: (message) => (message.type === "agent-session" ? about : answer) as never });
  await s.type("$isoplan:multiplayer end");
  const appHasIt = () => endAgainOnceConnected(s.parts)(s.thread, { type: "settings-key", key: "k2" });
  appHasIt();
  await expect.poll(() => requests(s).length).toBe(2);
  expect(footer(s)).toEqual(["Multiplayer with Adam · ends once your office can be reached"]);
  answer = { text: "" };
  appHasIt();
  await expect.poll(() => toSay(s)).toEqual(["Your multiplayer session with Adam ended."]);
  expect(new Set(requests(s).map(({ do: what, key }) => `${String(what)} ${String(key)}`)).size).toBe(1);
  // Over, and one that goes on, are nothing to end.
  appHasIt();
  const goesOn = await session([fact()]);
  endAgainOnceConnected(goesOn.parts)(goesOn.thread, { type: "settings-key", key: "k2" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([requests(s).length, requests(goesOn)]).toEqual([3, []]);
});
