// The settings menu's screens, as data (isoplan-app#513, #514, #515, #516): each view's title, lines,
// field and choices, from what the offices said and where the person is in the menu. The same in every
// agent, so its band, its pop-up menu and its numbered list show one menu. A choice says what a pick of
// it does, down to the very change it makes, and menu.ts does it.
//
// The top level lists each office this computer is connected to, marked with the person's role there;
// in an office an admin has Repos and People. Repos' Add repo lists the offices again, then Add
// office…, which shows the sign-up link to open and nothing more. In an office the person is an admin
// of, Add repo offers this repo, then a repo typed as the invite's email is: read as a checkout's
// remote is (settings/typed-repo.ts), then confirmed before it is added. With no office on this
// computer it says how to get one, and Start an office and Connect from my office each open their page
// in the browser on a pick (isoplan-app#526).

import type { AgentWords } from "../../agent-words.js";
import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import { notConnectedSentence, START_URL } from "../../connect/not-connected.js";
import type { SettingsLook } from "../main.js";
import { tooOldText, type OfficeLook, type SettingsChange, type SettingsPerson } from "../office.js";
import type { WaitingCommand } from "./ports.js";
import type { SettingsMenuState } from "./state.js";
import {
  ADD_LABEL,
  ADD_OFFICE_LABEL,
  ADD_OFFICE_TEXT,
  ADD_OFFICE_TITLE,
  ADD_REPO_LABEL,
  ADD_REPO_TITLE,
  addRepoLabel,
  addToLabel,
  addToTitle,
  CHECK_REPO_LABEL,
  CONFIRM_REMOVE_LABEL,
  CONFIRM_REVOKE_LABEL,
  CONNECT_FROM_OFFICE_LABEL,
  emailField,
  INVITE_HINT,
  INVITE_LABEL,
  INVITE_TITLE,
  inviteQuestion,
  KEEP_PERSON_LABEL,
  KEEP_REPO_LABEL,
  LOADING_TEXT,
  MAKE_LINK_LABEL,
  needsAdminText,
  NEW_LINK_LABEL,
  NO_EMAIL_TEXT,
  NO_REPOS_TEXT,
  NOT_NOW_LABEL,
  OFFER_DETAIL,
  offerQuestion,
  officeNotPairedText,
  officeRow,
  PEOPLE_LABEL,
  personRow,
  REMOVE_PERSON_LABEL,
  removePersonQuestion,
  removeRepoLabel,
  removeRepoQuestion,
  repoField,
  repoRow,
  REPOS_LABEL,
  REVOKE_LABEL,
  revokeQuestion,
  sectionLabel,
  SETTINGS_TITLE,
  SIGN_UP_URL,
  START_OFFICE_LABEL,
  thisRepoLabel,
  TYPE_REPO_HINT,
  TYPE_REPO_LABEL,
  unreachableText,
} from "./text.js";
import { BACK_LABEL, CLOSE_LABEL } from "../../band/handover-menu-text.js";

/** One level of the menu. */
export type SettingsView =
  | { view: "home" }
  | { view: "office"; server: string }
  | { view: "repos"; server: string }
  | { view: "add-repo" }
  | { view: "add-to"; server: string; office: string }
  | { view: "type-repo"; server: string; office: string }
  | { view: "add-office" }
  | { view: "repo"; server: string; office: string; project: string }
  | { view: "people"; server: string }
  | { view: "person"; server: string; email: string }
  | { view: "invite"; server: string }
  | { view: "confirm"; server: string; change: SettingsChange; question: string; yes: string; no: string; yesFirst?: true }
  | { view: "offer"; server: string; projects: string[]; then: WaitingCommand };

/** What a pick does. */
export type SettingsAction =
  /** Opens a level; `clear` empties the field first. */
  | { do: "go"; to: SettingsView; clear?: true }
  | { do: "back" }
  | { do: "close" }
  | { do: "say"; text: string }
  | { do: "open-page"; url: string }
  /** Reads the repo typed so far, then asks whether to add it. */
  | { do: "check-repo"; server: string; office: string; officeName: string }
  /** Changes the office's settings. `then`, once it went: nothing more, back past what it was about to its list, the field emptied, or the menu closed and the command that waited run again. */
  | { do: "change"; server: string; change: SettingsChange; then: "stay" | "to-list" | "empty-field" | WaitingCommand };

export interface SettingsMenuItem extends MenuItem {
  does: SettingsAction;
}

export type SettingsScreen = MenuScreen<SettingsMenuItem>;

type AdminLook = Extract<OfficeLook, { admin: true }>;

type ChangeAction = Extract<SettingsAction, { do: "change" }>;

const item = (label: string, does: Exclude<SettingsAction, ChangeAction>): SettingsMenuItem => ({ label, does, settingChange: null });
/** A choice whose pick changes a setting at once. `question` says the whole change, for an agent that has it confirmed. */
const changing = (label: string, question: string, does: Omit<ChangeAction, "do">): SettingsMenuItem => ({ label, does: { do: "change", ...does }, settingChange: question });
const go = (label: string, to: SettingsView) => item(label, { do: "go", to });

