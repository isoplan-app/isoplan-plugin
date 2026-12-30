// The line on how a conflict with another agent stands, as a Codex session's person reads it.

import { expect, test } from "vitest";
import type { ConflictNoticeLine } from "../../conflicts/lines.js";
import { isoplansWords as footer, session as inSession } from "../footer/footer-fixture.js";
import { tellPerson } from "../multiplayer/tell-person.js";
import type { ToApp } from "../runner-link/ask-app.js";
import { personHasRead } from "../thread/shown.js";
import { createConflictNotices } from "./notices.js";

const notice = (more: Partial<ConflictNoticeLine> = {}): ConflictNoticeLine => ({ type: "conflict-notice", v: 1, server: "ws://office", id: "cf-1", revision: 3, how: "resolved", with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off first.", ...more });

function session() {
  const thread = inSession({}, { id: "s1" });
  thread.folder = "/repo";
  const told: ToApp[] = [];
  const notices = createConflictNotices(async <Answer>(message: ToApp) => (told.push(message), { answer: {} as Answer }));
  /** A hook that shows them came. */
  const hook = () => {
    const lines = thread.toSay.splice(0);
    notices.said(thread, lines);
    return lines;
  };
  return { thread, told, notices, came: (line: ConflictNoticeLine) => notices.came(thread, line), hook };
}
const shown = (revision: number) => ({ type: "conflict", session: "s1", cwd: "/repo", request: { do: "shown", server: "ws://office", id: "cf-1", revision } });

test("one that is resolved is the footer's notice at once, and one line in the conversation, which the app then hears; said again it is told once", () => {
  const { thread, told, came, hook } = session();
  came(notice());
  came(notice());
  expect(thread.shown.conflict).toMatchObject({ with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off first." });
  // It isn't in the conversation yet, and this process may end before it is.
  expect(told).toEqual([]);
  expect(hook()).toEqual(["Conflict resolved with Sam's agent · Cart total · medium"]);
  expect(told).toEqual([shown(3)]);
  // The app hadn't heard it.
  came(notice());
  expect(hook()).toEqual([]);
  expect(told).toEqual([shown(3), shown(3)]);
});

test.each([
  ["for-people", "Conflict with Sam · Cart total · high severity: talk to Sam about it. Rounding up or down."],
  ["resolved", "Conflict resolved with Sam's agent · Cart total · high severity: check it with Sam. Rounding up or down."],
] as const)("one that people have to act on (%s, and high) is a whole sentence in the footer too, with what there is to decide", (how, line) => {
  const { thread, came, hook } = session();
  came(notice({ how, severity: "high", summary: "Rounding up or down." }));
  expect(footer(thread)).toBe(`Isoplan  ${line}`);
  expect(thread.shown.conflict).toBeNull();
  expect(hook()).toEqual([line]);
  // It stays in the conversation, so the footer lets go of it.
  expect(footer(thread)).toBe("Isoplan  Acme ✓");
});

test("what a conflict asks of the person stays in the footer whatever else they are told in the same moment, and comes first, until they have read it", () => {
  const { thread, came, hook } = session();
  const [first, second] = ["Conflict with Sam · Cart total · high severity: talk to Sam about it.", "Conflict with Sam · Invoice number · not resolved yet: Sam's agent hasn't answered"];
  came(notice({ how: "for-people", summary: "Up or down." }));
  tellPerson(thread, "Adam joined. Adam's agent now reads along.");
  came(notice({ id: "cf-2", title: "Invoice number", how: "no-answer" }));
  // What there is to decide gives way to the rest, and is in the conversation.
  expect(footer(thread)).toBe(`Isoplan  ${first}  ${second}  Adam joined. Adam's agent now reads along.`);
  expect(hook()).toEqual([`${first} Up or down.`, "Adam joined. Adam's agent now reads along.", second]);

  came(notice({ id: "cf-3", how: "for-people", summary: "Up or down." }));
  personHasRead(thread.shown);
  expect(footer(thread)).toBe("Isoplan  Acme ✓");
  // It wasn't in the conversation yet, and still goes there.
  expect(hook()).toEqual([`${first} Up or down.`]);
});

test("one that isn't resolved yet gives way to how it ended, where the person hasn't read it", () => {
  const { thread, told, came, hook } = session();
  came(notice({ how: "no-answer", revision: 2 }));
  expect(footer(thread)).toBe("Isoplan  Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered");
  came(notice());
  expect(footer(thread)).toBe("Isoplan  Conflict resolved with Sam's agent · Cart total ▮▮▯ medium  The discount comes off first.");
  expect(hook()).toEqual(["Conflict resolved with Sam's agent · Cart total · medium"]);
  expect(told).toEqual([shown(3)]);
});

test("another conflict's line, and any other, stays where it is", () => {
  const { thread, told, came, hook, notices } = session();
  thread.toSay.push("Took Sam's handover.");
  came(notice({ how: "no-answer" }));
  came(notice({ id: "cf-2", title: "Invoice number", how: "no-answer" }));
  notices.said(thread, ["Took Sam's handover."]);
  expect(told).toEqual([]);
  expect(hook()).toEqual(["Took Sam's handover.", "Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered", "Conflict with Sam · Invoice number · not resolved yet: Sam's agent hasn't answered"]);
  expect(told.map((m) => (m.request as { id: string }).id)).toEqual(["cf-1", "cf-2"]);
});
