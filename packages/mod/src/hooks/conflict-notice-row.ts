// How a conflict with another agent stands (isoplan-app#490), in Claude Code's transcript: a row of Isoplan's
// own, which the model is never sent, drawn as conflict_resolved's notice is. The row says the same in plain
// text, for a surface that draws no plugin's rows. A Claude Code that can't put one in the conversation, or
// another plugin that refuses it, leaves a line that Claude Code draws itself.

import type { ConflictNoticeLine } from "../conflicts/lines.js";
import { wordsForPeople } from "../conflicts/words-for-people.js";
import { BAND_LABEL } from "./band.js";
import { conflictBox, type ConflictBox } from "./conflict-box.js";
import { meterText } from "./conflict-notice.js";
import type { Host, RenderInput, RenderNode } from "./host.js";

export async function showNotice($: Host, line: ConflictNoticeLine): Promise<void> {
  const { text, resolved, summary } = wordsForPeople(line);
  const headline = resolved ? `${resolved} · ${meterText(line.severity)}` : text;
  const whole = summary ? `${headline}${headline.endsWith(".") ? " " : " · "}${summary}` : headline;
  const data: ConflictBox = { headline: resolved ?? text, ...(resolved && { severity: line.severity }), ...(summary && { summary }) };
  try {
    // Claude Code takes a name only where it is written out in the call.
    const r = await $.session.append!({ message: { type: "system", name: "isoplan.conflict", content: [{ type: "text", text: `${BAND_LABEL} · ${whole}` }], data } }); // throws when the host has none
    if (typeof r.deny !== "string") return;
  } catch {
    // The line below is what is left.
  }
  $.ui.log(whole);
}

/** Draws that row, of an earlier session's conversation too; one without its data is `next`'s. */
export async function noticeRow($: Host, e: RenderInput, next: (e: RenderInput) => Promise<RenderNode>, theme: unknown): Promise<RenderNode> {
  const box = e.props.data as ConflictBox | undefined;
  return typeof box?.headline === "string" ? conflictBox($.ui.resolve(e), box, theme) : next(e);
}
