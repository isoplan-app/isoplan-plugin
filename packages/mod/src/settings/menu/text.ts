// The words of the settings menu (views.ts), the same in every agent but where they name the agent's own
// button or the place its menu is, which come from its words (agent-words.ts).

import type { AgentWords } from "../../agent-words.js";

export const SETTINGS_TITLE = "Settings";
/** An office in the menu's list, marked with the person's role there, or why there is none. */
export const officeRow = (office: string, mark: "admin" | "member" | "not-paired" | "unreachable" | "too-old") =>
  `${office} · ${{ admin: "admin", member: "member", "not-paired": "not connected", unreachable: "can't reach", "too-old": "needs updating" }[mark]}`;
export const ADD_REPO_LABEL = "Add repo";
export const ADD_REPO_TITLE = "Add a repo to which office?";
export const ADD_OFFICE_LABEL = "Add office…";
export const ADD_OFFICE_TITLE = "Add office";
export const ADD_OFFICE_TEXT = "Make a new office here, then connect this computer to it:";
export const SIGN_UP_URL = "https://accounts.isoplan.app/start";
/** With no office on this computer (isoplan-app#526): each opens its page in the browser, only on a pick. */
export const START_OFFICE_LABEL = "Start an office";
export const CONNECT_FROM_OFFICE_LABEL = "Connect from my office";
export const OPENED_TEXT = "Opened in your browser.";
export const notOpenedText = (why: string) => `Couldn't open your browser (${why}). Open this link instead:`;
export const addToTitle = (office: string) => `Add a repo to ${office}`;
export const thisRepoLabel = (repo: string) => `This repo (${repo})`;
export const TYPE_REPO_LABEL = "Type a repo…";
export const TYPE_REPO_HINT = "Type its git remote URL, or host/owner/repo, then Enter.";
export const repoField = (typed: string) => `Repo: ${typed}▏`;
export const CHECK_REPO_LABEL = "Check repo";
export const NO_REPO_TEXT = "Type a repo first.";
export const CHECKING_TEXT = "Checking…";
export const CANCEL_LABEL = "Cancel";
/** What a settings command says as it opens the menu. */
export const settingsOpenedText = (words: AgentWords) => `Settings are open ${words.menuPlace}.`;
export const REPOS_LABEL = "Repos";
export const PEOPLE_LABEL = "People";
export const LOADING_TEXT = "Loading…";
export const SAVING_TEXT = "Saving…";
/** A section's label, with its office's when the computer has more than one. */
export const sectionLabel = (section: string, office: string, several: boolean) => (several ? `${section} · ${office}` : section);
/** A member's line: settings are an admin's. */
export const needsAdminText = (office: string, admins: readonly string[], several: boolean) =>
  `${several ? `${office}: c` : "C"}hanging settings needs an admin${admins.length ? `: ask ${admins.join(" or ")}` : ""}.`;
export const officeNotPairedText = (words: AgentWords, office: string) => `This computer isn't connected to ${office}: press ${words.connectButton} on the floor.`;
export const unreachableText = (office: string) => `Couldn't reach ${office}: try again in a moment.`;
/** A repo in the Repos list, with its office, and whether it is this session's. */
export const repoRow = (repo: string, office: string, here: boolean, severalOffices: boolean) => `${repo}${severalOffices ? ` · ${office}` : ""}${here ? " (this repo)" : ""}`;
export const addRepoLabel = (repo: string, office: string, severalOffices: boolean) => (severalOffices ? `Add ${repo} to ${office}` : `Add ${repo}`);
export const NO_REPOS_TEXT = "No repos yet.";
export const removeRepoLabel = (office: string) => `Remove from ${office}`;
export const removeRepoQuestion = (repo: string, office: string) => `Take ${repo} out of ${office}? What the office kept of it goes too.`;
export const KEEP_REPO_LABEL = "No, keep it";
export const CONFIRM_REMOVE_LABEL = "Yes, remove";
/** A person in the People list. */
export const personRow = (p: { email: string; name: string | null; role: string; state: string }) => `${p.name ?? p.email} · ${p.role} · ${p.state}`;
export const INVITE_LABEL = "Invite someone";
export const INVITE_TITLE = "Invite by email";
export const INVITE_HINT = "Type their email, then Enter.";
export const emailField = (typed: string) => `Email: ${typed}▏`;
export const MAKE_LINK_LABEL = "Make invite link";
export const NEW_LINK_LABEL = "New invite link";
export const REVOKE_LABEL = "Revoke";
export const REMOVE_PERSON_LABEL = "Remove";
export const revokeQuestion = (who: string) => `Revoke ${who}? They can't sign in until a new invite link is used.`;
export const removePersonQuestion = (who: string) => `Remove ${who} from the office?`;
export const CONFIRM_REVOKE_LABEL = "Yes, revoke";
export const KEEP_PERSON_LABEL = "No, keep them";
/** Asked only where a pick has to be confirmed (menu-screen.ts's settingChange). */
export const inviteQuestion = (email: string) => `Make an invite link for ${email}?`;
export const NO_EMAIL_TEXT = "Type an email first.";
/** The offer to add a repo the office doesn't take (isoplan-app#515). */
export const offerQuestion = (repo: string, office: string) => `Add ${repo} to ${office}?`;
export const OFFER_DETAIL = "Nothing of this repo reaches the office until it's added.";
export const ADD_LABEL = "Add";
export const addToLabel = (office: string) => `Add to ${office}`;
export const NOT_NOW_LABEL = "Not now";
/** What the command says when it waits for the menu's offer. */
export const commandWaitsText = (words: AgentWords, repo: string, office: string) => `${repo} isn't in ${office} yet: add it ${words.menuPlace}.`;
/** What the command says to a member in a repo the office doesn't take. */
export const askAdminText = (repo: string, admins: readonly string[]) => `${repo} isn't in the office yet: ask ${admins.length ? admins.join(" or ") : "an admin"} to add it.`;
/** The settings menu's keys, on Claude Code's terminal. */
export const settingsKeys = (back: boolean) => `↑/↓ choose · Enter select${back ? " · ← back" : ""} · Esc close`;
/** What a pick whose script couldn't run says. */
export const changeFailedText = (why: string) => `The change couldn't be made (${why}).`;
export const repoFailedText = (why: string) => `The repo couldn't be read (${why}).`;
export const REPO_NOT_READ_TEXT = "The repo couldn't be read: try again.";
export const NOT_LOADED_TEXT = "Couldn't read the office's settings: try again in a moment.";
