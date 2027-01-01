// The secrets of a session's conflicts (isoplan-app#490): one for each comparison that the two sides' apps
// made (comparison-key.ts), which all the two say after it is sealed and hashed with. A message names the
// exchange it goes by, so what one side sealed in an earlier one still opens.
//
// While two files are only being compared, a secret is in memory alone, for as long as a comparison may take.
// Once lines touch, the two agents have something to agree on, over hours maybe, and the app may start
// again meanwhile: from then on this computer keeps it, until the conflict has ended (kept-conflicts.ts). It
// is never anywhere else.

import type { ComparedInExchange, Comparisons } from "./compare.js";
import type { CannotTell } from "./cant-tell.js";
import type { KeptConflicts, Whose } from "./kept-conflicts.js";

/** An exchange, by its name: the public key of the side that answered. */
export interface Exchange {
  name: string;
  secret: string;
}

export interface ConflictKeys {
  /** The secret of an exchange of this conflict's; null when this app doesn't have it, or not any more. */
  secret(whose: Whose, exchange: string): string | null;
  /** One that was just made. `asks`: the public key of the check that began it. */
  made(whose: Whose, asks: string, exchange: Exchange): void;
  /** The one that the check with the public key `asks` began here, so one that comes twice gets the same answer. */
  begunBy(whose: Whose, asks: string): Exchange | null;
  /** Lines touch, as was found in this exchange: it is kept until the conflict has ended. Done once it is on disk. */
  keep(whose: Whose, exchange: string, waitHours: number): Promise<void>;
  /** The office said something of the conflict: it waits for the two from now on again. */
  heard(whose: Whose): void;
  /** It has ended. */
  forget(whose: Whose): void;
}

/** An office lets go of a comparison after a few minutes. */
const COMPARING_MS = 10 * 60 * 1000;
/** An office says that it left a conflict to the people at once, but not to the second. */
const LATE_MS = 10 * 60 * 1000;
/** Of one conflict: an agent that goes on editing has the two compared time and again. */
const MOST_KEPT = 50;
/** Whatever an office says of itself. */
const MOST_HOURS = 30 * 24;
/** An office says the same thing again every few minutes, which needn't be written each time. */
const HEARD_MS = 60 * 1000;

export function createConflictKeys(kept: KeptConflicts, now = Date.now): ConflictKeys {
  const comparing = new Map<string, Whose & Exchange & { asks: string; at: number }>();
  const isOf = (one: Whose, { server, session, id }: Whose) => one.id === id && one.session === session && one.server === server;
  const find = (whose: Whose, is: (one: Exchange & { asks: string }) => boolean) => {
    for (const [key, one] of comparing) if (now() - one.at >= COMPARING_MS) comparing.delete(key);
    return [...comparing.values()].find((one) => isOf(one, whose) && is(one)) ?? null;
  };
  const until = (waitHours: number) => now() + Math.min(waitHours, MOST_HOURS) * 60 * 60 * 1000 + LATE_MS;
  return {
    secret: (whose, exchange) => (kept.get(whose)?.exchanges.find((e) => e.name === exchange) ?? find(whose, (e) => e.name === exchange))?.secret ?? null,
    made({ server, session, id }, asks, { name, secret }) {
      // Both sides may be sessions of this computer.
      comparing.set(JSON.stringify([server, session, id, name]), { server, session, id, asks, name, secret, at: now() });
    },
    begunBy: (whose, asks) => find(whose, (one) => one.asks === asks),
    keep(whose, exchange, waitHours) {
      const { server, session, id } = whose;
      const found = find(whose, (one) => one.name === exchange);
      return kept.change(whose, (before) => {
        const others = (before?.exchanges ?? []).filter((e) => e.name !== exchange);
        const one = found ?? before?.exchanges.find((e) => e.name === exchange);
        return { ...before, server, session, id, waitHours, until: until(waitHours), exchanges: [...others, ...(one ? [{ name: one.name, secret: one.secret }] : [])].slice(-MOST_KEPT) };
      });
    },
    heard(whose) {
      const one = kept.get(whose);
      if (one && until(one.waitHours) - one.until >= HEARD_MS) void kept.change(whose, () => ({ ...one, until: until(one.waitHours) }));
    },
    forget(whose) {
      for (const [key, one] of comparing) if (isOf(one, whose)) comparing.delete(key);
      void kept.change(whose, () => null);
    },
  };
}

const NO_KEY: CannotTell = { result: "cannot-tell", why: "this app doesn't have the conflict's key any more" };
const NOTHING: ComparedInExchange = { secretFor: async () => null, numbers: async () => NO_KEY, compare: async () => NO_KEY, marked: async () => NO_KEY, linesNow: async () => NO_KEY, holds: async () => NO_KEY };

/** The work on a file in one exchange of a conflict's; without its secret, nothing can be told. */
export const inExchange = ({ comparisons, keys }: { comparisons: Comparisons; keys: Pick<ConflictKeys, "secret"> }, whose: Whose, exchange: string): ComparedInExchange => {
  const secret = keys.secret(whose, exchange);
  return secret === null ? NOTHING : comparisons.under(secret);
};
