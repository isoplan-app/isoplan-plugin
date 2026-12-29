// Where Isoplan accounts is: `accounts` in the plugin's config.json, which the person's own
// ~/.claude/isoplan/config.json may override. Never from a link, since any web page can open one.

import { loadSettings, type ConfigIo } from "../data-layer/config.js";

const ACCOUNTS = "https://accounts.isoplan.app";
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** Whether `value` is an address and nothing more: https, or plain http to this computer alone. */
export function isAccountsOrigin(value: unknown): value is string {
  if (typeof value !== "string" || !URL.canParse(value)) return false;
  const url = new URL(value);
  return [url.origin, `${url.origin}/`].includes(value) && (url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname)));
}

/** The accounts address to use. A person's own that isn't one leaves the plugin's, as any other setting. */
export async function accountsOrigin(io: ConfigIo, defaultsPath: string, userPath: string): Promise<string> {
  const mine = await loadSettings<{ accounts?: unknown }>(io, defaultsPath, userPath);
  const plugins = await loadSettings<{ accounts?: unknown }>(io, defaultsPath, defaultsPath);
  return new URL([mine.accounts, plugins.accounts].find(isAccountsOrigin) ?? ACCOUNTS).origin;
}
