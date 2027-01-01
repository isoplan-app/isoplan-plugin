// connect_office: connects this computer to an office with the link from its floor, or to its person's own
// Isoplan profile with the link from there, or says which offices it is connected to and what is still missing (install/connect-from-codex.ts). Before the hooks are in place this is the only way to do
// it from inside Codex.

import { connectFromCodex } from "../install/connect-from-codex.js";
import type { ModelTool } from "./model-tool.js";

export const connectOffice: ModelTool = (parts) => ({
  name: "connect_office",
  description:
    "Connect this computer to an Isoplan office, or to your person's own Isoplan profile: only when your person gave you its isoplan://connect or isoplan://profile link. A window opens on their computer for them to confirm, and this waits up to five minutes for that. Without a link it says which offices this computer is connected to, and what Isoplan still needs before it works here.",
  inputSchema: { type: "object", properties: { link: { type: "string", description: "The isoplan:// link, exactly as your person gave it." } } },
  run: async ({ link }, { thread, signal }) => ({ text: await connectFromCodex(parts, { link: typeof link === "string" && link.trim() ? link.trim() : null, thread: parts.threads.of(thread ?? ""), isForModel: true, signal }) }),
});
