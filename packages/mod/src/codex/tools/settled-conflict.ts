// A conflict an agent of the session's settled, as its person hears of it: one line, with the next hook
// that shows them one (Thread.toSay), and the footer's notice in colour.

import type { ConflictReport } from "../../hooks/conflict-notice.js";
import type { Thread } from "../thread/thread.js";

/** One line, whatever the agent wrote. */
const oneLine = (text: string) => text.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();

const isOwn = (who: string) => /^your session\b/i.test(who);
const OF_THEM = /['’]s (agent|session)$/i;
/** Whose change it clashed with: a person's agent, or as the agent was told to say it for a session of the person's own. */
const whose = (who: string) => (isOwn(who) || OF_THEM.test(who) ? who : `${who}'s agent`);

/** At high the two changes pull in opposing ways: the agents have only fitted them together, and the people have yet to agree. */
function toAgreeOn(who: string, title: string, summary: string): string {
  const name = isOwn(who) ? who : who.replace(OF_THEM, "");
  return `Conflict with ${name} · ${title} · high severity: ${isOwn(who) ? "decide which of the two stays" : `talk to ${name} about it`}. ${summary}`;
}

export function resolvedLine({ with: by, title: what, severity, summary }: Pick<ConflictReport, "with" | "title" | "severity" | "summary">): string {
  const [who, title] = [oneLine(by), oneLine(what)];
  return severity === "high" ? toAgreeOn(who, title, oneLine(summary)) : `Conflict resolved with ${whose(who)} · ${title} · ${severity}`;
}

export function settled(thread: Pick<Thread, "shown" | "toSay">, report: ConflictReport): void {
  thread.shown.conflict = report;
  thread.toSay.push(resolvedLine(report));
}
