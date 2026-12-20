// The settings menu in the band above the prompt (isoplan-app#513, #514, #516), and the offer to add
// a repo the office doesn't take before an Isoplan command runs in it (#515). The hooks module
// (register.ts) opens it from /isoplan:settings, /isoplan:menu, /isoplan:people and /isoplan:repos,
// draws what `settingsDrawn` gives in the band as it draws the handover menu, and passes it the
// prompt's keys while it is open: ↑/↓ choose, Enter picks, ← or Back go up a level, Esc closes.
//
// What it shows comes from dist/settings.js (settings/main.ts): each office on this computer, the
// person's role there, and an admin's repos and people. A change runs dist/settings.js too, with the
// key the runner gave this session's hooks module (a `settings-key` line), on stdin: the runner makes
// a change only with that key (pipe/server.ts), so only a pick here, by the person's own keys, ever
// changes an office's settings; the same script run by the agent can list, never change.
//
// Inviting someone takes their email typed while the menu is open: the typing goes into the menu's
// own field, never the prompt box, and Enter makes the link, shown to copy as the floor shows it,
// and put in the transcript.

import { NOT_CONNECTED_SENTENCE } from "../connect/not-connected.js";
import type { ChangeDone, SettingsChange, SettingsPerson } from "../settings/office.js";
import { TOO_OLD_TEXT } from "../settings/office.js";
import type { SettingsLook } from "../settings/main.js";
import {
  ADD_LABEL,
  addRepoLabel,
  addToLabel,
  askAdminText,
  BACK_LABEL,
  CLOSE_LABEL,
  CONFIRM_REMOVE_LABEL,
  CONFIRM_REVOKE_LABEL,
  INVITE_HINT,
  INVITE_LABEL,
  INVITE_TITLE,
  KEEP_PERSON_LABEL,
  KEEP_REPO_LABEL,
  LOADING_TEXT,
  MAKE_LINK_LABEL,
  needsAdminText,
  NEW_LINK_LABEL,
  NO_EMAIL_TEXT,
  NO_REPOS_TEXT,
  NOT_NOW_LABEL,
  notPairedText,
  OFFER_DETAIL,
  offerCommandText,
  offerQuestion,
  PEOPLE_LABEL,
  personRow,
  REMOVE_PERSON_LABEL,
  removePersonQuestion,
  removeRepoLabel,
  removeRepoQuestion,
  repoRow,
  REPOS_LABEL,
  REVOKE_LABEL,
  revokeQuestion,
  SAVING_TEXT,
  sectionLabel,
  SETTINGS_TITLE,
  settingsKeys,
  unreachableText,
} from "./band.js";
import type { Host } from "./host.js";

type Server = SettingsLook["offices"][number];
type AdminLook = Extract<Server["look"], { admin: true }>;
/** A command to run again once the repo it waits for is added. */
type Waiting = { command: string; args: string };

type View =
  | { view: "home" }
  | { view: "repos"; server: string }
  | { view: "repo"; server: string; office: string; project: string }
  | { view: "people"; server: string }
  | { view: "person"; server: string; email: string }
  | { view: "invite"; server: string }
  | { view: "confirm"; server: string; change: SettingsChange; question: string; yes: string; no: string }
  | { view: "offer"; server: string; projects: string[]; then: Waiting | null };

/** One choice of the menu: its label, and what a pick does. */
export interface SettingsItem {
  label: string;
  pick(): void;
}

/** What the band draws while the menu is open. */
export interface SettingsDrawn {
  title: string;
  /** Dim lines under the title. */
  detail: string[];
  /** The email typed so far, in the invite view. */
  typing: string | null;
  /** What came of the last change, and an invite's link. */
  said: string | null;
  link: string | null;
  items: SettingsItem[];
  cursor: number;
  keys: string;
}

let key: string | null = null; // the runner's key for this session's changes
let stack: View[] | null = null; // the levels open, the one shown last; null when closed
let cursor = 0;
let look: SettingsLook | null = null; // null while loading
let looking = 0; // which look is the latest: an older one's answer is passed over
let typed = ""; // the invite view's email
let said: { text: string; link?: string } | null = null;
let busy = false;

const settingsScript = ($: Host) => $.plugin.root.replace(/\\/g, "/") + "/dist/settings.js";
const message = (err: unknown) => String((err && (err as Error).message) || err);

function redraw($: Host): void {
  try {
    $.ui.invalidate!("ui.render"); // throws when the host has no invalidate
  } catch {
    // Drawn again at its next draw.
  }
}

/** The key from the runner's `settings-key` line, for this session's changes. */
export function settingsKeyCame(k: string): void {
  key = k;
}

