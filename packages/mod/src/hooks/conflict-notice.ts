// The conflict notice (isoplan-app#484): a conflict note from the office is followed by the
// instructions in prompts/conflict.md, which have the agent check in git whether its change and the
// other would conflict, and, only when they would, fit them together and call conflict_resolved once.
// That call's row in the transcript is the notice: a box with an Isoplan blue border and label, naming
// whose work it clashed with, a title and the severity as a three-step meter on one line, and one short
// sentence on what the agent did: people read it at a glance.
// Nothing about it leaves the machine.

/** The tool's own name; the model sees it as `mcp__<plugin>__conflict_resolved`. */
export const CONFLICT_TOOL = "conflict_resolved";
/** The prompt file, under the plugin's folder, that follows each conflict note. */
export const CONFLICT_PROMPT = "prompts/conflict.md";
export const TITLE_MAX = 40;
export const SUMMARY_MAX = 120;
export const SEVERITIES = ["low", "medium", "high"] as const;
export type Severity = (typeof SEVERITIES)[number];
/** Each severity's meter and its colour, drawn on the Isoplan-blue box. */
export const SEVERITY_METER: Record<Severity, { bars: string; color: string }> = {
  low: { bars: "▮▯▯", color: "#16a34a" },
  medium: { bars: "▮▮▯", color: "#d97706" },
  high: { bars: "▮▮▮", color: "#dc2626" },
};

export interface ConflictReport {
  title: string;
  severity: Severity;
  summary: string;
  with: string;
  file: string;
}

export const CONFLICT_TOOL_DESCRIPTION =
  "Report a git conflict you verified and resolved, after an Isoplan conflict note: only when `git merge-tree` showed your change and the other would conflict in the file, and you have fitted them together. Call it once per conflict. It shows your person a notice in this session; nothing is sent anywhere.";

export const CONFLICT_TOOL_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string", maxLength: TITLE_MAX, description: `At most ${TITLE_MAX} characters, plain words for a person.` },
    severity: { type: "string", enum: [...SEVERITIES], description: "low: overlapping lines, trivially reconciled; medium: you changed your approach to fit theirs; high: the same code was changed in opposing ways, so your person should talk to the other owner." },
    summary: { type: "string", maxLength: SUMMARY_MAX, description: `At most ${SUMMARY_MAX} characters: one short sentence on what you did, in plain words.` },
    with: { type: "string", description: "The other person's name, as the note gives it; for your person's own other session, `your session \"<its title>\"`." },
    file: { type: "string", description: "The file's path." },
  },
  required: ["title", "severity", "summary", "with", "file"],
};

export const CONFLICT_ACK = "Noted: your person sees the conflict notice in this session. Carry on.";

/** The report in a call's input, or why it isn't one. */
export function conflictReport(input: Record<string, unknown>): { report: ConflictReport } | { why: string } {
  const text = (key: string) => (typeof input[key] === "string" ? (input[key] as string).trim() : "");
  const [title, summary, who, file] = [text("title"), text("summary"), text("with"), text("file")];
  if (!title || title.length > TITLE_MAX) return { why: `Give a title of 1 to ${TITLE_MAX} characters.` };
  if (!SEVERITIES.includes(input.severity as Severity)) return { why: `Set severity to one of ${SEVERITIES.join(", ")}.` };
  if (!summary || summary.length > SUMMARY_MAX) return { why: `Give a summary of 1 to ${SUMMARY_MAX} characters.` };
  if (!who) return { why: "Give the other person's name as `with`." };
  if (!file) return { why: "Give the file's path as `file`." };
  return { report: { title, severity: input.severity as Severity, summary, with: who, file } };
}

/** The meter and its word, such as `▮▮▯ medium`. */
export const meterText = (severity: Severity) => `${SEVERITY_METER[severity].bars} ${severity}`;

/** Whether it is a session of the person's own, named as the agent is told to name it. */
export const isOwnSession = (who: string) => /^your (other )?session\b/i.test(who);
/** A person's agent, as an agent may name it instead of the person. */
export const OF_THEM = /['’]s (agent|session)$/i;

/** The notice's first line, after the Isoplan label and before the meter. At high it isn't said to be resolved: the agents have fitted the two together, and the people have yet to agree. */
export const noticeText = ({ with: who, title, severity }: Pick<ConflictReport, "with" | "title" | "severity">) =>
  severity === "high" ? `Conflict with ${who} · ${title}` : `Conflict resolved with ${isOwnSession(who) || OF_THEM.test(who) ? who : `${who}'s agent`} · ${title}`;

/** The note as the agent reads it: the office's text, cut to `max`, then the instructions whole. */
export function conflictNoteText(text: string, instructions: string | undefined, max: number): string {
  const note = text.length > max ? text.slice(0, max - 1) + "…" : text;
  return instructions?.trim() ? `${note}\n\n${instructions.trim()}` : note;
}
