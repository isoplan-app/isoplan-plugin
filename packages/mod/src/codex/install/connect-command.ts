// `$isoplan:connect [link]`: connects this computer to an office or a profile, or says which offices it is connected to,
// with no turn of the model's. It works once Isoplan's hooks run; before that the skill's text has the
// model call connect_office, which does the same.

import type { CodexParts } from "../parts.js";
import type { CommandDone } from "../prompt/commands.js";
import { connectFromCodex, type ConnectFromCodex } from "./connect-from-codex.js";

export const connectCommand =
  (parts: CodexParts, connect: (parts: CodexParts, how: ConnectFromCodex) => Promise<string> = connectFromCodex): CommandDone =>
  async ({ thread, signal }, args) => {
    const link = args.trim() || null;
    if (link) thread.shown.doing = "A window on this computer asks you to connect: press Connect there.";
    try {
      return { to: "person", say: await connect(parts, { link, thread, signal }) };
    } finally {
      if (link) thread.shown.doing = null;
    }
  };
