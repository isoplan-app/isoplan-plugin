import { expect, test } from "vitest";
import { session } from "./footer-fixture.js";
import { popUpWasUnseen, whichMenu } from "./which-menu.js";

const FRESH = 5;
const asked = (policy: string, reviewer = "user") => session({}, { approval: { policy, reviewer } });

test("the arrow keys where Codex shows a pop-up, its own reviewer or not, and a list where it says no to every one", () => {
  expect(whichMenu(asked("on-request"), FRESH, 1000)).toBe("arrows");
  expect(whichMenu(asked("on-request", "auto-review"), FRESH, 1000)).toBe("arrows");
  expect(whichMenu(asked("granular"), FRESH, 1000)).toBe("arrows");
  expect(whichMenu(asked("never"), FRESH, 1000)).toBe("footer-list");
});

test("a pop-up nobody saw is the last one, until the person changes their approvals", () => {
  const thread = asked("granular");
  popUpWasUnseen(thread);
  expect(whichMenu(thread, FRESH, 1000)).toBe("footer-list");
  thread.snapshot = { ...thread.snapshot!, approvals: "on-request" };
  expect(whichMenu(thread, FRESH, 1000)).toBe("arrows");
});

test("without Isoplan's footer on the screen the list goes where the prompt was typed", () => {
  const thread = asked("never");
  expect(whichMenu(thread, FRESH, 60_000)).toBe("blocked-list");
  // A person with a footer of their own: Codex says nothing of the approvals, so a pop-up is tried first.
  const unread = { ...session(), snapshot: null, readAt: null };
  expect(whichMenu(unread, FRESH)).toBe("arrows");
  popUpWasUnseen(unread);
  expect(whichMenu(unread, FRESH)).toBe("blocked-list");
});
