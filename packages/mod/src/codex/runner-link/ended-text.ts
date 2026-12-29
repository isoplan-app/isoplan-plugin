// That a multiplayer session ended, as its person reads it in Codex: with why, and what the session is from
// then on. Isoplan can't refuse every way of changing the code here, so it says what the agent is told.

import type { MultiplayerFact } from "@isoplan/protocol";
import { endedLine } from "../../hooks/multiplayer-notes.js";

const STAYS_TEXT = "Your agent is still told not to change the code here: for changes of your own, open a new Codex session.";

/** What is true for either side of it, without the colleague's window that Claude Code's own line speaks of. */
const ended = ({ other, ended: why }: Pick<MultiplayerFact, "other" | "ended">) => endedLine({ role: "owner", other, ended: why });

export const endedText = (fact: Pick<MultiplayerFact, "role" | "other" | "ended">): string => (fact.role === "colleague" ? `${ended(fact)} ${STAYS_TEXT}` : ended(fact));
