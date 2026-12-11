// A handover's title (isoplan-app#469): one to four plain words naming the work, such as "Refund
// button", which the giving agent writes on the brief's first line, "Title: ", above its summary
// (summary.ts), as prompts/brief.md and spin-off.md ask. It goes as the handoff's own `title`, for
// where a handover is shown in one line: Claude Code's band, the floor's card, its page's heading.

/** The title the text opens with, and the text after its line; null when it opens with none. */
export function splitTitle(text: string): { title: string | null; rest: string } {
  // "Title:", or in bold as "**Title:**" or "**Title**:", on one line.
  const match = /^\s*(?:\*\*)?title(?::\*\*|\*\*:|:)[ \t]*([^\r\n]*)(?:\r?\n|$)/i.exec(text);
  if (!match) return { title: null, rest: text };
  const title = match[1]!.replace(/\s+/g, " ").trim();
  return { title: title || null, rest: text.slice(match[0].length) };
}
