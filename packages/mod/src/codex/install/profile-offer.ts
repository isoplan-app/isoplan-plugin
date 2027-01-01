// The offer to make a profile (profile/offer.ts, isoplan-app#531) to someone who uses Codex and has no office. With an
// office the floor offers it, whichever agent they use. With none Isoplan has nothing in Codex to show it in, no
// hooks and no footer, so it comes with the answer that says no office is connected, for as long as it stands.

import { profileOfferText } from "../../band/profile-offer-text.js";
import { profileDir } from "../../profile/folder.js";
import { openOffer } from "../../profile/offer.js";
import { isAccountsOrigin } from "../../profile/origin.js";
import type { CodexParts } from "../parts.js";

/** What to say of it, "" when there is no offer. */
export async function profileOffer({ claudeDir, config }: Pick<CodexParts, "claudeDir" | "config">): Promise<string> {
  const { countUsage, profileOfferDays, accounts } = await config();
  if (!countUsage || !isAccountsOrigin(accounts)) return "";
  const offer = await openOffer(profileDir(claudeDir), profileOfferDays).catch(() => null);
  return offer ? `${profileOfferText(offer.sessions)} It is at ${new URL(accounts).origin}/profile.` : "";
}
