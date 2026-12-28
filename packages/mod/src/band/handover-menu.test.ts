import { expect, test } from "vitest";
import { createHandoverMenu, handoverScreen, type HandoverMenuFacts } from "./handover-menu.js";
import type { WaitingHandover } from "./handover-rows.js";
import { numberedPages } from "./numbered-list.js";
import { pageText } from "./page-text-fixture.js";
import { remindLaterChoices } from "./remind-later.js";

const waiting = (id: string, more: Partial<WaitingHandover> = {}): WaitingHandover => ({ server: "wss://acme.example/data-layer", id, from: "Ada", code: `code-${id}`, title: `Task ${id}`, repo: "shop", here: true, rejectable: true, ...more });

function menuOver(more: Partial<HandoverMenuFacts>) {
  const facts: HandoverMenuFacts = { waiting: [], fresh: true, rejected: [], remindChoices: remindLaterChoices([15, 60], 9), taking: new Set(), rejecting: new Set(), ...more };
  const menu = createHandoverMenu(() => facts);
  menu.open();
  const pick = (value: string) => menu.pick(menu.shown()!.items.find((i) => i.value === value)!);
  return { facts, menu, pick, values: () => menu.shown()!.items.map((i) => i.value) };
}

test("a pick answers with what to do, for the handover it was shown with, though that one has gone since", () => {
  const { facts, menu } = menuOver({ waiting: [waiting("h1"), waiting("h2")] });
  const take = menu.shown()!.items[0]!;
  facts.waiting = [waiting("h2")];
  expect(menu.pick(take)).toEqual({ do: "take", handover: waiting("h1") });
  expect(menu.shown()).toBeNull();
});

test("a session with a turn behind it is offered no take, and a handover being taken or rejected isn't offered that again", () => {
  const { facts, menu, values } = menuOver({ waiting: [waiting("h1")] });
  expect(values()).toEqual(["take", "open", "reject", "later", "close"]);
  facts.taking = new Set(["code-h1"]);
  facts.rejecting = new Set(["h1"]);
  expect(values()).toEqual(["open", "later", "close"]);
  facts.taking = facts.rejecting = new Set();
  facts.fresh = false;
  expect(values()).toEqual(["open", "reject", "later", "close"]);
  expect(handoverScreen(menu.shown()!, []).detail).toEqual(["Start a new session in shop to take it"]);
});

test("rejecting asks first, with keeping it as the first choice; nothing is done until the yes", () => {
  const { menu, pick, values } = menuOver({ waiting: [waiting("h1")] });
  expect(pick("reject")).toBeNull();
  expect([handoverScreen(menu.shown()!, []).title, values()]).toEqual(['Reject "Task h1"?', ["keep", "confirm-reject"]]);
  expect(pick("keep")).toBeNull();
  expect(pick("reject")).toBeNull();
  expect(pick("confirm-reject")).toEqual({ do: "reject", id: "h1" });
});

test("dismissing the rejections keeps the menu open while a handover waits, and closes it when none does", () => {
  const rejected = [{ id: "h9", by: "Sam", repo: "cart", reason: "Not mine." }];
  const both = menuOver({ waiting: [waiting("h1")], rejected });
  expect(both.pick("dismiss")).toEqual({ do: "dismiss" });
  expect(both.menu.shown()).not.toBeNull();
  const alone = menuOver({ rejected });
  expect(handoverScreen(alone.menu.shown()!, rejected)).toMatchObject({ title: "Your handovers that were rejected", detail: ['Sam rejected your handover in cart: "Not mine."'] });
  expect(alone.pick("dismiss")).toEqual({ do: "dismiss" });
  expect(alone.menu.shown()).toBeNull();
});

// Only Claude Code has multiplayer sessions, so its band alone gives the choice a label.
test("the way to the multiplayer menu is offered before Close, with a handover or with rejections alone, only to an agent that has one", () => {
  const rejected = [{ id: "h9", by: "Sam", repo: "cart" }];
  const one = menuOver({ waiting: [waiting("h1")], rejected, multiplayer: "Multiplayer session" });
  expect(one.values()).toEqual(["take", "open", "reject", "later", "dismiss", "multiplayer", "close"]);
  expect(one.menu.shown()!.items.find((i) => i.value === "multiplayer")!.label).toBe("Multiplayer session");
  expect(one.pick("multiplayer")).toEqual({ do: "multiplayer" });
  expect(one.menu.shown()).toBeNull();
  expect(menuOver({ rejected, multiplayer: "Multiplayer session" }).values()).toEqual(["dismiss", "multiplayer", "close"]);
  expect(menuOver({ waiting: [waiting("h1")], rejected }).values()).not.toContain("multiplayer");
});

test("as a numbered list, several handovers have a choice that shows the next, round from the last to the first; none of its picks changes a setting", () => {
  const { menu } = menuOver({ waiting: [waiting("h1"), waiting("h2")] });
  const screen = () => handoverScreen(menu.shown()!, []);
  expect(numberedPages(screen(), { rows: 3, columns: 80 }).map(pageText)).toEqual([
    "Task h1 — from Ada · shop · 1/2  Take it to start its work in this session\n1. Take it  2. Open summary  3. Reject  4. Remind me later  5. Next handover\n6. Close",
  ]);
  const next = () => menu.pick(screen().items.find((i) => i.value === "next")!);
  expect(next()).toBeNull();
  expect(screen().title).toBe("Task h2 — from Ada · shop · 2/2");
  next();
  expect(screen().title).toBe("Task h1 — from Ada · shop · 1/2");
  expect(screen().items.every((i) => i.settingChange === null)).toBe(true);
});
