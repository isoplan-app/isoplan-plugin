// What hand-over prints once the office has the handover (isoplan-app#466). The take code always
// goes in when the office sends it, so the sender can pass it on, or take it themselves, however the
// receiver is told: a handover to yourself is told to nobody, and the office's notice names the code
// only when someone has to pass it on. Its page ends it, by its id alone (isoplan-app#469): it opens
// for its receiver alone, signed in, so it is safe in the session's transcript.

export interface HandedOver {
  /** "Handed over", or "Spun off, with its new task,". */
  what: string;
  /** The receiver's name; null for a new session of the sender's own. */
  name: string | null;
  /** The handoff branch, with the repos under the folder when there are any. */
  on: string;
  /** The short name of the repo it is taken in. */
  repo: string;
  page: string;
  /** The take code the handover waits under; null from an office that doesn't send it. */
  code: string | null;
  /** How the office says the receiver is told, or what to pass on to them. */
  notice?: string;
  /** A sentence saying where the invite link to pass on is, or none. */
  passOn?: string;
  /** For a spin-off, a sentence saying this session carries on. */
  carryOn?: string;
}

export function handedOverText({ what, name, on, repo, page, code, notice, passOn, carryOn }: HandedOver): string {
  const take = code && `/isoplan:take ${code}`;
  const offered = "a new Claude Code session there also offers it above the prompt";
  const said = (...sentences: (string | undefined | false)[]) => sentences.filter(Boolean).join(" ");
  if (name === null) {
    const how = take ? `You take it with ${take} in your clone of ${repo}; ${offered}. You can also open ${page}.` : `Take it from a new session in ${repo}, or open ${page}.`;
    return said(`${what} to a new session of yours, on ${on}.`, carryOn, how);
  }
  if (!take) return said(`${what} to ${name}, on ${on}.`, notice ?? `They will see it above the prompt of a new Claude Code session in ${repo}, and on the floor.`, passOn, carryOn, `${name} can take it from a new session in ${repo}, or open ${page}.`);
  // The notice already says where they see it, and names the code when it is theirs to pass on.
  const how = !notice?.includes(take) && `${name} takes it with ${take} in their clone of ${repo}${notice ? "" : `; ${offered}, and the floor shows it`}.`;
  return said(`${what} to ${name}, on ${on}.`, notice, passOn, how, carryOn, `${name} can also open ${page}.`);
}
