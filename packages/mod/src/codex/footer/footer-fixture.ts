// For tests of the footer: a drawing as the words a person reads, and a session to draw.

import { readSnapshot, SNAPSHOT_KEY } from "../thread/snapshot.js";
import type { Shown } from "../thread/shown.js";
import { createThreads, type Thread } from "../thread/thread.js";
import { drawFooter } from "./draw.js";
import type { Element, UiTree } from "./ui-tree.js";

/** What is read of a drawing on a terminal wide enough for all of it, without its colours. */
export function wordsOf(tree: UiTree): string {
  const between = (element: Element) => (typeof element === "string" ? "" : element.type === "row" ? " ".repeat(element.props.gap) : element.type === "col" ? "\n" : "");
  const words = (element: Element): string => (typeof element === "string" ? element : "children" in element ? element.children.map(words).join(between(element)) : "");
  return tree === null ? "" : words(tree).replaceAll("\u00a0", " ");
}

/** Every link and colour in a drawing, with the words that have it. */
export function marksOf(tree: UiTree): { links: [string, string][]; colours: [string, string][] } {
  const marks = { links: [] as [string, string][], colours: [] as [string, string][] };
  const look = (element: Element) => {
    if (typeof element === "string" || !("children" in element)) return;
    if (element.type === "link") marks.links.push([wordsOf(element), element.props.href]);
    if (element.type === "text" && element.props?.color) marks.colours.push([wordsOf(element), element.props.color]);
    element.children.forEach(look);
  };
  if (tree !== null) look(tree);
  return marks;
}

export const OFFICE = "wss://acme.example/data-layer";

/** A session in a repo Acme's office takes, with nothing asked of it yet and the hooks approved. */
export function session(shown: Partial<Shown> = {}, thread: object = {}): Thread {
  const sent = { id: "t1", name: null, workspace: { cwd: "/work/app" }, model: { display_name: "GPT-6 Sol", reasoning_level: "medium", provider: "openai" }, usage: { context: {} }, approval: { policy: "never", reviewer: "user" }, ...thread };
  const it = createThreads().read(readSnapshot({ [SNAPSHOT_KEY]: { thread: sent } })!, 0);
  Object.assign(it.shown, { app: "up", isConnected: true, hooks: "approved", offices: new Map([[OFFICE, { type: "status", server: OFFICE, label: "Acme", state: "connected" }]]) } satisfies Partial<Shown>, shown);
  return it;
}

export const draw = drawFooter({ size: { rows: 3, columns: 48 }, folderInGit: () => null });
/** Isoplan's part of its footer, without Codex's own items. */
export const isoplansWords = (thread: Thread): string => wordsOf(draw({ ...thread, snapshot: { ...thread.snapshot!, items: ["none"] } }));
