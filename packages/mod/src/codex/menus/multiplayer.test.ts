// What the person does with an invitation to a multiplayer session beside joining it by its number: `2` and
// `3`, the menu that has them all, and the menu of the one that this session is in.

import type { MultiplayerFact } from "@isoplan/protocol";
import { expect, test } from "vitest";
import type { ToApp } from "../runner-link/ask-app.js";
import { takeLine } from "../runner-link/lines.js";
import type { WaitingInvitation } from "../thread/shown.js";
import { HANDOVER, numberOf, picking, testSession, type SessionOptions, type TestSession } from "./session-fixture.js";

const SERVER = "wss://acme.example/data-layer";
const INVITATION: WaitingInvitation = { server: SERVER, id: "mp-1", from: "Adam", project: "p", repo: "app", title: "Refund button", summary: "Adam adds a refund button.", view: "Is a refund ever partial?", here: true, page: "https://acme.example/multiplayer?id=mp-1" };
const START = { id: "mp-1", session: "lead", owner: "Adam", ownerSession: "claude-code:o", colleague: "Noor", title: "Refund button", summary: "s", brief: "The brief.", briefAt: new Date().toISOString() };

const OFFICE = { type: "status", server: SERVER, label: "Acme", state: "connected" } as const;
const about = { type: "agent-answer", about: { folder: null, editedFiles: [], hasTurns: false, isNew: true, officesTake: {} } };
const says = (answer: object): SessionOptions["app"] => (message) => (message.type === "agent-session" ? about : answer) as never;

async function invited(options: SessionOptions = {}, waiting = [INVITATION]): Promise<TestSession> {
  const session = await testSession({ app: says({ text: "" }), ...options });
  session.thread.shown.offices.set(SERVER, OFFICE);
  session.thread.shown.invitations.set(SERVER, waiting);
  return session;
}
const live: MultiplayerFact = { id: "mp-1", role: "colleague", other: "Adam", state: "live", listening: true };
async function joined(options: SessionOptions = {}, fact = live): Promise<TestSession> {
  const session = await testSession({ app: says({ text: "" }), ...options });
  takeLine(session.thread, { type: "multiplayer-colleague-session", owner: "Adam" });
  takeLine(session.thread, { type: "multiplayer-state", v: 1, sessions: [fact], server: SERVER });
  session.thread.isPrompted = true;
  return session;
}
const labels = ({ thread }: TestSession) => thread.shown.list!.screen.items.map(({ label }) => label);
const requests = ({ asked }: TestSession) => asked.filter(({ type }) => type === "multiplayer").map(({ request }) => request as Record<string, unknown>);

