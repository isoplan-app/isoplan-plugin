// How long Codex's background server keeps a session after the last window that showed it has gone:
// a minute, or as the person's own `thread_unload_delay_secs` says.

import fs from "node:fs/promises";
import path from "node:path";

const CODEXS_OWN_SECONDS = 60;
/** By then it has gone: a real one went within two seconds. */
const MARGIN_MS = 10_000;

/** The setting in Codex's config.toml; it stands before the first table. */
export function keptForSeconds(toml: string): number {
  const [top = ""] = toml.split(/^\s*\[/m);
  const said = /^[ \t]*thread_unload_delay_secs[ \t]*=[ \t]*(\d[\d_]*)/m.exec(top)?.[1];
  return said === undefined ? CODEXS_OWN_SECONDS : Number(said.replaceAll("_", ""));
}

export const keptForMs = async (codexHome: string): Promise<number> => keptForSeconds(await fs.readFile(path.join(codexHome, "config.toml"), "utf8").catch(() => "")) * 1000 + MARGIN_MS;