/** A new session id, or the runner gone: the menu closes and the key goes with the registration. */
export function settingsForgotten(): void {
  key = null;
  stack = null;
  look = null;
  said = null;
  typed = "";
  busy = false;
}

export const settingsOpen = () => stack !== null;

/** Opens the menu at home, or at a section of the first office where the person is an admin. */
export function openSettings($: Host, section: "home" | "repos" | "people" = "home"): void {
  stack = [{ view: "home" }];
  cursor = 0;
  said = null;
  typed = "";
  void reload($).then(() => {
    if (section === "home" || stack?.length !== 1) return;
    const server = look?.offices.find((o) => o.look.state === "ok" && o.look.admin && (section === "repos" || o.look.people));
    if (server) go($, { view: section, server: server.server });
  });
  redraw($);
}

export function closeSettings($: Host): void {
  stack = null;
  redraw($);
}

// Reads the offices again, from dist/settings.js.
async function reload($: Host): Promise<SettingsLook | null> {
  const mine = ++looking;
  look = null;
  redraw($);
  const read = await readLook($).catch(() => null);
  if (mine !== looking) return read;
  look = read ?? { offices: [], projects: [], workspace: false };
  if (!read) said = { text: "Couldn't read the office's settings: try again in a moment." };
  redraw($);
  return read;
}

async function readLook($: Host): Promise<SettingsLook | null> {
  const cwd = await $.session.cwd();
  const r = await $.process.run(["node", settingsScript($), "--session", await $.session.id(), "--cwd", cwd], { cwd, stdin: "", timeoutMs: 60000 });
  if (r.exitCode !== 0) return null;
  return JSON.parse(r.stdout) as SettingsLook;
}

function go($: Host, view: View): void {
  if (!stack) return;
  stack = [...stack, view];
  cursor = 0;
  said = view.view === "offer" ? null : said;
  redraw($);
}

function back($: Host): void {
  if (!stack) return;
  if (stack.length <= 1) return closeSettings($);
  stack = stack.slice(0, -1);
  cursor = 0;
  redraw($);
}

const serverOf = (server: string) => look?.offices.find((o) => o.server === server);
const adminLook = (server: string): AdminLook | null => {
  const s = serverOf(server)?.look;
  return s?.state === "ok" && s.admin ? s : null;
};
const projectIds = () => (look?.projects ?? []).map((p) => p.id.toLowerCase());
/** A repo's id as the list shows it: its owner and name for one with a remote, else its folder's name. */
const repoLabel = (id: string) => (id.startsWith("local:") ? id.split("/").at(-1)! : id.split("/").slice(-2).join("/"));

// A change from a pick: through the runner, with this session's key. Done, the menu shows what came of it, then `after`.
async function change($: Host, server: string, what: SettingsChange, after: (done: ChangeDone) => void): Promise<void> {
  if (busy) return;
  busy = true;
  said = { text: SAVING_TEXT };
  redraw($);
  let done: ChangeDone;
  try {
    const cwd = await $.session.cwd();
    const r = await $.process.run(["node", settingsScript($), "--session", await $.session.id(), "--cwd", cwd], { cwd, stdin: JSON.stringify({ server, key: key ?? "", change: what }), timeoutMs: 60000 });
    done = JSON.parse(r.stdout) as ChangeDone;
  } catch (err) {
    done = { text: `The change couldn't be made (${message(err)}).`, failed: true };
  }
  busy = false;
  said = { text: done.text, ...(done.link && { link: done.link }) };
  if (done.link) $.ui.log(`Isoplan: ${done.text} ${done.link}`);
  if (!done.failed) await reload($);
  after(done);
  redraw($);
}

