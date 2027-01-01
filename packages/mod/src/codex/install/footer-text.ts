// The footer's setting in the text of Codex's config.toml: `[tui] status_line_provider`, which names the
// MCP server and the tool that draw it. Codex's own /statusline writes the same setting, `"default"`
// for no other footer than Codex's.

import { addSetting, settingsAt, takeOutSetting, type Added } from "../../install/toml-edit.js";
import { FOOTER_TOOL } from "../footer/footer.js";
import { SERVER } from "../hook-tool/hook-entries.js";

const TABLE = "tui";
const KEY = "status_line_provider";

/** Whose footer the file asks for: nobody has chosen one, Isoplan's, or another of the person's. Throws for a file that can't be read as TOML. */
export function footerIn(text: string): "none" | "isoplan" | "persons" {
  const settings = settingsAt(text, [TABLE, KEY]);
  if (!settings.length) return "none";
  return settings.some((s) => s.name.length === 3 && s.name[2] === "server" && s.key.value.text === SERVER) ? "isoplan" : "persons";
}

/** The file with Isoplan's footer in it, where none is chosen. */
export const withFooter = (text: string): Added => addSetting(text, TABLE, KEY, `{ server = "${SERVER}", tool = "${FOOTER_TOOL}" }`);

/** The file with Isoplan's footer out of it, the same text when it isn't there; with `isTableOurs`, and the `[tui]` that was made for it when nothing else is in that. */
export const withoutFooter = (text: string, isTableOurs: boolean): string => (footerIn(text) === "isoplan" ? takeOutSetting(text, [TABLE, KEY], isTableOurs ? { emptyTable: TABLE } : {}) : text);
