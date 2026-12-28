// Tells the session's hooks module of the offer to make a profile (profile/offer.ts, isoplan-app#531)
// and that it ended. Read here from the profile's own files, not from the Isoplan app, so it comes
// with no office on this computer too. A session is offered it until another one has shown it.

import type { DataLayerLine } from "../lines.js";
import { offerStands, openOffer } from "../profile/offer.js";

/** How often it looks before there is an offer, and once this session has it. */
const LOOK_MS = 60000;
const OFFERED_LOOK_MS = 5000;

export interface ProfileOfferWatch {
  /** profileDir(claudeDir). */
  folder: string;
  session: string;
  settings: () => Promise<{ countUsage: boolean; profileOfferDays: number }>;
  /** Where the person's profile page is. */
  url: () => Promise<string>;
  out(line: DataLayerLine): void;
  lookMs?: number;
  offeredLookMs?: number;
}

/** Watches for as long as the process lives; its timers never keep it up. The function returned stops it. */
export function watchProfileOffer({ folder, session, settings, url, out, lookMs = LOOK_MS, offeredLookMs = OFFERED_LOOK_MS }: ProfileOfferWatch): () => void {
  let isOffered = false;
  let stopped = false;
  const mine = (offer: { shownIn: string | null } | null) => offer !== null && (offer.shownIn === null || offer.shownIn === session);
  const look = async () => {
    if (isOffered) {
      if (mine(await offerStands(folder))) return;
      isOffered = false;
      return out({ type: "profile-offer-ended" });
    }
    const { countUsage, profileOfferDays } = await settings();
    const offer = countUsage ? await openOffer(folder, profileOfferDays) : null;
    if (!offer || !mine(offer) || stopped) return;
    out({ type: "profile-offer", sessions: offer.sessions, url: await url() });
    isOffered = true;
  };
  let timer: NodeJS.Timeout;
  const again = (ms: number) => {
    timer = setTimeout(() => void look().catch(() => {}).finally(() => stopped || again(isOffered ? offeredLookMs : lookMs)), ms);
    timer.unref();
  };
  again(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
