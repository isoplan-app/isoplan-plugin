// `$isoplan:connect [link]`: connects this computer to an office, or says which ones it is connected to.
// Not built yet: the skill's text has the model call connect_office.

import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";

export const connectCommand =
  (_parts: CodexParts): CommandDone =>
  async () => null;
