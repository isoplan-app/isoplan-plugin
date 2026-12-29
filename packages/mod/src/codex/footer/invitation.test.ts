// What a session's footer says of multiplayer sessions: an invitation it can be joined with, where one can
// be joined otherwise, and the one it is in.

import type { MultiplayerFact } from "@isoplan/protocol";
import { expect, test, vi } from "vitest";
import type { MultiplayerInvitationsLine } from "../../multiplayer/lines.js";
import { takeLine } from "../runner-link/lines.js";
import type { Shown } from "../thread/shown.js";
import type { Thread } from "../thread/thread.js";
import { draw, isoplansWords, marksOf, OFFICE, session, wordsOf } from "./footer-fixture.js";
import { hideInvitation, offeredInvitation } from "./offered-invitation.js";
import { offeredHandover } from "./offered-handover.js";

vi.stubEnv("CLAUDE_CONFIG_DIR", "");

type Waiting = MultiplayerInvitationsLine["waiting"][number];
const invitation = (more: Partial<Waiting> = {}): Waiting => ({ id: "mp-1", from: "Adam", project: "github.com/team/shop", repo: "shop", title: "Refund button", summary: "Adds one.", here: true, page: "https://acme.example/multiplayer?id=mp-1", ...more });
const later = { remindChoices: [{ label: "1 hour", until: (now: number) => now + 3_600_000 }] } satisfies Partial<Shown>;
function invited(waiting: Waiting[] = [invitation()], shown: Partial<Shown> = {}, joinsFromSession = true): Thread {
  const thread = session({ ...later, ...shown });
  takeLine(thread, { type: "multiplayer-invitations", server: OFFICE, waiting, ...(joinsFromSession && { joinsFromSession: true }) });
  return thread;
}
const fact = (more: Partial<MultiplayerFact> = {}): MultiplayerFact => ({ id: "mp-1", role: "colleague", other: "Adam", state: "live", liveSeconds: 5, listening: true, ...more });
const inOne = (...sessions: MultiplayerFact[]) => {
  const thread = session();
  takeLine(thread, { type: "multiplayer-colleague-session", owner: "Adam" });
  if (sessions.length) takeLine(thread, { type: "multiplayer-state", v: 1, sessions, server: OFFICE });
  return thread;
};

test("an invitation is offered with a number for each thing that can be done with it, and a link to its summary", () => {
  const drawn = draw(invited());
  expect(wordsOf(drawn)).toMatch(/^Isoplan  Adam invites you · Refund button  1 Join  2 Remind me later  3 Decline  then Enter  See summary/);
  expect(marksOf(drawn).links).toEqual([["See summary", "https://acme.example/multiplayer?id=mp-1"]]);
  expect(isoplansWords(invited([invitation(), invitation({ id: "mp-2", from: "Kim" })]))).toContain("Adam invites you · Refund button · 1 of 2  1 Join");
});

test("it is offered before a handover, which keeps its line and loses its numbers", () => {
  const handover = { id: "h1", title: "Cart rounding", from: "Sam", code: "K4P9-2QXA", repo: "app", here: true, rejectable: true as const, server: OFFICE };
  const thread = invited(undefined, { waiting: new Map([[OFFICE, [handover]]]) });
  expect([offeredInvitation(thread)?.id, offeredHandover(thread)]).toEqual(["mp-1", null]);
  expect(isoplansWords(thread)).toMatch(/1 Join .*Handover from Sam/);
  expect(isoplansWords(thread)).not.toContain("Take it");
  hideInvitation(thread, "mp-1", Date.now() + 60_000);
  expect(offeredHandover(thread)?.handover.id).toBe("h1");
  expect(isoplansWords(thread)).not.toContain("Adam");
});

test("no number is offered where typing one would do nothing, and an office that takes no join from a session offers nothing", () => {
  const elsewhere = "Isoplan  Adam invites you · Refund button: open a new Codex session in shop to join";
  expect(isoplansWords(invited([invitation({ here: false })]))).toBe(elsewhere);
  const asked = invited();
  asked.isPrompted = true;
  expect([isoplansWords(asked), offeredInvitation(asked)]).toEqual([elsewhere, null]);
  expect(isoplansWords(invited(undefined, {}, false))).toBe("Isoplan  Acme ✓");
  expect(offeredInvitation(invited(undefined, { app: "down" }))).toBeNull();
  expect(isoplansWords(invited(undefined, { hooks: "not-approved" }))).toBe('Isoplan  Adam invites you: to join, close Codex, open it again and choose "Trust all and continue"');
  // The office tells this computer again once the app has the session back.
  const restarted = invited();
  takeLine(restarted, { type: "runner", state: "up" });
  expect(restarted.shown.invitations.size).toBe(0);
});

test("one hidden until later comes back by itself", () => {
  const thread = invited();
  hideInvitation(thread, "mp-1", Date.now() + 60_000);
  expect(isoplansWords(thread)).toBe("Isoplan  Acme ✓");
  expect(offeredInvitation(thread, Date.now() + 61_000)?.id).toBe("mp-1");
});

test("a name can't take the footer over", () => {
  const thread = invited([invitation({ from: `Adam\n3 Decline ${"x".repeat(200)}` })]);
  expect(isoplansWords(thread).split("invites you")[0]!.length).toBeLessThan(60);
  expect(isoplansWords(thread)).not.toContain("\n");
});

test("a session that joined says with whom, also before an office has said how it stands, and when the owner is away", () => {
  expect(isoplansWords(inOne())).toBe("Isoplan  Multiplayer with Adam");
  expect(isoplansWords(inOne(fact()))).toBe("Isoplan  Multiplayer with Adam");
  expect(isoplansWords(inOne(fact({ otherAway: true })))).toBe("Isoplan  Multiplayer with Adam · their session is closed or offline now");
  // Its person has joined one: no other is offered in it.
  const thread = inOne(fact());
  takeLine(thread, { type: "multiplayer-invitations", server: OFFICE, waiting: [invitation({ id: "mp-2", from: "Kim" })], joinsFromSession: true });
  expect(offeredInvitation(thread)).toBeNull();
});

test("an end is told once with why, and after it the session goes on saying what it is for; a copy says that it is one", () => {
  const ended = fact({ state: "ended", ended: "Adam ended it.", listening: false, news: true });
  const thread = inOne(fact());
  takeLine(thread, { type: "multiplayer-state", v: 1, sessions: [ended], server: OFFICE });
  expect(thread.shown.said).toBe("Your multiplayer session with Adam ended: Adam ended it. To change the code, open a new Codex session: your agent here is told not to.");
  // Not twice over.
  expect(isoplansWords(thread)).toBe(`Isoplan  ${thread.shown.said}`);
  // On each connection after that, without the news.
  thread.shown.said = null;
  const { news: _, ...before } = ended;
  takeLine(thread, { type: "multiplayer-state", v: 1, sessions: [before], server: OFFICE });
  expect(thread.shown.said).toBeNull();
  expect(isoplansWords(thread)).toBe("Isoplan  Multiplayer with Adam has ended · your agent is told not to change the code here");
  const copy = inOne();
  takeLine(copy, { type: "multiplayer-state", v: 1, sessions: [], server: OFFICE });
  expect(isoplansWords(copy)).toBe("Isoplan  Copy of a multiplayer session with Adam · your agent is told not to change the code here");
});
