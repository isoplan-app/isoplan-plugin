// What a command says of who reads an office's list of repos again, once this computer's copy of it
// (approved.ts) is missing or too old to go by, by the coding agent the command runs in.

import type { Source } from "@isoplan/protocol/session-id";

export const listReadAgain = (source: Source): string =>
  source === "claude-code" ? "A Claude Code session with the Isoplan plugin reads it again within a few minutes" : "Isoplan reads it again within a few minutes";
