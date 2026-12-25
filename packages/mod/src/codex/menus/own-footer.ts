// Whether Codex's footer on this computer is Isoplan's, by its setting in config.toml. A person who has
// another, Codex's own or their own, sees nothing Isoplan would say there, so a waiting handover comes to
// them as a menu. One whose footer is Isoplan's never gets a menu that opens by itself.

import fs from "node:fs/promises";
import path from "node:path";
import { SERVER } from "../hook-tool/hook-entries.js";

// Within `[tui]` as one line, or as a table of its own. It only has to tell the two apart: install/ writes it.
const OURS = new RegExp(`^[^#\\n]*\\bstatus_line_provider\\b\\s*(?:=\\s*\\{[^}\\n]*|\\]\\s*(?:\\n(?!\\s*\\[)[^\\n]*)*?\\n\\s*)\\bserver\\s*=\\s*["']${SERVER}["']`, "m");

export const isIsoplansFooter = (configToml: string): boolean => OURS.test(configToml.replaceAll("\r\n", "\n"));

/** True too when the file can't be read: a menu nobody expects is worse than one that doesn't come. */
export async function hasIsoplansFooter(codexHome: string): Promise<boolean> {
  try {
    return isIsoplansFooter(await fs.readFile(path.join(codexHome, "config.toml"), "utf8"));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ENOENT";
  }
}
