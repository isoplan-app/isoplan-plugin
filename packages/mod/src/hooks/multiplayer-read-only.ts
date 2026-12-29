// A colleague's session in a multiplayer session is there to read the code and run it, not to change it
// (isoplan-app#530). Its command line leaves the editing tools out; this refuses them in one opened by hand too,
// and the usual shell commands that change code, for the main agent and its subagents alike, from the runner's
// word or the office's that this session is a colleague's until the process ends. A copy of one is asked about
// before its first such call, which can come before either's word (multiplayer-copied.ts).
// What of a shell's commands is refused, and what isn't checked: multiplayer-why-refused.ts.

import { isAbsolute } from "../data-layer/git.js";
import type { Host, ToolCallInput } from "./host.js";
import { knowsIfCopied } from "./multiplayer-copied.js";
import { looksAtWorkOf, looksAtItNoMore } from "./multiplayer-state.js";
import { whyRefused, type Folders } from "./multiplayer-why-refused.js";

export { whyRefused };

// Both lists' tools are named again where register.ts registers this check, as Claude Code reads them there.
const EDITING_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit", "EnterWorktree"]);
// Each runs its `command` in a shell.
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "Monitor"]);

/** Why the call is refused, or null when it may run. Only a colleague's session is ever refused. */
export async function refusedHere($: Host, e: ToolCallInput): Promise<string | null> {
  await knowsIfCopied($);
  const owner = looksAtWorkOf();
  if (owner === null) return null;
  if (EDITING_TOOLS.has(e.tool)) return readOnlyText(owner, `the ${e.tool} tool changes files`, looksAtItNoMore());
  if (!SHELL_TOOLS.has(e.tool) || typeof e.command !== "string") return null;
  const machine = await machineFolders($);
  const why = whyRefused(e.command, await $.session.cwd(), { ...machine, powershell: e.tool === "PowerShell" });
  return why === null ? null : readOnlyText(owner, why, looksAtItNoMore());
}

/**
 * What a refused call answers, in a colleague's session: why it was refused (`why` goes on from "since"), and what
 * to do instead. `over`: the multiplayer session has ended, or stayed with an earlier conversation, which is one
 * text for both, true of each.
 */
export const readOnlyText = (owner: string, why: string, over = false) =>
  over
    ? `Isoplan: this session was opened to look at ${owner}'s work, and stays read-only. This wasn't run, since ${why}. Trying something out in the system's temporary folder, with a shell command, still works. If your person wants to change code of their own, tell them to open a new Claude Code window for it.`
    : `Isoplan: this session looks at ${owner}'s work in a multiplayer session, to read the code and run it, not to change it. This wasn't run, since ${why}. Say what you would change instead. To try something out, write it in the system's temporary folder with a shell command: the file tools are refused there too.`;

/** The check itself failed, so whether this call changes the code isn't known: refused in a colleague's session, and null in any other. */
export function readOnlyFailed(): { deny: string } | null {
  const owner = looksAtWorkOf();
  return owner === null ? null : { deny: readOnlyText(owner, "Isoplan's check of what it would change failed", looksAtItNoMore()) };
}

// The home folder and the temporary ones, from Claude Code's environment.
async function machineFolders($: Host): Promise<Folders> {
  try {
    // Each name written out at its call: Claude Code reads only those. Throws when the host has no env.get.
    const [HOME, USERPROFILE, TMPDIR, TEMP, TMP] = await Promise.all([$.env!.get!("HOME"), $.env!.get!("USERPROFILE"), $.env!.get!("TMPDIR"), $.env!.get!("TEMP"), $.env!.get!("TMP")]);
    return { home: HOME || USERPROFILE || null, temporary: [TMPDIR, TEMP, TMP].filter((p): p is string => !!p && isAbsolute(p)) };
  } catch {
    return { home: null, temporary: [] };
  }
}
