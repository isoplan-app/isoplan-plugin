// An end that couldn't reach its office is kept by Isoplan's app, and the session's footer goes on saying
// that it waits. An app that takes the session over may not know of it, as one from before Codex could be
// in a multiplayer session had the computer in between: so the session asks each app that has it for the
// same end again. From that moment nothing of the conversation is passed on (multiplayer/ends.ts).

import type { DataLayerLine } from "../../lines.js";
import { endedHere } from "../ended-here.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { endAgain } from "./end-one.js";
import { openHere } from "./open-here.js";
import { tellPerson } from "./tell-person.js";

export const endAgainOnceConnected =
  (parts: Pick<CodexParts, "askApp" | "config" | "log">) =>
  (thread: Thread, line: DataLayerLine): void => {
    // The first line an app sends a session it has taken.
    if (line.type !== "settings-key") return;
    for (const fact of openHere(thread.shown).filter(({ id }) => endedHere(thread.shown, id) === "held"))
      endAgain(parts, thread, fact).then(
        (said) => said !== null && tellPerson(thread, said),
        (err: unknown) => parts.log(`the end of ${fact.id} couldn't be asked for again: ${String((err as Error)?.stack ?? err)}`),
      );
  };
