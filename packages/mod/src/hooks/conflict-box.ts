// The box a person reads a conflict in, in Claude Code's transcript: round, with an Isoplan blue border and
// label, like the band above the prompt, the words in the theme's own colour and the meter in its severity's.
// The headline is one text whose parts have colours of their own, so a narrow window breaks it between words
// and not between its parts.

import { BAND_LABEL, isoplanBlue } from "./band.js";
import { meterText, SEVERITY_METER, type Severity } from "./conflict-notice.js";
import type { Elements, RenderNode } from "./host.js";

export interface ConflictBox {
  /** After Isoplan's name. */
  headline: string;
  /** Drawn as a meter after it. */
  severity?: Severity;
  /** The one sentence below it. */
  summary?: string;
}

/** `above`: rows that go in it before the headline. */
export function conflictBox({ Box, Text }: Elements, { headline, severity, summary }: ConflictBox, theme: unknown, above: RenderNode[] = []): RenderNode {
  const blue = isoplanBlue(theme);
  const plain = (text: string) => Text({ children: [text] });
  const meter = severity && Text({ color: SEVERITY_METER[severity].color, bold: true, children: [meterText(severity)] });
  const lines = [Text({ children: [Text({ color: blue, bold: true, children: [BAND_LABEL] }), plain(` · ${headline}${meter ? " · " : ""}`), ...(meter ? [meter] : [])] }), ...(summary ? [plain(summary)] : [])];
  return Box({ key: "isoplan-conflict", flexDirection: "column", borderStyle: "round", borderColor: blue, paddingX: 1, children: [...above, ...lines] });
}
