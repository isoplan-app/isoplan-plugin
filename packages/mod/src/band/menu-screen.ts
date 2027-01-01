// One screen of an Isoplan menu, as data: the settings menu's (settings/menu/views.ts) and the handover
// menu's (handover-menu.ts). Each agent draws it as it can: Claude Code in its band, with ❯ on the
// choice Enter picks; Codex as a pop-up menu, or as a numbered list in its footer (numbered-list.ts).

/** One choice. */
export interface MenuItem {
  label: string;
  /**
   * The change to an office's settings a pick makes, at once and with nothing asked after it, as a
   * question to confirm it by; null when it makes none. In a numbered list, where an agent could type
   * the number, such a pick waits for a code only the person sees; no other pick needs one.
   */
  settingChange: string | null;
}

export interface MenuScreen<Item extends MenuItem = MenuItem> {
  title: string;
  /** What came of the last pick, with an address to copy (an invite's link). */
  said: { text: string; link?: string } | null;
  /** Lines under the title, and an address to open or copy after them. */
  detail: string[];
  link: string | null;
  /** The field being typed into: what is typed so far, and the field as it is drawn. */
  field: { typed: string; text: string } | null;
  /** The choices, the way out of the screen last. */
  items: Item[];
}
