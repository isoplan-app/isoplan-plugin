// Isoplan's footer under Codex's prompt: the tool that offers it, and the address Codex reads it from,
// about once a second while the session is on a screen, with what it shows of the session (`_meta`,
// thread/snapshot.ts). Drawing is draw.ts's.
//
// A read answers at once, with what is known now, and never fails: after one slow or refused footer
// Codex shows the person an error in its place until the session ends. One that can't be drawn, or that
// Codex wouldn't take, is the last one that could.
//
// A model can read the address too, with a tool of Codex's. Its read has no session with it, and is told
// one plain line: never a menu, nor the code that confirms a change, which only the person may see.

import type { Resource } from "../mcp/resources.js";
import type { Tool } from "../mcp/tools.js";
import { readSnapshot } from "../thread/snapshot.js";
import type { Thread, Threads } from "../thread/thread.js";
import { whyNotSendable } from "./sendable.js";
import type { UiTree } from "./ui-tree.js";

export const FOOTER_TOOL = "footer";
export const FOOTER_URI = "ui://isoplan/footer";

const NOT_SHOWN: UiTree = { type: "text", children: ["Isoplan's footer is shown to the person under the prompt."] };
const PLAIN: UiTree = { type: "text", children: ["Isoplan"] };

export const footerTool: Tool = {
  name: FOOTER_TOOL,
  title: "Isoplan",
  description: "Isoplan's footer under the prompt, drawn by Codex itself, never by you.",
  inputSchema: { type: "object", additionalProperties: false },
  isCodexsOwn: true,
  isReadOnly: true,
  entrypoints: [{ type: "statusline", resourceUri: FOOTER_URI }],
  run: async () => ({ text: "Isoplan's footer is under the prompt." }),
};

export interface FooterOptions {
  threads: Threads;
  draw(thread: Thread): UiTree;
  /** Codex read a thread's footer, so it is on a screen now. */
  seen(thread: Thread): void;
  log(text: string): void;
  now?: () => number;
}

export function footerResource({ threads, draw, seen, log, now = Date.now }: FooterOptions): Resource {
  const last = new Map<string, UiTree>();
  let said: string | null = null;
  const drawn = (thread: Thread): UiTree => {
    let why: string | null;
    try {
      const tree = draw(thread);
      why = whyNotSendable(tree);
      if (!why) {
        last.set(thread.id, tree);
        return tree;
      }
    } catch (err) {
      why = String((err as Error)?.stack ?? err);
    }
    // Read every second: said once.
    if (why !== said) log(`the footer couldn't be drawn: ${why}`);
    said = why;
    return last.get(thread.id) ?? PLAIN;
  };
  return {
    uri: FOOTER_URI,
    name: "Isoplan",
    mimeType: "application/json",
    read(meta) {
      const snapshot = readSnapshot(meta);
      if (!snapshot) return JSON.stringify(NOT_SHOWN);
      const thread = threads.read(snapshot, now());
      try {
        seen(thread);
      } catch (err) {
        log(`a footer read couldn't be passed on: ${String((err as Error)?.stack ?? err)}`);
      }
      return JSON.stringify(drawn(thread));
    },
  };
}
