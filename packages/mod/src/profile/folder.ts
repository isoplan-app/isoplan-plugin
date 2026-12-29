// Where a person's profile keeps its files on this computer: <claude dir>/isoplan/profile/
// (isoplan-app#531, Contract D section 6). totals.json and history.json are the count's own
// (usage/files.ts); the rest are this folder's modules'.

import path from "node:path";

export const profileDir = (claudeDir: string) => path.join(claudeDir, "isoplan", "profile");

export const profileFiles = (folder: string) => ({
  /** The key for the person's Isoplan account, for its user only (account-file.ts). */
  account: path.join(folder, "account.json"),
  /** This computer's id, made for this and nothing else (computer-file.ts). */
  computer: path.join(folder, "computer.json"),
  totals: path.join(folder, "totals.json"),
  history: path.join(folder, "history.json"),
  totalsSetAside: path.join(folder, "totals.damaged.json"),
  historySetAside: path.join(folder, "history.damaged.json"),
  handovers: path.join(folder, "handovers.json"),
  /** The sessions its person drove from the floor (driven-sessions.ts). */
  drivenSessions: path.join(folder, "driven-sessions.json"),
  /** How the offer to make a profile stands (offer.ts). */
  offer: path.join(folder, "offer.json"),
  /** What accounts has accepted (sent-file.ts). */
  sent: path.join(folder, "sent.json"),
  /** There while counting is stopped, because the person deleted their profile (counting.ts). */
  stopped: path.join(folder, "stopped.json"),
});
