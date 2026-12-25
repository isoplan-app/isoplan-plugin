import { expect, test } from "vitest";
import { CLAUDE_CODE_WORDS, CODEX_WORDS } from "../../agent-words.js";
import type { SettingsLook } from "../main.js";
import type { ChangeDone, SettingsChange } from "../office.js";
import { createSettingsMenu, type SettingsMenu } from "./menu.js";
import type { SettingsMenuPorts, WaitingCommand } from "./ports.js";
import type { SettingsMenuItem } from "./views.js";

const HERE = "github.com/team/app";
const TYPED = "github.com/team/api";

const ACME: SettingsLook["offices"][number] = {
  server: "wss://acme.example/data-layer",
  label: "acme",
  takes: null,
  look: {
    state: "ok",
    admin: true,
    admins: ["Ada"],
    offices: [{ id: "team", name: "Team", repos: ["github.com/team/site"] }],
    people: [
      { email: "ada@team.com", name: "Ada", role: "admin", state: "joined" },
      { email: "kim@team.com", name: null, role: "member", state: "invited" },
      { email: "sam@team.com", name: "Sam", role: "member", state: "revoked" },
    ],
  },
};
const MEMBERS: SettingsLook["offices"][number] = { server: "wss://other.example/data-layer", label: "other", takes: null, look: { state: "ok", admin: false, admins: ["Lee"] } };
const lookOf = (...offices: SettingsLook["offices"]): SettingsLook => ({ offices, projects: [{ id: HERE, name: "app" }], workspace: false, inRepo: true });

/** A menu whose ports answer at once, and what it had them do. */
function menuOver(look: SettingsLook | null, answer: (change: SettingsChange) => Promise<ChangeDone> = async () => ({ text: "Done." }), words = CLAUDE_CODE_WORDS) {
  const changes: { server: string; change: SettingsChange }[] = [];
  const reran: WaitingCommand[] = [];
  const said: string[] = [];
  const opened: string[] = [];
  const ports: SettingsMenuPorts = {
    look: async () => structuredClone(look),
    change: (server, change) => (changes.push({ server, change }), answer(change)),
    typedRepo: async (text) => (text === TYPED ? { project: { id: TYPED } } : { error: "That isn't a repo." }),
    openPage: async (url) => (opened.push(url), null),
    redraw: () => {},
    say: (text) => said.push(text),
    rerun: async (command) => void reran.push(command),
  };
  return { menu: createSettingsMenu(ports, words), changes, reran, said, opened };
}

const labelled = (menu: SettingsMenu, label: string): SettingsMenuItem => {
  const item = menu.screen()!.items.find((i) => i.label === label);
  if (!item) throw new Error(`no ${label} in: ${menu.screen()!.items.map((i) => i.label).join(", ")}`);
  return item;
};
const picks = async (menu: SettingsMenu, ...labels: string[]) => {
  for (const label of labels) await menu.pick(labelled(menu, label));
};

// Every screen that picks, and what is typed, lead to, each reached afresh by its own path.
async function everyPick(start: () => Promise<ReturnType<typeof menuOver>>, seen: (run: ReturnType<typeof menuOver>, item: SettingsMenuItem) => void) {
  type Step = { pick: number } | { type: string };
  const visited = new Set<string>();
  const paths: Step[][] = [[]];
  while (paths.length) {
    const path = paths.shift()!;
    const arrive = async () => {
      const run = await start();
      for (const step of path) {
        if ("type" in step) run.menu.fill(step.type);
        else await run.menu.pick(run.menu.screen()!.items[step.pick]!);
      }
      return run;
    };
    const screen = (await arrive()).menu.screen();
    if (!screen || visited.has(JSON.stringify(screen))) continue;
    visited.add(JSON.stringify(screen));
    if (screen.field && !screen.field.typed) for (const type of [TYPED, "kim@team.com"]) paths.push([...path, { type }]);
    for (const i of screen.items.keys()) {
      const run = await arrive();
      const item = run.menu.screen()!.items[i]!;
      run.changes.length = 0;
      await run.menu.pick(item);
      seen(run, item);
      paths.push([...path, { pick: i }]);
    }
  }
  return visited.size;
}

test("on every screen, a pick changes an office's settings exactly when its choice says so, and makes the very change it holds", async () => {
  const ops = new Set<string>();
  const check = (run: ReturnType<typeof menuOver>, item: SettingsMenuItem) => {
    const { does, label, settingChange } = item;
    expect(run.changes, label).toEqual(does.do === "change" ? [{ server: does.server, change: does.change }] : []);
    expect(settingChange !== null, label).toBe(run.changes.length === 1);
    // What the person is asked to confirm names what changes.
    if (does.do !== "change") return;
    ops.add(does.change.op);
    const about = "email" in does.change ? ["Ada", "Sam", does.change.email] : [does.change.project, "team/site"];
    expect(about.some((name) => settingChange!.includes(name)), settingChange!).toBe(true);
  };
  const opened = async () => {
    const run = menuOver(lookOf(ACME, MEMBERS));
    await run.menu.open();
    return run;
  };
  const offered = async () => {
    const run = menuOver(lookOf(ACME));
    expect(await run.menu.offerBefore({ command: "isoplan:handover", args: "Sam" })).toContain("team/app isn't in Team yet");
    return run;
  };
  expect(await everyPick(opened, check)).toBeGreaterThan(20);
  await everyPick(offered, check);
  expect([...ops].sort()).toEqual(["add-repo", "invite", "remove-person", "remove-repo", "revoke"]);
});

