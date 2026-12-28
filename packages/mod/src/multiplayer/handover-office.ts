// Whether /isoplan:handover may hand a session over in an office (isoplan-app#530). Its brief is written
// from the conversation, so it goes where the conversation may go: once a colleague joined the session, or
// for a colleague's own, to the office of that multiplayer session alone (office-of-session.ts). That office
// itself refuses a colleague's session; another one can't know it is one. The command runs beside the
// runner, so it reads the runner's records and writes nothing.

import { colleagueSessionsPath, createColleagueSessions } from "./colleague-sessions.js";
import { createOfficeOfSession } from "./office-of-session.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";

/** Why `session` (its bare id) isn't handed over in `office`, or null when it may be. `offices`: every one this computer reports to. */
export async function whyNotHandedOver(session: string, office: { server: string; label: string }, offices: readonly { server: string; label: string }[], claudeDir: string): Promise<string | null> {
  const beside = { onlyReads: true, log: () => {} } as const;
  const colleagues = createColleagueSessions({ file: colleagueSessionsPath(claudeDir), ...beside });
  const owners = createOwnerSessions({ file: ownerSessionsPath(claudeDir), ...beside });
  await Promise.all([colleagues.load(), owners.load()]);
  if (createOfficeOfSession({ colleagues, owners, offices: offices.length }).mayAsk(session, office.server) !== "no") return null;
  const looksAt = colleagues.get(session);
  if (looksAt) return `This session holds ${looksAt.owner}'s conversation, so it can't be handed over.`;
  const joined = owners.servers(session);
  if (!joined) return `Isoplan can't tell now whether a colleague joined this session in another office, so it isn't handed over in ${office.label}. Try again in a moment. If that doesn't help, restart the Isoplan app and try once more.`;
  const theirs = joined.length === 1 ? offices.find((o) => o.server === joined[0]) : undefined;
  return `A colleague joined this session in ${theirs ? `the office ${theirs.label}` : "another office"}, so what was said in it goes to no other: it can't be handed over in ${office.label}.${theirs ? ` It can be in ${theirs.label}: use --office "${theirs.label}".` : ""}`;
}
