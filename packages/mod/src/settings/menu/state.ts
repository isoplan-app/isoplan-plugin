// Where one session's settings menu stands. Nothing here says who draws it, or holds the key a change needs.

import type { SettingsLook } from "../main.js";
import type { SettingsView } from "./views.js";

export interface SettingsMenuState {
  /** The levels open, the one shown last; null when closed. */
  stack: SettingsView[] | null;
  /** The choice a menu worked with arrows marks. */
  cursor: number;
  /** Null while loading. */
  look: SettingsLook | null;
  /** Which look is the latest: an older one's answer is passed over. */
  looking: number;
  /** The invite's email, or Add repo's typed repo. */
  typed: string;
  said: { text: string; link?: string } | null;
  /** A change is being made, or a typed repo read: no other starts meanwhile. */
  busy: boolean;
}

export const newSettingsMenuState = (): SettingsMenuState => ({ stack: null, cursor: 0, look: null, looking: 0, typed: "", said: null, busy: false });

/** The session goes on as another, or its runner went: the menu closes, with nothing left of what it showed. */
export function forgetSettingsMenu(state: SettingsMenuState): void {
  state.stack = null;
  state.look = null;
  state.said = null;
  state.typed = "";
  state.busy = false;
}
