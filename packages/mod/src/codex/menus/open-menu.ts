// A menu of Isoplan's that is open in a session, whatever it is about: the settings (settings-menu.ts) or
// the handovers (handover-menu.ts). What works it, with the arrow keys (as-forms.ts) or as a numbered list
// (as-list.ts), knows no more of it than this.

import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";

/** A line the person is asked to type, such as the email of an invite. */
export interface LineToType {
  /** What is typed, as the title over the line Codex has for it. */
  title: string;
  /** For a list, whose line is the prompt itself: where to type it, and what happens then. */
  howTo: string;
  /** What was typed so far, said so; null for nothing. */
  typed: string | null;
}

export interface OpenMenu {
  /** What the person is told as they close it with nothing done. */
  readonly leftText: string;
  /** What it shows now; null once it is closed. */
  screen(): MenuScreen | null;
  /** The line it waits for; null where its screen has choices alone. */
  line(): LineToType | null;
  /** Types the whole line, and says which choice does what the line is for. */
  fill(text: string): MenuItem | undefined;
  /** Whether a pick of this choice only leaves the screen it is on. */
  isWayOut(item: MenuItem): boolean;
  /** Up a level; closed from the top. */
  back(): void;
  close(): void;
  /**
   * Picks a choice, as it was shown. Done once what it does is, which takes a while when an office is
   * asked. Answers what becomes of `prompt` when the pick did something with it, as taking a handover
   * does; null for any other pick.
   */
  pick(item: MenuItem, prompt: PersonsPrompt): Promise<Used | null>;
  /** Whether its last pick asks nothing of an agent at work, which goes on then: one that is ended, or that the person is reminded of later. */
  agentGoesOn?(): boolean;
  /** What the person is to keep of it once it is closed, such as an invite's link: each line once. */
  kept(): string[];
}
