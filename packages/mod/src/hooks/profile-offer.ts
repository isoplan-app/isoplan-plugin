// The offer to make a profile (isoplan-app#531, ADR 0013), in the band above the prompt: one line
// with how many sessions this computer has counted, and two choices, "Your profile", which opens the
// person's profile page in their browser, and "Not now". Once ever on this computer, and either
// choice ends it for good (profile/offer.ts). register.ts hands this its `profile-offer` lines, which
// the session's pipe's end sends with an office or with none, and draws it where it draws the rest.
//
// - It gives way to everything: a handover, a rejection, the settings menu, a survey, and a turn in
//   progress. So it shows only over an empty band while the agent waits for its person.
// - Only once it has stayed drawn for SHOWN_MS is this computer told it was shown, by
//   dist/profile-offer.js; a session that never drew it leaves it for the next one.
// - The choices are Buttons where a click reaches them; on the terminal, 0 typed twice into the empty
//   prompt opens them, and the arrows, Enter and Escape are theirs, as for the handover menu.

import type { ProfileOfferLine } from "../lines.js";
import { ARMED_HINT, DOUBLE_TAP_MS, NOT_NOW_LABEL, OPTIONS_HINT, PROFILE_LABEL, profileKeys, profileNotOpenedText, profileOfferText } from "./band.js";
import type { Host, PromptEditInput } from "./host.js";

const SHOWN_MS = 1000;

let offer: ProfileOfferLine | null = null;
let isDrawn = false; // the band's last draw had it
let isShown = false; // this computer was told so
let settling: { cancel(): void } | null = null; // the wait until it counts as shown
let cursor: number | null = null; // the choice ❯ marks, while its menu is open
let zeroAt: number | null = null;
let zeroArmed: { cancel(): void } | null = null;

const redrawProfileOffer = ($: Host) => {
  try {
    $.ui.invalidate!("ui.render"); // throws when the host has no invalidate
  } catch {
    // Drawn again at its next draw.
  }
};
const message = (err: unknown) => String((err as Error)?.message ?? err);

export function profileOfferCame($: Host, line: ProfileOfferLine): void {
  offer = line;
  redrawProfileOffer($);
}

/** It ended elsewhere (another session, the floor, a profile connected), or the session's id changed. */
export function profileOfferGone($: Host): void {
  if (!offer) return;
  forgetProfileOffer();
  redrawProfileOffer($);
}

function forgetProfileOffer(): void {
  offer = null;
  isDrawn = isShown = false;
  settling?.cancel();
  zeroArmed?.cancel();
  settling = zeroArmed = null;
  cursor = zeroAt = null;
}

/** A turn started or ended: the band is drawn again, without it or with it. */
export function profileOfferTurn($: Host): void {
  if (offer) redrawProfileOffer($);
}

export interface ProfileOfferDrawn {
  text: string;
  /** In place of the choices, on the terminal, until 0 is typed twice. */
  hint: string;
  keys: string;
  items: { label: string; pick(): void }[];
  /** The choice marked, while the menu is open; null for the line alone. */
  cursor: number | null;
}

/** What the band draws of it, `canShow` while nothing else needs the band; null for nothing. */
export function profileOfferDrawn($: Host, canShow: boolean): ProfileOfferDrawn | null {
  isDrawn = canShow && offer !== null;
  if (!isDrawn) {
    settling?.cancel();
    settling = null;
    cursor = null;
    return null;
  }
  if (!isShown && !settling)
    settling = $.clock.after(SHOWN_MS, () => {
      settling = null;
      if (!isDrawn || isShown) return;
      isShown = true;
      void tellOfProfileOffer($, "shown");
    });
  return { text: profileOfferText(offer!.sessions), hint: zeroArmed ? ARMED_HINT : OPTIONS_HINT, keys: profileKeys, items: [{ label: PROFILE_LABEL, pick: () => pickProfileOffer($, true) }, { label: NOT_NOW_LABEL, pick: () => pickProfileOffer($, false) }], cursor };
}

/** An edit of the prompt box while it is drawn: the box as the hook leaves it, or null to let the edit go on. */
export async function profileOfferEdit($: Host, e: PromptEditInput): Promise<{ text: string; cursor: number } | null> {
  if (!isDrawn) return null;
  if (cursor !== null) {
    // Typing closes the menu, and goes in as typed.
    if (e.inputText) (cursor = null), redrawProfileOffer($);
    return null;
  }
  if (e.text === "" && e.inputText === "00") return openProfileOfferMenu($);
  const now = await $.clock.now();
  if (e.text === "" && e.inputText === "0") {
    zeroAt = now;
    zeroArmed?.cancel();
    zeroArmed = $.clock.after(DOUBLE_TAP_MS, () => {
      zeroArmed = null;
      zeroAt = null;
      redrawProfileOffer($);
    });
    redrawProfileOffer($);
  } else if (e.text === "0" && e.inputText === "0" && e.start === 1 && e.end === 1 && zeroAt !== null && now - zeroAt <= DOUBLE_TAP_MS) return openProfileOfferMenu($);
  return null;
}

function openProfileOfferMenu($: Host): { text: string; cursor: number } {
  zeroArmed?.cancel();
  zeroArmed = null;
  zeroAt = null;
  cursor = 0;
  redrawProfileOffer($);
  return { text: "", cursor: 0 };
}

/** A key at the prompt: whether its open menu took it. */
export function profileOfferKey($: Host, key: string): boolean {
  if (!isDrawn || cursor === null) return false;
  if (key === "up" || key === "down") cursor = 1 - cursor;
  else if (key === "return") pickProfileOffer($, cursor === 0);
  else if (key === "escape") cursor = null;
  else return false;
  redrawProfileOffer($);
  return true;
}

function pickProfileOffer($: Host, wantsIt: boolean): void {
  if (!offer) return;
  const { url } = offer;
  forgetProfileOffer();
  redrawProfileOffer($);
  void tellOfProfileOffer($, "ended");
  if (wantsIt) void openProfilePage($, url);
}

const profileOfferScript = ($: Host, name: string) => $.plugin.root.replace(/\\/g, "/") + `/dist/${name}.js`;

async function tellOfProfileOffer($: Host, what: "shown" | "ended"): Promise<void> {
  try {
    const r = await $.process.run(["node", profileOfferScript($, "profile-offer"), what, "--session", await $.session.id()], { timeoutMs: 30000 });
    if (r.exitCode !== 0) throw new Error(r.stderr.trim() || `exit code ${r.exitCode}`);
  } catch (err) {
    $.ui.log(`isoplan: couldn't record that the profile's offer was ${what}: ${message(err)}`, { to: "debug" });
  }
}

async function openProfilePage($: Host, url: string): Promise<void> {
  let why: string | null;
  try {
    const r = await $.process.run(["node", profileOfferScript($, "open-url"), url], { timeoutMs: 30000 });
    why = r.exitCode === 0 ? null : r.stdout.trim() || `exit code ${r.exitCode}`;
  } catch (err) {
    why = message(err);
  }
  if (why !== null) $.ui.log(profileNotOpenedText(why, url));
}
