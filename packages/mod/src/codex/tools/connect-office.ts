// connect_office: connects this computer to an office with the link from its floor, or says which ones it
// is connected to (run-connect.ts). Before the hooks are in place this is the only way to do it from
// inside Codex.

import { textIn } from "./arguments.js";
import type { ModelTool } from "./model-tool.js";
import { runConnect } from "./run-connect.js";

export const connectOffice: ModelTool = (parts) => ({
  name: "connect_office",
  description:
    "Connect this computer to an Isoplan office: only when your person gave you its isoplan://connect link. A window opens on their computer for them to confirm, and this waits up to five minutes for that. Without a link it says which offices this computer is connected to.",
  inputSchema: { type: "object", properties: { link: { type: "string", description: "The isoplan://connect link, exactly as your person gave it." } } },
  run: (args, { signal }) => runConnect(parts, textIn(args, "link")?.trim() || null, signal),
});
