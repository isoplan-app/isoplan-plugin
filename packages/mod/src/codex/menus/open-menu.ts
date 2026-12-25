// A menu of Isoplan's that is open in a session, whatever it is about: the settings (settings-menu.ts) or
// the handovers (handover-menu.ts). What works it, with the arrow keys (as-forms.ts) or as a numbered list
// (as-list.ts), knows no more of it than this.

import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";

export interface OpenMenu {
  /** What the person is told as they close it with nothing done. */
  readonly leftText: string;
  /** What it shows now; null once it is closed. */
  screen(): MenuScreen | null;
  /** Whether what is typed goes into a field of its. Its first choice then does what the field is for. */
  hasField(): boolean;
  /** The field's whole text. */
  fill(text: string): void;
  /** Up a level; closed from the top. */
  back(): void;
  close(): void;
  /**
   * Picks a choice, as it was shown. Done once what it does is, which takes a while when an office is
   * asked. Answers what becomes of `prompt` when the pick did something with it, as taking a handover
   * does; null for any other pick.
   */
  pick(item: MenuItem, prompt: PersonsPrompt): Promise<Used | null>;
  /** What the person is to keep of it once it is closed, such as an invite's link: each line once. */
  kept(): string[];
}
