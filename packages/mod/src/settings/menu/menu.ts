// The settings menu (isoplan-app#513), whichever agent draws it: which level is open, and what each
// pick does through its ports. One for each session, so one session's picks never act for another.
// What it shows is views.ts's, from the state; a pick is the choice as it was shown, so the change made
// is the one the person read, whatever the offices said meanwhile.

import type { AgentWords } from "../../agent-words.js";
import type { ChangeDone, SettingsChange } from "../office.js";
import type { SettingsMenuPorts, WaitingCommand } from "./ports.js";
import { newSettingsMenuState, type SettingsMenuState } from "./state.js";
import {
  ADD_LABEL,
  askAdminText,
  CANCEL_LABEL,
  changeFailedText,
  CHECKING_TEXT,
  commandWaitsText,
  NO_REPO_TEXT,
  NOT_LOADED_TEXT,
  notOpenedText,
  offerQuestion,
  OPENED_TEXT,
  REPO_NOT_READ_TEXT,
  repoFailedText,
  SAVING_TEXT,
} from "./text.js";
import { adminLook, repoLabel, settingsScreen, type SettingsAction, type SettingsMenuItem, type SettingsScreen, type SettingsView } from "./views.js";

/** The most characters the field takes. */
const FIELD_MAX = 254;

export interface SettingsMenu {
  isOpen(): boolean;
  /** Null when closed. */
  screen(): SettingsScreen | null;
  /** The choice a menu worked with arrows marks, by its place on the screen. */
  cursor(): number;
  /** Whether Back leads to a level above, rather than closing. */
  hasBack(): boolean;
  /** Whether typing goes into a field of the menu's. */
  hasField(): boolean;
  /** Opens it at its list of offices, or at a section of the first office where the person is an admin. Done once the offices were read. */
  open(section?: "home" | "repos" | "people"): Promise<void>;
  close(): void;
  /** Up a level; closed from the top. */
  back(): void;
  /** Up (-1) or down (1) the choices, round from either end. */
  move(by: number): void;
  /** The field's whole text, spaces dropped. */
  fill(text: string): void;
  /** Picks a choice as it was shown. Done once what it does is, its change made included. */
  pick(item: SettingsMenuItem): Promise<void>;
  /**
   * Before an Isoplan command that needs the office to take this repo (#515): when no office on this
   * computer takes it, an admin is offered to add it, and the command runs again once it is; a member
   * is told whom to ask. The command's own answer in either case; null to let it run, as it does when
   * the offices take the repo, or can't say.
   */
  offerBefore(command: WaitingCommand): Promise<string | null>;
}

const message = (err: unknown) => String((err && (err as Error).message) || err);