/** An admin's look at `server`, or null for anyone else, or one that couldn't be read. */
export function adminLook(look: SettingsLook | null, server: string): AdminLook | null {
  const s = look?.offices.find((o) => o.server === server)?.look;
  return s?.state === "ok" && s.admin ? s : null;
}

/** A repo's id as the list shows it: its owner and name for one with a remote, else its folder's name. */
export const repoLabel = (id: string) => (id.startsWith("local:") ? id.split("/").at(-1)! : id.split("/").slice(-2).join("/"));

/** The screen of the menu as it stands; null when closed. */
export function settingsScreen(state: Pick<SettingsMenuState, "stack" | "look" | "typed" | "said">, words: AgentWords): SettingsScreen | null {
  const { stack, look, typed, said } = state;
  if (!stack) return null;
  const view = stack.at(-1)!;
  const wayOut = stack.length > 1 ? item(BACK_LABEL, { do: "back" }) : item(CLOSE_LABEL, { do: "close" });
  const shown = (title: string, detail: string[], items: SettingsMenuItem[], field: string | null = null): SettingsScreen => ({
    title,
    said,
    detail,
    link: null,
    field: field === null ? null : { typed, text: field },
    items: [...items, wayOut],
  });
  if (!look) return shown(view.view === "offer" ? offerTitle(look, view) : SETTINGS_TITLE, [LOADING_TEXT], []);
  const several = look.offices.length > 1;
  const labelOf = (server: string) => look.offices.find((o) => o.server === server)?.label ?? "the office";
  switch (view.view) {
    case "home": {
      if (!look.offices.length)
        return shown(SETTINGS_TITLE, [notConnectedSentence(words.connectButton)], [
          item(START_OFFICE_LABEL, { do: "open-page", url: START_URL }),
          item(CONNECT_FROM_OFFICE_LABEL, { do: "open-page", url: words.connectGuideUrl }),
        ]);
      return shown(SETTINGS_TITLE, [], look.offices.map((s) => go(officeRow(s.label, markOf(s.look)), { view: "office", server: s.server })));
    }
    case "office": {
      const s = look.offices.find((o) => o.server === view.server);
      if (!s) return shown(SETTINGS_TITLE, [], []);
      const l = s.look;
      if (l.state !== "ok") return shown(s.label, [l.state === "not-paired" ? officeNotPairedText(words, s.label) : l.state === "unreachable" ? unreachableText(s.label) : tooOldText(s.server)], []);
      if (!l.admin) return shown(s.label, [needsAdminText(s.label, l.admins, false)], []);
      return shown(s.label, [], [go(REPOS_LABEL, { view: "repos", server: s.server }), ...(l.people ? [go(PEOPLE_LABEL, { view: "people", server: s.server })] : [])]);
    }
    case "repos": {
      const l = adminLook(look, view.server);
      if (!l) return shown(REPOS_LABEL, [], []);
      const here = look.projects.map((p) => p.id.toLowerCase());
      const repos = l.offices.flatMap((o) => o.repos.map((r) => go(repoRow(repoLabel(r), o.name, here.includes(r.toLowerCase()), l.offices.length > 1), { view: "repo", server: view.server, office: o.id, project: r })));
      return shown(sectionLabel(REPOS_LABEL, labelOf(view.server), several), repos.length ? [] : [NO_REPOS_TEXT], [...repos, go(ADD_REPO_LABEL, { view: "add-repo" })]);
    }
    case "add-repo": {
      // Each office of each server: an admin's to add to, a member's or one out of reach to say why not.
      const offices = look.offices.flatMap((s) => {
        const l = s.look;
        if (l.state !== "ok" || !l.admin) return [go(officeRow(s.label, markOf(l)), { view: "office", server: s.server })];
        return l.offices.map((o) => go(officeRow(l.offices.length > 1 ? `${o.name} (${s.label})` : s.label, "admin"), { view: "add-to", server: s.server, office: o.id }));
      });
      return shown(ADD_REPO_TITLE, [], [...offices, go(ADD_OFFICE_LABEL, { view: "add-office" })]);
    }
    case "add-office":
      return { ...shown(ADD_OFFICE_TITLE, [ADD_OFFICE_TEXT], []), link: SIGN_UP_URL };
    case "add-to": {
      const office = adminLook(look, view.server)?.offices.find((o) => o.id === view.office);
      if (!office) return shown(ADD_REPO_TITLE, [], []);
      const held = new Set(office.repos.map((r) => r.toLowerCase()));
      const here = (look.inRepo ? look.projects : [])
        .filter((p) => !held.has(p.id.toLowerCase()))
        .map((p) => changing(thisRepoLabel(repoLabel(p.id)), offerQuestion(p.id, office.name), { server: view.server, change: { op: "add-repo", project: p.id, office: office.id }, then: "stay" }));
      return shown(addToTitle(office.name), [], [...here, item(TYPE_REPO_LABEL, { do: "go", to: { view: "type-repo", server: view.server, office: office.id }, clear: true })]);
    }
    case "type-repo": {
      const office = adminLook(look, view.server)?.offices.find((o) => o.id === view.office);
      const check = item(CHECK_REPO_LABEL, { do: "check-repo", server: view.server, office: view.office, officeName: office?.name ?? "the office" });
      return shown(addToTitle(office?.name ?? labelOf(view.server)), [TYPE_REPO_HINT], [check], repoField(typed));
    }
    case "repo": {
      const office = adminLook(look, view.server)?.offices.find((o) => o.id === view.office);
      if (!office || !office.repos.includes(view.project)) return shown(REPOS_LABEL, [], []);
      const name = repoLabel(view.project);
      const remove: SettingsView = { view: "confirm", server: view.server, change: { op: "remove-repo", project: view.project, office: office.id }, question: removeRepoQuestion(name, office.name), yes: CONFIRM_REMOVE_LABEL, no: KEEP_REPO_LABEL };
      return shown(`${name} · ${office.name}`, [], [go(removeRepoLabel(office.name), remove)]);
    }
    case "people": {
      const people = adminLook(look, view.server)?.people ?? [];
      return shown(sectionLabel(PEOPLE_LABEL, labelOf(view.server), several), [], [
        item(INVITE_LABEL, { do: "go", to: { view: "invite", server: view.server }, clear: true }),
        ...people.map((p) => go(personRow(p), { view: "person", server: view.server, email: p.email })),
      ]);
    }
    case "person": {
      const p = adminLook(look, view.server)?.people?.find((x) => x.email === view.email);
      if (!p) return shown(PEOPLE_LABEL, [], []);
      return shown(p.name ? `${p.name} · ${p.email}` : p.email, [`${p.role} · ${p.state}`], personItems(view.server, p));
    }
    case "invite": {
      const email = typed.trim();
      const invite = email
        ? changing(MAKE_LINK_LABEL, inviteQuestion(email), { server: view.server, change: { op: "invite", email }, then: "empty-field" })
        : item(MAKE_LINK_LABEL, { do: "say", text: NO_EMAIL_TEXT });
      return shown(INVITE_TITLE, [INVITE_HINT], [invite], emailField(typed));
    }
    case "confirm": {
      // No first, so Enter at once changes nothing; an add, which takes nothing away, has Add first.
      const no = item(view.no, { do: "back" });
      const yes = changing(view.yes, view.question, { server: view.server, change: view.change, then: "to-list" });
      return shown(view.question, [], view.yesFirst ? [yes, no] : [no, yes]);
    }
    case "offer": {
      const offices = adminLook(look, view.server)?.offices ?? [];
      const items = view.projects.flatMap((project) =>
        offices.map((o) =>
          changing(view.projects.length > 1 ? addRepoLabel(repoLabel(project), o.name, true) : offices.length > 1 ? addToLabel(o.name) : ADD_LABEL, offerQuestion(project, o.name), {
            server: view.server,
            change: { op: "add-repo", project, office: o.id },
            then: view.then,
          }),
        ),
      );
      return { ...shown(offerTitle(look, view), [OFFER_DETAIL], []), items: [...items, item(NOT_NOW_LABEL, { do: "close" })] };
    }
  }
}

