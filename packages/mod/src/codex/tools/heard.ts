// What the tools have to do about a line from Isoplan's app, after it was taken into what is known of the
// thread (runner-link/lines.ts): a conflict a subagent settled is shown to the session's person, whose
// screen the subagent's own process can't reach.

import type { DataLayerLine } from "../../lines.js";
import type { Thread } from "../thread/thread.js";
import { settled } from "./settled-conflict.js";

export function heardForTools(thread: Thread, line: DataLayerLine): void {
  if (line.type === "conflict-settled") settled(thread, line.report);
}