/** The menu over `state`, which outlives it: a caller whose ports are good for one event makes it anew for each. */
export function createSettingsMenu(ports: SettingsMenuPorts, words: AgentWords, state: SettingsMenuState = newSettingsMenuState()): SettingsMenu {
  const screen = () => settingsScreen(state, words);
  const cursorIn = (shown: SettingsScreen | null) => Math.min(state.cursor, (shown?.items.length ?? 1) - 1);

  // Reads the offices again.
  async function reload(): Promise<void> {
    const mine = ++state.looking;
    state.look = null;
    ports.redraw();
    const read = await ports.look().catch(() => null);
    if (mine !== state.looking) return;
    state.look = read ?? { offices: [], projects: [], workspace: false, inRepo: false };
    if (!read) state.said = { text: NOT_LOADED_TEXT };
    ports.redraw();
  }

  function go(view: SettingsView): void {
    if (!state.stack) return;
    state.stack = [...state.stack, view];
    state.cursor = 0;
    ports.redraw();
  }

  function close(): void {
    state.stack = null;
    ports.redraw();
  }

  function back(): void {
    if (!state.stack) return;
    if (state.stack.length <= 1) return close();
    state.stack = state.stack.slice(0, -1);
    state.cursor = 0;
    ports.redraw();
  }

  function say(said: SettingsMenuState["said"]): void {
    state.said = said;
    ports.redraw();
  }

  // Through the runner. Done, the menu shows what came of it, then `then`.
  async function change(server: string, what: SettingsChange, then: Extract<SettingsAction, { do: "change" }>["then"]): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    say({ text: SAVING_TEXT });
    const done = await ports.change(server, what).catch((err): ChangeDone => ({ text: changeFailedText(message(err)), failed: true }));
    state.busy = false;
    state.said = { text: done.text, ...(done.link && { link: done.link }) };
    if (done.link) ports.say(`${done.text} ${done.link}`);
    if (done.failed) return ports.redraw();
    await reload();
    if (then === "to-list") {
      // Past the repo or person it was about, to its list; an added typed repo, to Add repo's choices.
      back();
      back();
    } else if (then === "empty-field") state.typed = "";
    else if (then !== "stay") {
      close();
      await ports.rerun(then);
    }
    ports.redraw();
  }

  // A typed repo is confirmed before it is added; one that names no repo is said, and the field stays.
  async function checkRepo({ server, office, officeName }: Extract<SettingsAction, { do: "check-repo" }>): Promise<void> {
    if (state.busy) return;
    if (!state.typed.trim()) return say({ text: NO_REPO_TEXT });
    state.busy = true;
    say({ text: CHECKING_TEXT });
    const read = await ports.typedRepo(state.typed).catch((err): Awaited<ReturnType<SettingsMenuPorts["typedRepo"]>> => ({ error: repoFailedText(message(err)) }));
    state.busy = false;
    if (!read.project) return say({ text: read.error ?? REPO_NOT_READ_TEXT });
    state.said = null;
    go({ view: "confirm", server, change: { op: "add-repo", project: read.project.id, office }, question: offerQuestion(read.project.id, officeName), yes: ADD_LABEL, no: CANCEL_LABEL, yesFirst: true });
  }

  // A page that couldn't open is shown to copy instead.
  async function openPage(url: string): Promise<void> {
    const why = await ports.openPage(url).catch(message);
    say(why === null ? { text: OPENED_TEXT } : { text: notOpenedText(why), link: url });
  }

  async function pick({ does }: SettingsMenuItem): Promise<void> {
    switch (does.do) {
      case "go":
        if (does.clear) state.typed = "";
        return go(does.to);
      case "back":
        return back();
      case "close":
        return close();
      case "say":
        return say({ text: does.text });
      case "open-page":
        return openPage(does.url);
      case "check-repo":
        return checkRepo(does);
      case "change":
        return change(does.server, does.change, does.then);
    }
  }

  return {
    isOpen: () => state.stack !== null,
    screen,
    cursor: () => cursorIn(screen()),
    hasBack: () => (state.stack?.length ?? 0) > 1,
    // By the level, not the screen: while the offices are read again the field isn't drawn, and typing still goes into it.
    hasField: () => ["invite", "type-repo"].includes(state.stack?.at(-1)?.view ?? ""),
    close,
    back,
    pick,
    open(section = "home") {
      state.stack = [{ view: "home" }];
      state.cursor = 0;
      state.said = null;
      state.typed = "";
      const opened = reload().then(() => {
        if (section === "home" || state.stack?.length !== 1) return;
        const server = state.look?.offices.find((o) => o.look.state === "ok" && o.look.admin && (section === "repos" || o.look.people));
        if (!server) return;
        go({ view: "office", server: server.server });
        go({ view: section, server: server.server });
      });
      ports.redraw();
      return opened;
    },
    move(by) {
      const shown = screen();
      if (!shown) return;
      const n = shown.items.length;
      state.cursor = (cursorIn(shown) + by + n) % n;
      ports.redraw();
    },
    fill(text) {
      state.typed = text.replace(/\s+/g, "").slice(0, FIELD_MAX);
      ports.redraw();
    },
    async offerBefore(command) {
      const read = await ports.look().catch(() => null);
      if (!read || !read.offices.length || !read.projects.length) return null;
      const known = read.offices.filter((o) => o.look.state === "ok" && o.takes !== undefined);
      if (known.length !== read.offices.length || known.some((o) => o.takes)) return null;
      const project = repoLabel(read.projects[0]!.id);
      const admin = known.find((o) => adminLook(read, o.server)?.offices.length);
      if (!admin) return askAdminText(project, known.flatMap((o) => (o.look.state === "ok" ? o.look.admins : [])));
      state.look = read;
      state.stack = [{ view: "offer", server: admin.server, projects: read.projects.map((p) => p.id), then: command }];
      state.cursor = 0;
      state.said = null;
      ports.redraw();
      const { offices } = adminLook(read, admin.server)!;
      return commandWaitsText(words, project, offices.length === 1 ? offices[0]!.name : admin.label);
    },
  };
}