test("2 asks when, and hides the invitation in this session until then; 3 asks whether, and declines it", async () => {
  const session = await invited();
  await session.type("2");
  expect(session.thread.shown.list!.screen.title).toBe("Remind you of Adam's invitation in:");
  expect(await session.type(numberOf(session.thread, "15 min"))).toEqual({ to: "person", say: expect.stringMatching(/^Isoplan will remind you here (tomorrow )?at \d?\d[:.]\d\d(\s[AP]M)? of Adam's invitation · Refund button\.$/i) });
  expect(await session.type("1")).toBeNull();
  expect(requests(session)).toEqual([]);

  const other = await invited();
  await other.type("3");
  expect(other.thread.shown.list!.screen).toMatchObject({ title: "Decline Adam's invitation?" });
  expect(labels(other)).toEqual(["Yes, decline", "No, keep it"]);
  expect(requests(other)).toEqual([]);
  expect(await other.type(numberOf(other.thread, "Yes"))).toEqual({ to: "person", say: "Declined Adam's invitation · Refund button. Adam will be told." });
  expect(requests(other)).toEqual([{ do: "answer-invitation", server: SERVER, personKey: "key of lead", multiplayer: "mp-1", answer: "decline" }]);
  // Before the office has said that it is gone.
  expect(await other.type("3")).toBeNull();
});

test("one that couldn't be declined still waits, and the person reads why", async () => {
  const session = await invited({ app: says({ text: "Isoplan can't reach the office right now.", failed: true }) });
  await session.type("3");
  expect(await session.type(numberOf(session.thread, "Yes"))).toMatchObject({ say: "Isoplan can't reach the office right now." });
  await session.type("3");
  expect(session.thread.shown.list!.screen.title).toBe("Decline Adam's invitation?");
});

test("a reminder picked with the arrow keys asks nothing of an agent at work; a menu closed with nothing done stops it, as it had to wait", async () => {
  const later = await invited({ approvals: "on-request", arrows: picking("Remind me later", "15 min") });
  expect(await later.type("$isoplan:menu")).toMatchObject({ to: "person", say: expect.stringContaining("Isoplan will remind you"), agentGoesOn: true });
  const left = await invited({ approvals: "on-request", arrows: picking("Remind me later", "Back", null) });
  expect(await left.type("$isoplan:menu")).toEqual({ to: "person", say: "The invitation still waits for you." });
});

test("with the arrow keys, all of it is in the one prompt, and Esc leaves the invitation waiting", async () => {
  const declines = await invited({ approvals: "on-request", arrows: picking("Decline", "Yes") });
  expect(await declines.type("$isoplan:menu")).toMatchObject({ to: "person", say: expect.stringContaining("Declined") });
  expect(declines.forms[0]!.message).toBe('Adam invites you: Refund button · app\nAdam adds a refund button.\nAdam asks: "Is a refund ever partial?"\nJoin to talk it through with your agent in this session, which is then told not to change the code here');
  const kept = await invited({ approvals: "on-request", arrows: picking(null) });
  expect(await kept.type("3")).toEqual({ to: "person", say: "The invitation still waits for you." });
  expect(requests(kept)).toEqual([]);
});

test("the menu joins too, with the arrow keys and by number, also for a person whose footer is their own", async () => {
  for (const options of [{ approvals: "on-request", arrows: picking("Join") }, { footer: false, arrows: picking("Join"), approvals: "on-request" }]) {
    const session = await invited({ ...options, app: says({ text: "", start: START }) });
    expect(await session.type("$isoplan:menu")).toMatchObject({ to: "model", say: expect.stringMatching(/^Joined Adam · Refund button\./) });
    expect(requests(session)).toMatchObject([{ answer: "accept", here: true }]);
  }
  const session = await invited({ app: says({ text: "", start: START }) });
  await session.type("$isoplan:menu");
  expect(await session.type(numberOf(session.thread, "Join"))).toMatchObject({ to: "model" });
  expect(session.thread.shown.list).toBeNull();
});

test("the menu has the invitation first, then the handovers and the settings; in a session with work in it, it says where to join", async () => {
  const session = await invited();
  session.thread.shown.waiting = new Map([[HANDOVER.server, [HANDOVER]]]);
  await session.type("$isoplan:menu");
  expect(labels(session)).toEqual(["Join", "Remind me later", "Decline", "Open summary", "Handovers", "Settings", "Close"]);
  await session.type(numberOf(session.thread, "Handovers"));
  expect(session.thread.shown.list!.screen.title).toMatch(/^Handover from Sam/);
  expect(labels(session).slice(-2)).toEqual(["Settings", "Close"]);
  await session.type("0");
  session.thread.isPrompted = true;
  const used = await session.type("$isoplan:menu");
  expect(labels(session)[0]).toBe("Remind me later");
  expect(used).toMatchObject({ say: expect.stringContaining("Open a new Codex session in app to join") });
});

test("of several invitations each can be looked at", async () => {
  const session = await invited({}, [{ ...INVITATION, id: "mp-0", from: "Kim", here: false, repo: "shop" }, INVITATION]);
  await session.type("$isoplan:menu");
  expect(session.thread.shown.list!.screen.title).toBe("Adam invites you: Refund button · app · 1/2");
  await session.type(numberOf(session.thread, "Next invitation"));
  expect(session.thread.shown.list!.screen.title).toBe("Kim invites you: Refund button · shop · 2/2");
});

test("in a multiplayer session the menu says how it stands, and ends it once the person has said yes; nothing tells them of the end twice", async () => {
  const session = await joined();
  await session.type("$isoplan:menu");
  expect(session.thread.shown.list!.screen.title).toBe("Multiplayer with Adam");
  expect(labels(session)).toEqual(["End it", "Settings", "Close"]);
  await session.type(numberOf(session.thread, "End it"));
  expect(session.thread.shown.list!.screen.title).toBe("End the multiplayer session with Adam?");
  expect(requests(session)).toEqual([]);
  expect(await session.type(numberOf(session.thread, "Yes"))).toEqual({ to: "person", say: "Your multiplayer session with Adam ended. To change the code, open a new Codex session: your agent here is told not to." });
  expect(requests(session)).toEqual([{ do: "end", key: expect.any(String), personKey: "key of lead", server: SERVER, multiplayer: "mp-1" }]);
  takeLine(session.thread, { type: "multiplayer-state", v: 1, sessions: [{ ...live, state: "ended", ended: "Noor ended it.", news: true }], server: SERVER });
  expect(session.thread.shown.said).toBeNull();
  // Nothing is left to end.
  await session.type("$isoplan:menu");
  expect(session.thread.shown.list!.screen.title).toBe("Settings");
});

test("an end that waits for the office is said to, and one that it refuses then goes on", async () => {
  const session = await joined({ approvals: "on-request", arrows: picking("End it", "Yes"), app: says({ text: "held", held: true }) });
  expect(await session.type("$isoplan:menu")).toMatchObject({ say: "Your multiplayer session with Adam ends as soon as your office can be reached. Nothing is passed on until then." });
  takeLine(session.thread, { type: "held-ended", what: "end of the multiplayer session", multiplayer: "mp-1", forPerson: true, text: "Your multiplayer session hasn't ended. No. To try again: $isoplan:multiplayer end, or end it on the Isoplan floor." });
  expect(session.thread.shown.said).toBe("Your multiplayer session hasn't ended. No. To try again: $isoplan:multiplayer end, or end it on the Isoplan floor.");
});

test("a program's number or command does nothing about an invitation", async () => {
  const session = await invited();
  for (const text of ["1", "2", "3"]) expect(await session.type(text, "program")).toBeNull();
  expect(session.asked as ToApp[]).toEqual([]);
});

test("a person with a footer of their own reads once that an invitation waits and what to type, beside a prompt that goes on, and once that one ended", async () => {
  const session = await invited({ footer: false });
  const line = "Adam invites you · Refund button: to join, open a new Codex session in app and type $isoplan:menu there";
  expect(await session.type("Fix the login")).toEqual({ to: "on", say: line });
  expect(await session.type("And the tests")).toBeNull();
  // Whoever has the menu open sees it there.
  const other = await invited({ footer: false, approvals: "on-request", arrows: picking(null) });
  expect(await other.type("$isoplan:menu")).toEqual({ to: "person", say: "The invitation still waits for you." });

  const ended = await joined({ footer: false });
  expect(await ended.type("What do you think?")).toBeNull();
  takeLine(ended.thread, { type: "multiplayer-state", v: 1, sessions: [{ ...live, state: "ended", ended: "Adam ended it.", news: true }], server: SERVER });
  expect(await ended.type("Thanks")).toEqual({ to: "on", say: "Your multiplayer session with Adam ended: Adam ended it. To change the code, open a new Codex session: your agent here is told not to." });
});

test("for a person with a footer of their own, $isoplan:menu as a new session's first prompt waits for the word of an invitation, a short time", async () => {
  const session = await testSession({ footer: false, approvals: "on-request", arrows: picking(null), app: says({ text: "" }) });
  const { thread } = session;
  Object.assign(thread.shown, { waiting: null, app: "connecting" });
  setTimeout(() => Object.assign(thread.shown, { waiting: new Map(), app: "up" }), 100);
  setTimeout(() => thread.shown.offices.set(SERVER, OFFICE), 200);
  setTimeout(() => thread.shown.invitations.set(SERVER, [INVITATION]), 400);
  await session.type("$isoplan:menu");
  expect(session.forms[0]!.message).toMatch(/^Adam invites you/);

  // An office from before multiplayer sessions says nothing of any: it is waited for once.
  const none = await testSession({ footer: false, approvals: "on-request", arrows: picking(null, null) });
  none.thread.shown.offices.set(SERVER, OFFICE);
  await none.type("$isoplan:menu");
  const began = Date.now();
  await none.type("$isoplan:menu");
  expect(Date.now() - began).toBeLessThan(900);
  expect(none.forms).toHaveLength(2);
});

const own = (more: SessionOptions = {}) => invited({ footer: false, approvals: "on-request", ...more });

test("with a footer of their own, the invitation is a menu before their first prompt goes on, which joins with the brief beside what they typed", async () => {
  const joins = await own({ arrows: picking("Join"), app: says({ text: "", start: START }) });
  joins.parts.plugin.text = () => "{{brief}}";
  expect(await joins.type("What is this?")).toMatchObject({ to: "model", say: expect.stringMatching(/^Joined Adam · Refund button\./), context: expect.stringContaining("The brief.") });

  const closes = await own({ arrows: picking(null) });
  expect(await closes.type("Fix the login")).toBeNull();
  expect(await closes.type("And the tests")).toBeNull();
  expect(closes.forms).toHaveLength(1);

  // What they typed isn't lost with a join that came to nothing.
  const gone = await own({ arrows: picking("Join"), app: says({ text: "Adam took it back.", failed: true }) });
  expect(await gone.type("Fix the login")).toEqual({ to: "on", say: "Adam took it back." });
});

test("a handover that waits too is a choice there, else its menu comes after it, once", async () => {
  const both = async (...picks: (string | null)[]) => {
    const session = await own({ arrows: picking(...picks) });
    session.thread.shown.waiting = new Map([[SERVER, [HANDOVER]]]);
    expect(await session.type("Fix the login")).toBeNull();
    return session.forms.map(({ message }) => message.split("\n")[0]);
  };
  const first = "Adam invites you: Refund button · app";
  const then = "Handover from Sam: Fix the login · app";
  expect(await both(null, null)).toEqual([first, then]);
  expect(await both("Handovers", null)).toEqual([first, then]);
});
