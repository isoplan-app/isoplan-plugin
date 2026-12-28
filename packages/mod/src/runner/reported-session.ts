// Whether the runner answers an office's request for a session: only for one it would report there
// itself, whichever coding agent it runs in (isoplan-app#489). The answerer has said by then that the
// session is on this machine (its lead).

import { parseSessionId, type Source } from "@isoplan/protocol/session-id";
import type { Lead } from "./answerer.js";
import { askableMs } from "./lifecycle.js";

/**
 * The session `session` names, by its source and bare id; null for an agent's id, a source unknown
 * here, or an id that isn't a plain name: it goes into file names and command lines.
 */
export function namedSession(session: string): { source: Source; id: string } | null {
  const named = parseSessionId(session);
  return named && !named.lead && /^\w[\w-]*$/.test(named.id) ? { source: named.source, id: named.id } : null;
}

export interface ReportedSessionOptions {
  /** The runner holds the session (its bare id) off: no office wants its project, or git can't place its folder (reporting.ts). */
  heldOff(id: string): boolean;
  /** One of Isoplan's own sessions, an expert's or an employee's trunk, which isn't reported at all. */
  isIsoplans(id: string): boolean;
  /** Whether the office may have what a Claude Code session says, once it is or was in a multiplayer session, and however long ago it was active (multiplayer/office-of-session.ts). */
  mayAsk(id: string): "no" | "any time" | "while recent";
  /** Until when the session is askable for a handover made from it, or null for none (session-sharing.ts). */
  askableUntil(id: string, askableDays: number): number | null;
  config(): Promise<{ lightsOffHours: number; idleMinutes: number; handoverAskableDays: number }>;
  /** Whether the office takes the repo `cwd` is in (#91), as a session there would report it. */
  isTaken(cwd: string): Promise<boolean>;
  now?: () => number;
}

/** Whether the session, with its lead as the answerer gave it, is one the runner reports to the office. */
export async function isReportedSession(session: string, lead: Pick<Lead, "cwd" | "lastActive">, o: ReportedSessionOptions): Promise<boolean> {
  const named = namedSession(session);
  if (!named || o.heldOff(named.id) || o.isIsoplans(named.id)) return false;
  const { source, id } = named;
  // Only Claude Code's sessions take part in a multiplayer session: a damaged record of those says nothing about another agent's.
  const mayAsk = source === "claude-code" ? o.mayAsk(id) : "while recent";
  if (mayAsk === "no") return false;
  const config = await o.config();
  const now = (o.now ?? Date.now)();
  // Inside the askable window; and one that handed work over stays askable while its handover is open, and handoverAskableDays after it is taken (isoplan-app#466).
  const handedOver = o.askableUntil(id, config.handoverAskableDays);
  if (mayAsk !== "any time" && now - lead.lastActive > askableMs(config) && !(handedOver !== null && now < handedOver)) return false;
  return o.isTaken(lead.cwd);
}
