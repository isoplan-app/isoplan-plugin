// What the tools have to do about a line from Isoplan's app, after it was taken into what is known of the
// thread (runner-link/lines.ts): an answer from the earlier session that came after ask_earlier_session
// stopped waiting for it goes to the agent with its next hook (`Thread.owed`). Not built yet.

import type { DataLayerLine } from "../../lines.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";

export const heardForTools =
  (_parts: CodexParts) =>
  (_thread: Thread, _line: DataLayerLine): void => {};
