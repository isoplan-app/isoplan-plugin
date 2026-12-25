// `$isoplan:take <code>`: takes a handover inside the prompt's hook, with its brief going to the model as
// the prompt's context. Not built yet: the skill's text has the model call take_handover.

import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";

export const takeCommand =
  (_parts: CodexParts): CommandDone =>
  async () => null;