test("a pick makes the change its choice was shown with, though the offices or the field moved on before it was made", async () => {
  const { menu, changes } = menuOver(lookOf(ACME));
  await menu.open("people");
  await picks(menu, "Invite someone");
  menu.fill("kim @team.com");
  const shown = labelled(menu, "Make invite link");
  expect(shown.settingChange).toBe("Make an invite link for kim@team.com?");
  menu.fill("someone@else.com");
  await menu.pick(shown);
  expect(changes).toEqual([{ server: ACME.server, change: { op: "invite", email: "kim@team.com" } }]);
});

test("two sessions' menus stand apart: one's level, field and picks are never the other's", async () => {
  const [a, b] = [menuOver(lookOf(ACME)), menuOver(lookOf(ACME))];
  await Promise.all([a.menu.open("people"), b.menu.open("repos")]);
  await picks(a.menu, "Invite someone");
  a.menu.fill("kim@team.com");
  expect([a.menu.screen()!.title, b.menu.screen()!.title]).toEqual(["Invite by email", "Repos"]);
  a.menu.close();
  expect([a.menu.isOpen(), b.menu.isOpen()]).toEqual([false, true]);
  await picks(b.menu, "team/site", "Remove from Team", "Yes, remove");
  expect([a.changes, b.changes.map((c) => c.change.op)]).toEqual([[], ["remove-repo"]]);
});

test("while a change is being made no other starts; one that can't be made says why and stays where it was", async () => {
  let refuse = (_: Error) => {};
  const { menu, changes } = menuOver(lookOf(ACME), () => new Promise((_, reject) => (refuse = reject)));
  await menu.open("repos");
  await picks(menu, "team/site", "Remove from Team");
  const first = menu.pick(labelled(menu, "Yes, remove"));
  expect(menu.screen()!.said).toEqual({ text: "Saving…" });
  await menu.pick(labelled(menu, "Yes, remove"));
  expect(changes).toHaveLength(1);
  refuse(new Error("node is gone"));
  await first;
  expect(menu.screen()).toMatchObject({ title: "Take team/site out of Team? What the office kept of it goes too.", said: { text: "The change couldn't be made (node is gone)." } });
});

test("an invite's link is shown, and said beside the menu too, where it stays once the menu is closed", async () => {
  const link = "https://acme.example/#join=abc";
  const { menu, said } = menuOver(lookOf(ACME), async () => ({ text: "Invite link for kim@team.com. Send it to them:", link }));
  await menu.open("people");
  await picks(menu, "kim@team.com · member · invited", "New invite link");
  expect(menu.screen()!.said).toEqual({ text: "Invite link for kim@team.com. Send it to them:", link });
  expect(said).toEqual([`Invite link for kim@team.com. Send it to them: ${link}`]);
});

test("the offer before a command adds the repo, closes and runs the command again; a member is told whom to ask, and an office that takes the repo, or can't say, lets the command run", async () => {
  const command = { command: "isoplan:handover", args: "Sam" };
  const admin = menuOver(lookOf(ACME), undefined, CODEX_WORDS);
  expect(await admin.menu.offerBefore(command)).toBe("team/app isn't in Team yet: add it in Isoplan's footer under the prompt.");
  expect(admin.menu.screen()!.items.map((i) => i.label)).toEqual(["Add", "Not now"]);
  await picks(admin.menu, "Add");
  expect([admin.changes.map((c) => c.change), admin.reran, admin.menu.isOpen()]).toEqual([[{ op: "add-repo", project: HERE, office: "team" }], [command], false]);

  const member = menuOver(lookOf(MEMBERS));
  expect(await member.menu.offerBefore(command)).toBe("team/app isn't in the office yet: ask Lee to add it.");
  expect(member.menu.isOpen()).toBe(false);
  const { takes: _, ...cantSay } = ACME;
  for (const look of [lookOf({ ...ACME, takes: HERE }), lookOf(ACME, cantSay), lookOf(), null]) expect(await menuOver(look).menu.offerBefore(command)).toBeNull();
});

test("in Codex the menu names Codex's button and guide, and nothing of Claude Code's", async () => {
  const none = menuOver(lookOf(), undefined, CODEX_WORDS);
  await none.menu.open();
  expect(none.menu.screen()!.detail[0]).toContain("press Connect Codex.");
  await picks(none.menu, "Connect from my office");
  expect(none.opened).toEqual([CODEX_WORDS.connectGuideUrl]);
  const unpaired = menuOver(lookOf({ ...MEMBERS, look: { state: "not-paired" } }), undefined, CODEX_WORDS);
  await unpaired.menu.open();
  await picks(unpaired.menu, "other · not connected");
  expect(unpaired.menu.screen()!.detail).toEqual(["This computer isn't connected to other: press Connect Codex on the floor."]);
  const all: string[] = [];
  await everyPick(async () => {
    const run = menuOver(lookOf(ACME, MEMBERS), undefined, CODEX_WORDS);
    await run.menu.open();
    return run;
  }, ({ menu }) => all.push(JSON.stringify(menu.screen())));
  expect(all.join("\n")).not.toMatch(/Claude|\/isoplan:|\bband\b/);
});
