// Connecting this computer from inside Codex, by the script the isoplan:// link starts (src/connect):
// with a link it opens the computer's own window for the person to confirm in, and says how that ended;
// without one it says which offices this computer is connected to. Each is one plain sentence.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { CODEX_WORDS } from "../../agent-words.js";
import { parseLink } from "../../connect/link.js";
import { WAIT_MS } from "../../connect/status.js";
import { connectScriptPath } from "../../install/runner-copy.js";
import type { ToolAnswer } from "../mcp/tools.js";
import type { CodexParts } from "../parts.js";

const COULDNT = `Isoplan couldn't do that here. Press ${CODEX_WORDS.connectButton} on your office's Isoplan page in the browser instead.`;

export async function runConnect({ plugin, claudeDir, log }: Pick<CodexParts, "plugin" | "claudeDir" | "log">, link: string | null, signal: AbortSignal): Promise<ToolAnswer> {
  if (link !== null) {
    const read = parseLink(link);
    if (typeof read === "string") return { text: `Not connected, because ${read}; press ${CODEX_WORDS.connectButton} on the Isoplan page to try again.`, failed: true };
  }
  const own = path.join(plugin.root, "dist", "connect.js");
  // Codex takes the plugin's folder away as it updates it, and the app's copy stays.
  const script = (await fs.access(own).then(
    () => true,
    () => false,
  ))
    ? own
    : connectScriptPath(claudeDir);
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...(link === null ? ["--status"] : ["--wait", link])], { windowsHide: true, signal, timeout: WAIT_MS + 20_000 }, (err, stdout, stderr) => {
      const said = stdout.trim();
      if (!said) log(`connecting failed: ${stderr.trim() || String(err)}`);
      resolve(said ? { text: said, ...(err && { failed: true }) } : { text: COULDNT, failed: true });
    });
  });
}
