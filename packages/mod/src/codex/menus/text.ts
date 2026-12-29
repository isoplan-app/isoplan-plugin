// What Isoplan's menus in Codex say beside the choices themselves, whose words every agent's menus share
// (settings/menu/text.ts, band/handover-menu-text.ts).

import { CODEX_WORDS } from "../../agent-words.js";
import { settingsOpenedText } from "../../settings/menu/text.js";

/** In the footer while the offices are read. */
export const OPENING_TEXT = "Opening settings…";
/** The same, before a handover, for which nobody asked for settings. */
export const CHECKING_REPO_TEXT = "Checking whether an office takes this repo…";
/** As a program asked for the settings, which are the person's alone. */
export const NOT_BY_THE_PERSON_TEXT = `Isoplan's settings weren't opened: your agent or another program asked for them, not you. To open them, type ${CODEX_WORDS.settingsCommand}.`;
/** The arrow keys' title over the choices. */
export const CHOOSE_TITLE = "Choose";

/** Under a numbered list. */
export const TYPE_A_NUMBER_TEXT = "Type a number, then Enter.";
/** The same, where a line can be typed too. */
export const TYPE_OR_NUMBER_TEXT = "Type it, or a number, then Enter.";
/** As the settings open as a numbered list. */
export const LIST_OPENED_TEXT = `${settingsOpenedText(CODEX_WORDS)} ${TYPE_A_NUMBER_TEXT}`;
export const SETTINGS_LEFT_TEXT = "Settings closed.";
export const HANDOVER_LEFT_TEXT = "The handover still waits for you.";
export const noSuchChoiceText = (most: number) => `There is no such choice: type a number from 1 to ${most}.`;

/** What a settings change waits for, where a number alone could be the agent's. The code itself is said once, here or in the footer. */
export const confirmText = ({ question, code }: { question: string; code: string }) => `${question} Type ${code} to confirm, or 0 to leave it.`;
/** That it does, without the code, which is in the footer. */
export const CONFIRM_IN_FOOTER_TEXT = "To confirm, type the code shown in Isoplan's footer under the prompt, or 0 to leave it.";
export const WRONG_CODE_TEXT = "That isn't the code, so nothing was changed.";
export const CODE_RAN_OUT_TEXT = "That code has run out, so nothing was changed. Pick it again for a new one.";
export const NOT_CONFIRMED_TEXT = "Nothing was changed.";

/** Where neither a menu nor the footer can be shown, and who typed can't be told. */
export const NOT_HERE_TEXT = "Isoplan can't show its settings in this session. An admin can change them on the office's Isoplan page.";
/** The settings change needs this session to be known to Isoplan's app. */
export const NOT_READY_TEXT = "Isoplan is still starting on this computer: try again in a moment.";
export const OTHER_WINDOW_TEXT = "This session is open in another window, which has its settings: change them there.";
/** The office may have made it. */
export const NO_ANSWER_TEXT = "The office took too long to answer, so it may have been changed or not. Open the settings again to see.";
export const TOOK_TOO_LONG = "it took too long";

/** As a handover's choices open as a numbered list. */
export const HANDOVER_LIST_TEXT = `The choices are in Isoplan's footer under the prompt. ${TYPE_A_NUMBER_TEXT}`;
/** Once the office says that it no longer waits, which is all the person hears of it. */
export const rejectedText = (what: string, from: string) => `Rejected ${what}. ${from} will be told.`;
/** The office was asked, and hasn't said so yet. */
export const rejectingStillText = (what: string) => `The office hasn't said yet that ${what} is rejected. It goes from Isoplan's footer once it is.`;
export const remindText = (what: string, when: string) => `Isoplan will remind you ${when} of ${what}.`;
export const COULDNT_REJECT_TEXT = "The handover couldn't be rejected: Isoplan on this computer can't be reached. Try again in a moment, or reject it on its page.";
export const COULDNT_REMIND_TEXT = "The handover can't be hidden until later right now: Isoplan on this computer can't be reached. Try again in a moment.";
export const REJECTIONS_DISMISSED_TEXT = "Dismissed.";
export const SUMMARY_OPENED_TEXT = "The handover's summary is open in your browser.";
/** Without the address, which carries the handover's key. */
export const summaryNotOpenedText = (why: string) => `The summary couldn't be opened in your browser (${why}): open the handover from its email or the floor.`;
export const takeWithCommandText = (code: string) => `To take it, type ${CODEX_WORDS.takeCommand(code)} in a new session.`;
/** The repo a handover waited for is in the office now. */
export const TYPE_IT_AGAIN_TEXT = `The repo is in the office now: type ${CODEX_WORDS.handoverCommand} again.`;
