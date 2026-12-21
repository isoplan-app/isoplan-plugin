// Where a prepare keeps the brief and the task the agent writes, until hand-over sends them
// (isoplan-app#526): a folder of this person's own in the system's temp folder. Under Claude's config
// folder Claude Code asks before every write, whatever the command allows, so each hand-over raised a
// prompt. The temp folder is the person's own on Windows and a Mac; where it is shared (/tmp on
// Linux) the folder carries their user id, is readable by them alone, and is used only when it is a
// real folder of theirs, not one someone else made first or a link.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** The folder each prepare's own folder is in. */
export const outRoot = (tmp = os.tmpdir(), uid = process.getuid?.()) => path.join(tmp, uid === undefined ? "isoplan-handoffs" : `isoplan-handoffs-${uid}`);

/** Makes `root` when it isn't there, and returns it once it is a folder of this person's, readable by them alone; throws otherwise. */
export async function ownedOutRoot(root = outRoot(), uid = process.getuid?.()): Promise<string> {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const st = await fs.lstat(root);
  if (!st.isDirectory() || (uid !== undefined && st.uid !== uid)) throw new Error(`${root} isn't a folder of yours, so nothing is written there: remove it, then run the hand-over again.`);
  if (uid !== undefined) await fs.chmod(root, 0o700);
  return root;
}