/** What the band draws for the menu as it stands; null when closed. */
export function settingsDrawn($: Host): SettingsDrawn | null {
  if (!stack) return null;
  const view = stack.at(-1)!;
  const shown = (title: string, detail: string[], items: SettingsItem[], typing: string | null = null): SettingsDrawn => {
    const all = [...items, stack!.length > 1 ? { label: BACK_LABEL, pick: () => back($) } : { label: CLOSE_LABEL, pick: () => closeSettings($) }];
    return { title, detail, typing, said: said?.text ?? null, link: said?.link ?? null, items: all, cursor: Math.min(cursor, all.length - 1), keys: settingsKeys(stack!.length > 1) };
  };
  if (!look) return shown(view.view === "offer" ? offerTitle(view) : SETTINGS_TITLE, [LOADING_TEXT], []);
  const several = look.offices.length > 1;
  switch (view.view) {
    case "home": {
      if (!look.offices.length) return shown(SETTINGS_TITLE, [NOT_CONNECTED_SENTENCE], []);
      const detail: string[] = [];
      const items: SettingsItem[] = [];
      for (const s of look.offices) {
        const l = s.look;
        if (l.state !== "ok") detail.push(l.state === "not-paired" ? notPairedText(s.label) : l.state === "unreachable" ? unreachableText(s.label) : several ? `${s.label}: ${TOO_OLD_TEXT}` : TOO_OLD_TEXT);
        else if (!l.admin) detail.push(needsAdminText(s.label, l.admins, several));
        else {
          items.push({ label: sectionLabel(REPOS_LABEL, s.label, several), pick: () => go($, { view: "repos", server: s.server }) });
          if (l.people) items.push({ label: sectionLabel(PEOPLE_LABEL, s.label, several), pick: () => go($, { view: "people", server: s.server }) });
        }
      }
      return shown(SETTINGS_TITLE, detail, items);
    }
    case "repos": {
      const l = adminLook(view.server);
      if (!l) return shown(REPOS_LABEL, [], []);
      const here = projectIds();
      const severalOffices = l.offices.length > 1;
      const items: SettingsItem[] = l.offices.flatMap((o) =>
        o.repos.map((r) => ({ label: repoRow(repoLabel(r), o.name, here.includes(r.toLowerCase()), severalOffices), pick: () => go($, { view: "repo", server: view.server, office: o.id, project: r }) })),
      );
      const held = new Set(l.offices.flatMap((o) => o.repos.map((r) => r.toLowerCase())));
      for (const p of look.projects.filter((p) => !held.has(p.id.toLowerCase()))) {
        for (const o of l.offices) items.push({ label: addRepoLabel(repoLabel(p.id), o.name, severalOffices), pick: () => void change($, view.server, { op: "add-repo", project: p.id, office: o.id }, () => {}) });
      }
      return shown(sectionLabel(REPOS_LABEL, serverOf(view.server)!.label, several), items.length ? [] : [NO_REPOS_TEXT], items);
    }
    case "repo": {
      const office = adminLook(view.server)?.offices.find((o) => o.id === view.office);
      if (!office || !office.repos.includes(view.project)) return shown(REPOS_LABEL, [], []);
      const name = repoLabel(view.project);
      const remove: View = { view: "confirm", server: view.server, change: { op: "remove-repo", project: view.project, office: office.id }, question: removeRepoQuestion(name, office.name), yes: CONFIRM_REMOVE_LABEL, no: KEEP_REPO_LABEL };
      return shown(`${name} · ${office.name}`, [], [{ label: removeRepoLabel(office.name), pick: () => go($, remove) }]);
    }
    case "people": {
      const l = adminLook(view.server);
      const people = l?.people ?? [];
      const items: SettingsItem[] = [
        { label: INVITE_LABEL, pick: () => ((typed = ""), go($, { view: "invite", server: view.server })) },
        ...people.map((p) => ({ label: personRow(p), pick: () => go($, { view: "person", server: view.server, email: p.email }) })),
      ];
      return shown(sectionLabel(PEOPLE_LABEL, serverOf(view.server)!.label, several), [], items);
    }
    case "person": {
      const p = adminLook(view.server)?.people?.find((x) => x.email === view.email);
      if (!p) return shown(PEOPLE_LABEL, [], []);
      return shown(p.name ? `${p.name} · ${p.email}` : p.email, [`${p.role} · ${p.state}`], personItems($, view.server, p));
    }
    case "invite":
      return shown(INVITE_TITLE, [INVITE_HINT], [{ label: MAKE_LINK_LABEL, pick: () => invite($, view.server) }], typed);
    case "confirm":
      // No first, so Enter at once changes nothing.
      return shown(view.question, [], [
        { label: view.no, pick: () => back($) },
        { label: view.yes, pick: () => void change($, view.server, view.change, (done) => done.failed || upTwo($)) },
      ]);
    case "offer": {
      const l = adminLook(view.server);
      const offices = l?.offices ?? [];
      const items = view.projects.flatMap((project) =>
        offices.map((o) => ({
          label: view.projects.length > 1 ? addRepoLabel(repoLabel(project), o.name, true) : offices.length > 1 ? addToLabel(o.name) : ADD_LABEL,
          pick: () =>
            void change($, view.server, { op: "add-repo", project, office: o.id }, (done) => {
              if (done.failed) return;
              closeSettings($);
              if (view.then) void rerun($, view.then);
            }),
        })),
      );
      return { ...shown(offerTitle(view), [OFFER_DETAIL], items), items: [...items, { label: NOT_NOW_LABEL, pick: () => closeSettings($) }] };
    }
  }
}

