// The folder a prepare makes for its handoff, in the person's own temp folder (out-dir.ts): the script
// has the agent write the brief and the task there, a tool keeps the task there until the hand-over,
// and a link to pass on is left there for the person. It goes once the handover is sent, and any left
// by a prepare that wasn't followed up goes after a day, as do those earlier versions left under
// isoplan/handoffs/out.

import fs from "node:fs/promises";
import path from "node:path";
import { outRoot, ownedOutRoot } from "./out-dir.js";
import { stop } from "./stop.js";

// A prepare's folder not handed over within this long was abandoned.
const ABANDONED_MS = 24 * 60 * 60 * 1000;

/** Where handoff `id`'s folder is, whether or not it has been made. */
export const prepareFolder = (id: string) => path.join(outRoot(), id);

/** Where its task is kept. */
export const taskFileOf = (id: string) => path.join(prepareFolder(id), "task.md");

/** Makes handoff `id`'s folder; stops when the folder it would be in isn't this person's own. */
export async function makePrepareFolder(id: string): Promise<string> {
  const folder = path.join(await ownedOutRoot().catch((err: Error) => stop(err.message)), id);
  await fs.mkdir(folder, { recursive: true });
  return folder;
}

export const removePrepareFolder = (id: string) => fs.rm(prepareFolder(id), { recursive: true, force: true }).catch(() => {});

/** Removes the folders of prepares that were never handed over, here and where earlier versions kept them. */
export async function tidyPrepareFolders(claudeDir: string): Promise<void> {
  for (const root of [outRoot(), path.join(claudeDir, "isoplan", "handoffs", "out")]) {
    for (const name of await fs.readdir(root).catch(() => [] as string[])) {
      const dir = path.join(root, name);
      const st = await fs.stat(dir).catch(() => null);
      if (st?.isDirectory() && Date.now() - st.mtimeMs > ABANDONED_MS) await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

/** Leaves the link that invites the receiver to the office in handoff `id`'s folder, readable by this person alone, and says where. */
export async function keepInviteLink(id: string, invite: string): Promise<string> {
  const file = path.join(prepareFolder(id), "invite-link.txt");
  await ownedOutRoot();
  await fs.mkdir(prepareFolder(id), { recursive: true });
  await fs.writeFile(file, `${invite}\n`, { mode: 0o600 });
  return file;
}
