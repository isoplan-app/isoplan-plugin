// A conflict an agent of the session's settled, as its person hears of it: one line, with the next hook
// that shows them one (Thread.toSay), and the footer's notice in colour.

import type { ConflictReport } from "../../hooks/conflict-notice.js";
import type { Thread } from "../thread/thread.js";

/** One line, whatever the agent wrote. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

/** Whose change it clashed with: a person's agent, or as the agent was told to say it for a session of the person's own. */
const whose = (who: string) => (/^your session\b|['’]s (agent|session)$/i.test(who) ? who : `${who}'s agent`);

export const resolvedLine = ({ with: who, title, severity }: Pick<ConflictReport, "with" | "title" | "severity">): string => `Conflict resolved with ${whose(oneLine(who))} · ${oneLine(title)} · ${severity}`;

export function settled(thread: Pick<Thread, "shown" | "toSay">, report: ConflictReport): void {
  thread.shown.conflict = report;
  thread.toSay.push(resolvedLine(report));
}