function personItems(server: string, p: SettingsPerson): SettingsMenuItem[] {
  const who = p.name ?? p.email;
  const asked = (op: "revoke" | "remove-person", question: string, yes: string): SettingsView => ({ view: "confirm", server, change: { op, email: p.email }, question, yes, no: KEEP_PERSON_LABEL });
  return [
    ...(p.state !== "joined" ? [changing(NEW_LINK_LABEL, inviteQuestion(p.email), { server, change: { op: "invite", email: p.email }, then: "stay" })] : []),
    ...(p.state !== "revoked" ? [go(REVOKE_LABEL, asked("revoke", revokeQuestion(who), CONFIRM_REVOKE_LABEL))] : []),
    go(REMOVE_PERSON_LABEL, asked("remove-person", removePersonQuestion(who), CONFIRM_REMOVE_LABEL)),
  ];
}

// An office's mark in the lists: the person's role there, or why there is none.
const markOf = (l: OfficeLook) => (l.state !== "ok" ? l.state : l.admin ? "admin" : "member");

function offerTitle(look: SettingsLook | null, view: Extract<SettingsView, { view: "offer" }>): string {
  const offices = adminLook(look, view.server)?.offices ?? [];
  return offerQuestion(view.projects.map(repoLabel).join(", "), offices.length === 1 ? offices[0]!.name : (look?.offices.find((o) => o.server === view.server)?.label ?? "the office"));
}