// Done, a confirmed change goes back past the repo or person it was about, to its list.
function upTwo($: Host): void {
  back($);
  back($);
}

function personItems($: Host, server: string, p: SettingsPerson): SettingsItem[] {
  const who = p.name ?? p.email;
  const items: SettingsItem[] = [];
  if (p.state !== "joined") items.push({ label: NEW_LINK_LABEL, pick: () => void change($, server, { op: "invite", email: p.email }, () => {}) });
  if (p.state !== "revoked")
    items.push({ label: REVOKE_LABEL, pick: () => go($, { view: "confirm", server, change: { op: "revoke", email: p.email }, question: revokeQuestion(who), yes: CONFIRM_REVOKE_LABEL, no: KEEP_PERSON_LABEL }) });
  items.push({ label: REMOVE_PERSON_LABEL, pick: () => go($, { view: "confirm", server, change: { op: "remove-person", email: p.email }, question: removePersonQuestion(who), yes: CONFIRM_REMOVE_LABEL, no: KEEP_PERSON_LABEL }) });
  return items;
}

function invite($: Host, server: string): void {
  const email = typed.trim();
  if (!email) {
    said = { text: NO_EMAIL_TEXT };
    return redraw($);
  }
  void change($, server, { op: "invite", email }, (done) => {
    if (!done.failed) typed = "";
  });
}

function offerTitle(view: Extract<View, { view: "offer" }>): string {
  const offices = adminLook(view.server)?.offices ?? [];
  return offerQuestion(view.projects.map(repoLabel).join(", "), offices.length === 1 ? offices[0]!.name : (serverOf(view.server)?.label ?? "the office"));
}

// The command that waited for the repo, run again now it is in the office.
async function rerun($: Host, then: Waiting): Promise<void> {
  try {
    await $.command!.run!({ command: then.command, args: then.args });
  } catch (err) {
    $.ui.log(`Isoplan: the repo is in the office now; run /${then.command} again (${message(err)}).`);
  }
}

/** A key at the prompt while the menu is open: whether the menu took it. */
export function settingsKey($: Host, k: string): boolean {
  const drawn = settingsDrawn($);
  if (!drawn || !stack) return false;
  const n = drawn.items.length;
  const inviting = stack.at(-1)!.view === "invite";
  if (k === "up" || k === "down") cursor = (drawn.cursor + (k === "up" ? n - 1 : 1)) % n;
  else if (k === "return") drawn.items[drawn.cursor]!.pick();
  else if (k === "escape") stack = null;
  else if (k === "left") back($);
  else if (inviting && (k === "backspace" || k === "delete")) typed = typed.slice(0, -1);
  else return false;
  redraw($);
  return true;
}

/**
 * An edit of the prompt box while the menu is open: in the invite view, what was typed or pasted goes
 * into the email, and the box stays empty; anywhere else, typing closes the menu and goes in as typed.
 * The box as the hook leaves it, or null to let the edit go on.
 */
export function settingsEdit($: Host, e: { inputText: string }): { text: string; cursor: number } | null {
  if (!stack || !e.inputText) return null;
  if (stack.at(-1)!.view !== "invite") {
    closeSettings($);
    return null;
  }
  typed = (typed + e.inputText).replace(/\s+/g, "").slice(0, 254);
  redraw($);
  return { text: "", cursor: 0 };
}

/**
 * Before an Isoplan command that needs the office to take this repo (#515): when no office on this
 * computer takes it, an admin is offered to add it in the band, and the command runs again once it
 * is; a member is told whom to ask. The command's own answer in either case; null to let it run, as
 * it does when the offices take the repo, or can't say.
 */
export async function offerBeforeCommand($: Host, command: string, args: string): Promise<{ text: string } | null> {
  const read = await readLook($).catch(() => null);
  if (!read || !read.offices.length || !read.projects.length) return null;
  const known = read.offices.filter((o) => o.look.state === "ok" && o.takes !== undefined);
  if (known.length !== read.offices.length || known.some((o) => o.takes)) return null;
  const project = read.projects[0]!.id;
  const admin = known.find((o) => o.look.state === "ok" && o.look.admin && o.look.offices.length);
  if (!admin) return { text: askAdminText(repoLabel(project), known.flatMap((o) => (o.look.state === "ok" ? o.look.admins : []))) };
  look = read;
  stack = [{ view: "offer", server: admin.server, projects: read.projects.map((p) => p.id), then: { command, args } }];
  cursor = 0;
  said = null;
  redraw($);
  const offices = (admin.look as AdminLook).offices;
  return { text: offerCommandText(repoLabel(project), offices.length === 1 ? offices[0]!.name : admin.label) };
}
