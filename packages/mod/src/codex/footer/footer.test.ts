// Isoplan's footer as Codex reads it: every read is answered with something Codex takes, and only the
// person's own screen is shown what is theirs.

import { expect, test } from "vitest";
import type { CodexParts } from "../parts.js";
import { SNAPSHOT_KEY } from "../thread/snapshot.js";
import { createThreads } from "../thread/thread.js";
import { drawFooter } from "./draw.js";
import { footerResource } from "./footer.js";
import { whyNotSendable } from "./sendable.js";
import type { Element, UiTree } from "./ui-tree.js";

const read = { [SNAPSHOT_KEY]: { thread: { id: "t1", workspace: { cwd: "/repo" }, model: { display_name: "GPT-6 Sol", reasoning_level: "medium" } } } };

const words = (tree: UiTree): string => (tree === null ? "" : typeof tree === "string" ? tree : "children" in tree ? tree.children.map(words).join(" ") : "");

test("a read with no session with it, which a model can make, is told nothing of the session's", () => {
  const drawn: string[] = [];
  const footer = footerResource({ threads: createThreads(), draw: ({ id }) => (drawn.push(id), "code 1234"), seen: () => {}, log: () => {} });
  expect(footer.read({})).not.toContain("1234");
  expect(footer.read({ [SNAPSHOT_KEY]: { thread: {} } })).not.toContain("1234");
  expect(drawn).toEqual([]);
  expect(footer.read(read)).toContain("1234");
});

test("a footer that can't be drawn, or that Codex would refuse, is the last one that could", () => {
  let draw: () => UiTree = () => "fine";
  const footer = footerResource({ threads: createThreads(), draw: () => draw(), seen: () => {}, log: () => {} });
  expect(footer.read(read)).toBe('"fine"');
  draw = () => ({ type: "text", props: { color: "crimson" as never }, children: ["x"] });
  expect(footer.read(read)).toBe('"fine"');
  draw = () => {
    throw new Error("broken");
  };
  expect(footer.read(read)).toBe('"fine"');
});

test("what Codex would refuse is told before it is sent", () => {
  const row = (...children: Element[]): UiTree => ({ type: "row", props: { gap: 1 }, children });
  const deep = (n: number): Element => (n ? { type: "text", children: [deep(n - 1)] } : "x");
  for (const fine of [null, "x", row("a", { type: "spacer" }), row({ type: "link", props: { href: "https://office.example/x" }, children: ["open"] }), deep(15)]) expect(whyNotSendable(fine)).toBeNull();
  for (const refused of [
    { type: "row", props: {}, children: [] } as never,
    { type: "row", props: { gap: 1.5 }, children: [] } as never,
    { type: "marquee", children: [] } as never,
    row({ type: "link", props: { href: "isoplan://connect" }, children: ["x"] }),
    deep(17),
    row(...Array.from({ length: 256 }, () => "x")),
    "x".repeat(17_000),
  ])
    expect(whyNotSendable(refused), JSON.stringify(refused).slice(0, 80)).not.toBeNull();
});

test("the footer says how the session stands with its office, and what Codex's own would", () => {
  const threads = createThreads();
  const footer = footerResource({ threads, draw: drawFooter({} as CodexParts), seen: () => {}, log: () => {} });
  const drawn = () => words(JSON.parse(footer.read(read) as string) as UiTree);
  expect(drawn()).toBe("Isoplan starting… GPT-6 Sol medium repo");
  const { shown } = threads.of("t1");
  shown.app = "up";
  shown.offices.set("https://a", { type: "status", server: "https://a", label: "Acme", state: "connected" });
  expect(drawn()).toBe("Isoplan Acme ✓ GPT-6 Sol medium repo");
  // A subagent's own thread has no office status of its own.
  threads.of("t1").session = "lead";
  expect(drawn()).not.toContain("Acme");
  threads.of("t1").session = "t1";
  // In a repo no office takes, Isoplan shows nothing of itself.
  shown.offices.set("https://a", { type: "status", server: "https://a", label: "Acme", state: "not-wanted" });
  expect(drawn()).toBe("GPT-6 Sol medium repo");
});
