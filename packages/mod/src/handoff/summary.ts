// A handover's summary (isoplan-app ADR 0017): one or two plain sentences for people, which the
// giving agent writes above the brief, as prompts/brief.md and spin-off.md ask, as a first
// paragraph that starts "Summary:". It goes as the handoff's own `summary`, apart from the brief,
// which is written for the receiving agent.

/** The summary the text opens with, its lines joined, and the brief after it; null when it opens with none. */
export function splitSummary(text: string): { summary: string | null; brief: string } {
  // "Summary:", or in bold as "**Summary:**" or "**Summary**:".
  const match = /^\s*(?:\*\*)?summary(?::\*\*|\*\*:|:)[ \t]*([^]*?)(?:\r?\n[ \t]*\r?\n|$)/i.exec(text);
  if (!match) return { summary: null, brief: text.trim() };
  const summary = match[1]!.replace(/\s+/g, " ").trim();
  return { summary: summary || null, brief: text.slice(match[0].length).trim() };
}
