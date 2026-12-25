// `$isoplan:settings`, `menu`, `people` and `repos`: Isoplan's settings menu, as choices worked with the
// arrow keys where Codex shows those, else as a numbered list in the footer. Not built yet: it says where
// the same can be done.

import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";

const ELSEWHERE = "An admin changes the office's repos and people on its Isoplan page.";

/** Opens the settings menu, at the part `section` names. */
export const openSettings =
  (_parts: CodexParts, _section: "settings" | "people"): CommandDone =>
  async () => ({ to: "person", say: ELSEWHERE });

/** Checks now which offices take this repo, and opens the menu where one can be added. */
export const checkRepos =
  (_parts: CodexParts): CommandDone =>
  async () => ({ to: "person", say: ELSEWHERE });
