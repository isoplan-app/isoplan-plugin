// The line on how a conflict with another agent stands, as a Codex session's person reads it.

import { expect, test } from "vitest";
import type { ConflictNoticeLine } from "../../conflicts/lines.js";
import type { ToApp } from "../runner-link/ask-app.js";
import { createThreads } from "../thread/thread.js";
import { createConflictNotices } from "./notices.js";

const notice = (more: Partial<ConflictNoticeLine> = {}): ConflictNoticeLine => ({ type: "conflict-notice", v: 1, server: "ws://office", id: "cf-1", revision: 3, how: "resolved", with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off first.", ...more });

function session() {
  const thread = createThreads().of("s1");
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
  expect(thread.shown.said).toBeNull();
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
  expect(thread.shown.said).toBe(line);
  expect(thread.shown.conflict).toBeNull();
  expect(hook()).toEqual([line]);
});

test("one that isn't resolved yet gives way to how it ended, where the person hasn't read it", () => {
  const { thread, told, came, hook } = session();
  came(notice({ how: "no-answer", revision: 2 }));
  expect(thread.shown.said).toBe("Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered");
  came(notice());
  expect(thread.shown.said).toBeNull();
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
