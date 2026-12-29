// The Isoplan account this computer sends its person's totals to, and the key for it (account.json).
// The link handler writes it and the Isoplan app reads it on its timer, so connecting never has to
// stop anything. The key goes only to the accounts address that gave it.

import { randomBytes } from "node:crypto";
import { profileFiles } from "./folder.js";
import { isAccountsOrigin } from "./origin.js";
import { changing, readWhole, removeFile, writeWhole } from "./whole-file.js";

export interface ProfileAccount {
  key: string;
  /** The account's email, as accounts gave it, to name it to its person. */
  email: string;
  /** The accounts address the key is for, such as https://accounts.isoplan.app. */
  origin: string;
  /** Random, new for each connection, so what was sent on one is never taken as sent on the next. */
  connection: string;
}

const text = (v: unknown): v is string => typeof v === "string" && v !== "";

export async function readAccount(folder: string): Promise<ProfileAccount | null> {
  const a = await readWhole(profileFiles(folder).account);
  if (a?.v !== 1 || !text(a.key) || !text(a.email) || !text(a.connection) || !text(a.origin) || !isAccountsOrigin(a.origin)) return null;
  return { key: a.key, email: a.email, origin: a.origin, connection: a.connection };
}

export function keepAccount(folder: string, { key, email, origin }: Omit<ProfileAccount, "connection">): Promise<void> {
  const file = profileFiles(folder).account;
  return changing(file, () => writeWhole(file, { v: 1, key, email, origin, connection: randomBytes(9).toString("base64url") }));
}

/**
 * Removes the account while it still holds `key`, after `first`; false, with nothing done, when the
 * person has connected the computer again since.
 */
export function dropAccount(folder: string, key: string, first: () => Promise<void> = async () => {}): Promise<boolean> {
  const file = profileFiles(folder).account;
  return changing(file, async () => {
    if ((await readAccount(folder))?.key !== key) return false;
    await first();
    await removeFile(file);
    return true;
  });
}
