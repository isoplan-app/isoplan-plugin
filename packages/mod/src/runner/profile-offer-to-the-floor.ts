// The profile's offer on the floor (isoplan-app#531, ADR 0013): each office is told that this
// computer's person can be offered a profile, and that the offer has ended, never how many sessions
// they had nor how it ended (ADR 0004). Either choice on the floor comes back and ends it here, so
// the band above a session's prompt drops it too. An office is told only once it has said, on this link,
// that it takes these messages (`profileOffers`): one from before them would write each to its log as
// dropped, with this computer's name.

import { PROTOCOL_VERSION, type ProfileOfferedMessage, type ProfileOfferEndedMessage } from "@isoplan/protocol";
import { endOffer, openOffer } from "../profile/offer.js";

const LOOK_MS = 60000;

export interface ProfileOfferToTheFloor {
  /** The link to the office at `index` has opened: what it takes isn't known yet. */
  linked(index: number): void;
  /** That office says it takes the offer. */
  taken(index: number): void;
  /** The person answered the offer on a floor. */
  endedOnTheFloor(): void;
  stop(): void;
}

export function createProfileOfferToTheFloor({ folder, offices, settings, send, log, lookMs = LOOK_MS }: {
  /** profileDir(claudeDir). */
  folder: string;
  offices: number;
  settings: () => Promise<{ countUsage: boolean; profileOfferDays: number }>;
  /** False when the office's link is down: it is told at its next hello. */
  send: (index: number, message: ProfileOfferedMessage | ProfileOfferEndedMessage) => boolean;
  log: (line: string) => void;
  lookMs?: number;
}): ProfileOfferToTheFloor {
  /** What each office was last told on its link, true while it is offered. */
  const told = Array.from({ length: offices }, () => false);
  const takes = Array.from({ length: offices }, () => false);
  let looks = Promise.resolve();
  const look = () => {
    looks = looks.then(async () => {
      const { countUsage, profileOfferDays } = await settings();
      const open = countUsage && (await openOffer(folder, profileOfferDays)) !== null;
      told.forEach((was, index) => {
        if (takes[index] && was !== open && send(index, { type: open ? "profile-offered" : "profile-offer-ended", v: PROTOCOL_VERSION })) told[index] = open;
      });
    }).catch((err: unknown) => log(`profile: couldn't see to its offer (${(err as NodeJS.ErrnoException)?.code ?? (err as Error)?.name ?? "unknown"})`));
    return looks;
  };
  const timer = setInterval(() => void look(), lookMs);
  timer.unref();
  return {
    linked(index) {
      told[index] = false;
      takes[index] = false;
    },
    taken(index) {
      takes[index] = true;
      void look();
    },
    endedOnTheFloor: () => void endOffer(folder).then(look, () => {}),
    stop: () => clearInterval(timer),
  };
}
