// The offer to make a profile (isoplan-app#531, ADR 0013): once on this computer, after its person's
// seventh active day (`profileOfferDays`) counted here since counting started. offer.json holds how it
// stands: `since`, the first day counted; `shownIn`, the one session whose band drew it, which keeps
// it until it is answered; and `ended`, for good, by either choice or by a connected profile.
//
// The sessions' own processes read it (pipe/profile-offer.ts), so it shows with no office and with the
// Isoplan app not running; the floor shows it too, while it hasn't ended (runner/profile-offer-to-the-floor.ts).

import { localDay } from "../usage/day.js";
import { readTotals } from "../usage/files.js";
import type { Day, TotalsFile } from "../usage/types.js";
import { countingStopped } from "./counting.js";
import { profileFiles } from "./folder.js";
import { changing, isThere, readWhole, writeWhole } from "./whole-file.js";

interface OfferFile {
  v: 1;
  since: Day;
  shownIn?: string;
  ended?: true;
}

async function readOffer(folder: string): Promise<OfferFile | null> {
  const o = await readWhole(profileFiles(folder).offer);
  return o?.v === 1 && typeof o.since === "string" ? { v: 1, since: o.since, ...(typeof o.shownIn === "string" && { shownIn: o.shownIn }), ...(o.ended === true && { ended: true as const }) } : null;
}

async function change(folder: string, now: Date, edit: (o: OfferFile) => boolean): Promise<void> {
  const file = profileFiles(folder).offer;
  await changing(file, async () => {
    if (await countingStopped(folder)) return;
    const kept = await readOffer(folder);
    const next = kept ?? { v: 1 as const, since: localDay(now) };
    if (edit(next) || !kept) await writeWhole(file, next);
  });
}

/** This computer counts: its first day is remembered, once. */
export async function startOfferDays(folder: string, now = new Date()): Promise<void> {
  if (!(await readOffer(folder))) await change(folder, now, () => false);
}

/** `session` really drew the offer, so no other session does. */
export const offerShown = (folder: string, session: string, now = new Date()): Promise<void> => change(folder, now, (o) => !o.shownIn && !!(o.shownIn = session));

/** Ends it for good on this computer. */
export async function endOffer(folder: string, now = new Date()): Promise<void> {
  if (!(await readOffer(folder))?.ended) await change(folder, now, (o) => !o.ended && (o.ended = true));
}

export interface Offer {
  /** How many sessions were counted on this computer so far. Never sent anywhere. */
  sessions: number;
  /** The session that drew it, once one has. */
  shownIn: string | null;
}

const activeDays = (totals: TotalsFile, since: Day) => Object.entries(totals.days).filter(([day, d]) => day >= since && Object.values(d.agents).some((a) => a.active > 0)).length;

/** Which session drew the offer, if one has, while nothing has ended it; null once something has. */
export async function offerStands(folder: string): Promise<{ since: Day; shownIn: string | null } | null> {
  const offer = await readOffer(folder);
  if (!offer || offer.ended || (await isThere(profileFiles(folder).account)) || (await countingStopped(folder))) return null;
  return { since: offer.since, shownIn: offer.shownIn ?? null };
}

/** The offer while it is open; null before its day, and once it has ended. */
export async function openOffer(folder: string, days: number): Promise<Offer | null> {
  const offer = await offerStands(folder);
  if (!offer) return null;
  const totals = await readTotals(folder, () => {});
  if (!totals || activeDays(totals, offer.since) < days) return null;
  const sessions = Object.values(totals.days).reduce((n, d) => n + Object.values(d.agents).reduce((m, a) => m + a.started, 0), 0);
  return { sessions, shownIn: offer.shownIn };
}
