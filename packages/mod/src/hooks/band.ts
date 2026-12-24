// The rows of Isoplan's band above the prompt (isoplan-app#469), from the session's notices: the
// handovers waiting for this session's person, or, while Isoplan hasn't answered yet, that it is
// starting, so the band is never empty only because Isoplan is unknown. A brand-new session in a
// handover's repo, which hasn't had a turn, can take it there: those handovers show one at a time, in
// two rows, the first naming the one shown (with its title and `X/Y`), the second how to open the
// menu. Any other session says where to take them, one line for each person and repo, linking the
// handover's page and naming its title when there is only one. Below them, each handover this person
// made that its receiver rejected, which this session alone was sent, until its person dismisses it:
// OK beside it where a click reaches it, or OK in the menu once no handover waits. All of it sits in
// one box with a round border in Isoplan blue, its first row led by a blue `Isoplan`, so it stands
// out as Isoplan's notice; the text inside keeps the terminal's colour.
//
// The band holds no choices until its person asks: the second row says to press 0 twice, which
// opens the menu in the band itself (Options too, where a click reaches it). The band can't take the
// keyboard ($.ui.focus is refused where the person didn't put it there), and a bare digit in the
// prompt types there, so the menu is driven from the prompt: 0 typed twice into the empty box opens
// it and clears the box, and while it is open the prompt's arrows, Enter and Escape are the menu's
// (← and → step between handovers). Its choices: take the handover shown (only in a fresh session in
// its repo), open its summary in the browser (a link in the band isn't clickable in every terminal, and
// is drawn only where it is: terminal-links.ts), reject it (asked again, No first), be reminded of it later (config.json's choices; a
// pick hides it in every session on this machine until then, the runner's runner/reminders.json),
// dismiss the rejections, or close. Where a click reaches a Button, each choice and ‹ › are Buttons.
//
// What the rows say, the menus and their words are shared with the other coding agents (src/band,
// src/settings/menu); this gives them to the hooks module, with the lines that name Claude Code's own
// button or the band in its words.

import { CLAUDE_CODE_WORDS } from "../agent-words.js";
import { commandWaitsText, officeNotPairedText, settingsOpenedText } from "../settings/menu/text.js";

export * from "../band/handover-menu-text.js";
export * from "../band/handover-rows.js";
export * from "../band/isoplan-blue.js";
export * from "../band/remind-later.js";
export * from "../settings/menu/text.js";

/** What a settings command says as it opens the menu. */
export const SETTINGS_OPENED_TEXT = settingsOpenedText(CLAUDE_CODE_WORDS);
export const notPairedText = (office: string) => officeNotPairedText(CLAUDE_CODE_WORDS, office);
/** What the command says when it waits for the band's offer. */
export const offerCommandText = (repo: string, office: string) => commandWaitsText(CLAUDE_CODE_WORDS, repo, office);
