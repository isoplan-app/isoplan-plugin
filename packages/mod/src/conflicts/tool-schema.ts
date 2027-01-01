// The tool an agent settles a conflict with (isoplan-app#490), as every coding agent lists it. Its lines
// aren't among its arguments: Isoplan reads them from the agent's own file, so none can be mistyped.

import { SEVERITIES } from "../hooks/conflict-notice.js";

/** The tool's own name; Claude Code lists it as `mcp__<plugin>__agree_on_conflict`. */
export const AGREE_TOOL = "agree_on_conflict";

export const OUTCOMES = ["propose", "agree", "leave-to-people"] as const;
export type AgreeOutcome = (typeof OUTCOMES)[number];

// The contract's limits (@isoplan/protocol conflict-between-agents.ts), written out since this module takes only its types into Claude Code; a test holds them to it.
export const LIMITS = { title: 40, summary: 120, why: 1500 } as const;

export const AGREE_TOOL_DESCRIPTION = [
  "Settle a git conflict between your change to a file and another agent's, after an Isoplan note that the two conflict. Isoplan reads the lines from your own file, so change that first, and never write the lines in the call.",
  "- propose: your file now has lines that keep both changes; they go to the other agent. Give title, severity, summary and why.",
  "- agree: the other agent proposed lines, and your file now has exactly those. Give only the file.",
  "- leave-to-people: no lines can keep both, your person chose the lines you would have to give up, or you can't tell what the other change is for. Leave your file as it is, and give a title and a summary of what there is to decide.",
  "Your person and theirs read the title and the summary: never a password or a key. Isoplan tells them how it ends; until then it isn't settled, so don't say that it is.",
].join("\n");

/** What conflict_resolved answers about a file that is settled with agree_on_conflict: its people are told once both agents agree. */
export const notReported = (file: string) => `Not reported: Isoplan is settling the conflict in ${file} between you and the other agent. Call ${AGREE_TOOL} for it, as the note says; your person is told once both agree.`;

const text = (description: string, maxLength: number) => ({ type: "string", description, maxLength });

export const AGREE_TOOL_SCHEMA = {
  type: "object",
  properties: {
    outcome: { type: "string", enum: [...OUTCOMES], description: "What you say about the conflict." },
    file: { type: "string", description: "The file's path, as the Isoplan note names it." },
    title: text(`At most ${LIMITS.title} characters, plain words for a person, such as "Cart rounding".`, LIMITS.title),
    severity: { type: "string", enum: [...SEVERITIES], description: "low: overlapping lines, easy to fit together; medium: you changed your approach to fit theirs; high: the lines keep both, but Isoplan asks both people to check them together." },
    summary: text(`At most ${LIMITS.summary} characters: one short sentence for the people on both sides, in plain words, on what the lines do now, or what there is to decide.`, LIMITS.summary),
    why: text("For the other agent, in a few sentences: what you kept of its change, and why the lines are as they are.", LIMITS.why),
  },
  required: ["outcome", "file"],
};
