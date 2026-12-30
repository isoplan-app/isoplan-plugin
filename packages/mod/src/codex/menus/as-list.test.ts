// Isoplan's settings as a numbered list, in a session where the agent could type a number too: what
// changes a setting, and all that doesn't.

import { expect, test, vi } from "vitest";
import { numberOf, testSession, type TestSession } from "./session-fixture.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const said = async (session: TestSession, text: string) => {
  const used = await session.type(text);
  if (used?.to !== "person") throw new Error(`"${text}" went on: ${JSON.stringify(used)}`);
  return used.say;
};
const pick = (session: TestSession, label: string) => said(session, numberOf(session.thread, label));
const code = ({ thread }: TestSession) => thread.shown.list?.confirm?.code ?? "";

/** The list at the question whether to add this repo: the next number asks for a code. */
async function atAddRepo(session: TestSession): Promise<string> {
  await said(session, "$isoplan:settings");
  await pick(session, "Acme");
  await pick(session, "Repos");
  await pick(session, "Add repo");
  await pick(session, "Acme");
  return numberOf(session.thread, "team/app");
}

test("a setting changes only once its code was typed, and the code isn't in what the prompt's line says while the footer has it", async () => {
  const session = await testSession();
  expect(await said(session, "$isoplan:settings")).toContain("Type a number");
  await pick(session, "Acme");
  await pick(session, "Repos");
  await pick(session, "Add repo");
  await pick(session, "Acme");
  const asked = await pick(session, "team/app");
  expect(session.changes).toEqual([]);
  expect(code(session)).toMatch(/^[A-Z]{4}$/);
  expect(asked).not.toContain(code(session));
  expect(await said(session, code(session).toLowerCase())).toContain("Done.");
  expect(session.changes).toEqual([{ op: "add-repo", project: "github.com/team/app", office: "team" }]);
  // It went with the key the app gave this very session.
  expect(session.asked.at(-1)).toMatchObject({ session: "lead", key: "key of lead" });
});

test("a code is good for one try, for a change once, and never reaches the model afterwards", async () => {
  const session = await testSession();
  const add = await atAddRepo(session);
  await said(session, add);
  const first = code(session);
  const wrong = first === "BBBB" ? "CCCC" : "BBBB";
  expect(await said(session, wrong)).toContain("isn't the code");
  expect(code(session)).toBe("");
  // The right one, after a wrong one.
  expect(await said(session, first)).toContain("run out");
  expect(session.changes).toEqual([]);

  await said(session, add);
  const second = code(session);
  await said(session, second);
  expect(session.changes).toHaveLength(1);
  expect(await said(session, second)).toContain("run out");
  expect(session.changes).toHaveLength(1);
});

test("a code runs out by itself, and is gone from the screen then", async () => {
  const session = await testSession({ config: { codexConfirmCodeSeconds: 0.05 } });
  await said(session, await atAddRepo(session));
  const late = code(session);
  await expect.poll(() => code(session)).toBe("");
  expect(await said(session, late)).toContain("run out");
  expect(session.changes).toEqual([]);
});

test("a code confirms the change it was asked for, and in the session it was asked in, whatever else is open", async () => {
  const session = await testSession();
  const other = session.another("other");
  await said(session, await atAddRepo(session));
  await said(other, "$isoplan:people");
  await said(other, numberOf(other.thread, "Sam"));
  await said(other, numberOf(other.thread, "Revoke"));
  await said(other, numberOf(other.thread, "Yes, revoke"));
  const here = code(session);
  const there = code(other);
  expect(there).not.toBe("");
  // The other's code here: refused, and gone. This one's own code, there: the same.
  await said(session, there === here ? "ZZZZ" : there);
  expect(session.changes).toEqual([]);
  await said(other, there);
  expect(session.changes).toEqual([{ op: "revoke", email: "sam@team.com" }]);
});

test("0 leaves a change that waits for its code, and the list stays", async () => {
  const session = await testSession();
  await said(session, await atAddRepo(session));
  expect(await said(session, "0")).toBe("Nothing was changed.");
  expect(session.thread.shown.list).not.toBeNull();
  expect(session.changes).toEqual([]);
});

test("a prompt a program sent opens nothing, picks nothing, confirms nothing and closes nothing", async () => {
  const session = await testSession();
  expect(await session.type("$isoplan:settings", "program")).toEqual({ to: "person", say: "Isoplan's settings weren't opened: your agent or another program asked for them, not you. To open them, type $isoplan:settings." });
  // Its agent is told what to do about it, with the next hook that carries text to it.
  await session.type("$isoplan:people", "program");
  expect(session.thread.owed).toEqual([expect.stringContaining("ask your person to open $isoplan:settings")]);
  expect(session.thread.shown.list).toBeNull();
  const add = await atAddRepo(session);
  const before = session.thread.shown.list!.screen;
  expect(await session.type("1", "program")).toBeNull();
  expect(session.thread.shown.list!.screen).toBe(before);
  await said(session, add);
  expect(await session.type(code(session), "program")).toBeNull();
  expect(session.changes).toEqual([]);
  // The person's own still counts.
  await said(session, code(session));
  expect(session.changes).toHaveLength(1);
});

test("0 is the way out of every screen, a number of no choice says so, and anything else closes the list and goes to the model", async () => {
  const session = await testSession();
  const title = () => session.thread.shown.list?.screen.title;
  await said(session, "$isoplan:people");
  await pick(session, "Sam");
  await pick(session, "Revoke");
  // The question's no is its way back, and the only one.
  expect(session.thread.shown.list!.screen.items.map(({ label }) => label)).toEqual(["Yes, revoke", "No, keep them"]);
  for (const above of ["Sam · sam@team.com", "People", "Acme", "Settings"]) {
    await said(session, "0");
    expect(title()).toBe(above);
  }
  expect(await said(session, "99")).toBe("There is no such choice: type a number from 0 to 1.");
  expect(await said(session, "0")).toBe("Settings closed.");
  expect(session.thread.shown.list).toBeNull();
  expect(session.changes).toEqual([]);

  await said(session, "$isoplan:settings");
  expect(await session.type("Fix the login")).toBeNull();
  expect(session.thread.shown.list).toBeNull();
  // Then a number is the person's own answer to the agent.
  expect(await session.type("1")).toBeNull();
});

test("a list too long for the footer has a number that shows its next page, and a number picks the same choice from every page", async () => {
  const session = await testSession();
  session.office.repos = Array.from({ length: 12 }, (_, i) => `github.com/team/service-${i + 1}`);
  await said(session, "$isoplan:settings");
  await pick(session, "Acme");
  await pick(session, "Repos");
  const { list } = session.thread.shown;
  const next = String(list!.screen.items.length);
  expect(await said(session, next)).toBe("Repos");
  expect(list!.page).toBe(1);
  expect(await said(session, String(Number(next) + 1))).toBe(`There is no such choice: type a number from 0 to ${next}.`);
  await said(session, numberOf(session.thread, "service-1"));
  expect(session.thread.shown.list!.screen.title).toBe("team/service-1 · Team");

  // Where it is all in the prompt's line there are no pages.
  const whole = await testSession({ footer: false });
  whole.office.repos = session.office.repos;
  await said(whole, "$isoplan:settings");
  await pick(whole, "Acme");
  expect(await pick(whole, "Repos")).toMatch(/12\. team\/service-12\n  13\. Add repo\n  0\. Back\n/);
  expect(await said(whole, "14")).toContain("type a number from 0 to 13.");
});

test("what Revoke and Remove do to a person is said where they are picked", async () => {
  const session = await testSession();
  await said(session, "$isoplan:people");
  await pick(session, "Sam");
  expect(session.thread.shown.list!.screen.items.map(({ label }) => label)).toEqual(["Revoke · can't sign in until they use a new invite link", "Remove · taken off the office's list of people", "Back"]);
});

test("an email and a repo are typed as one line, each confirmed with a code before it is sent", async () => {
  const session = await testSession();
  await said(session, "$isoplan:people");
  // How it is typed is said as the line opens, and not again under each thing typed. The footer goes on saying it, with nothing to pick before anything is typed.
  const howTo = "Type their email in the prompt, then Enter. You confirm it, then get a link to send them.";
  expect(await pick(session, "Invite someone")).toBe(`Invite by email\n${howTo}`);
  expect(session.thread.shown.list!.screen).toMatchObject({ field: { text: howTo }, items: [{ label: "Back" }] });
  expect(await said(session, "kim@team.com")).not.toContain("Type their email");
  expect(session.changes).toEqual([]);
  expect(session.thread.shown.list!.confirm!.question).toContain("kim@team.com");
  // Not confirmed, it is still there to be, or another to be typed.
  await said(session, "0");
  expect(session.thread.shown.list!.screen).toMatchObject({ field: { text: "Email: kim@team.com" }, items: [{ label: "Make invite link" }, { label: "Back" }] });
  await pick(session, "Make invite link");
  const invited = await said(session, code(session));
  expect(invited).toContain("https://acme.example/invite/k");
  expect(invited).not.toContain("Type their email");

  await said(session, "$isoplan:settings");
  await pick(session, "Acme");
  await pick(session, "Repos");
  await pick(session, "Add repo");
  await pick(session, "Acme");
  expect(await pick(session, "Type a repo")).toContain("Type its git URL or host/owner/repo in the prompt, then Enter. You confirm before it's added.");
  await said(session, "github.com/team/api");
  expect(session.thread.shown.list!.screen.items.map(({ label }) => label)).toEqual(["Add", "Cancel"]);
  await pick(session, "Add");
  await said(session, code(session));
  expect(session.changes).toEqual([
    { op: "invite", email: "kim@team.com" },
    { op: "add-repo", project: "github.com/team/api", office: "team" },
  ]);
});

test("a person with a footer of their own gets the whole list in the prompt's line, the code too; where Codex doesn't say who typed, none of it", async () => {
  const session = await testSession({ footer: false });
  expect(await said(session, "$isoplan:settings")).toMatch(/1\. Acme[^]*0\. Close\n  Type a number, then Enter\./);
  await pick(session, "Acme");
  await pick(session, "Repos");
  await pick(session, "Add repo");
  await pick(session, "Acme");
  expect(await pick(session, "team/app")).toContain(code(session));
  await said(session, code(session));
  expect(session.changes).toHaveLength(1);

  const used = await session.type("$isoplan:settings", "unknown");
  expect(used).toMatchObject({ to: "person" });
  expect(JSON.stringify(used)).not.toContain("1. ");
  expect(session.thread.shown.list).toBeNull();
});

test("with the footer on screen, a session Codex says nothing of is worked by numbers, and its code is in the footer alone", async () => {
  const session = await testSession();
  const lines: string[] = [];
  const as = async (text: string) => {
    const used = await session.type(text, "unknown");
    lines.push(JSON.stringify(used));
  };
  await as("$isoplan:settings");
  await as(numberOf(session.thread, "Acme"));
  await as(numberOf(session.thread, "Repos"));
  await as(numberOf(session.thread, "Add repo"));
  await as(numberOf(session.thread, "Acme"));
  await as(numberOf(session.thread, "team/app"));
  expect(lines.join()).not.toContain(code(session));
  expect(session.changes).toEqual([]);
  await as(code(session));
  expect(session.changes).toHaveLength(1);
});

test("a session opened again has no list, and a code of before is worth nothing in it", async () => {
  const session = await testSession();
  await said(session, await atAddRepo(session));
  const before = code(session);
  // Another process, or the same one with nothing kept.
  const again = await testSession();
  expect(await again.type(before)).toBeNull();
  expect(again.changes).toEqual([]);
});

test("a change that failed says why above the prompt, and nothing is kept of it", async () => {
  const session = await testSession({ change: () => ({ text: "Couldn't reach the office: try again in a moment.", failed: true }) });
  await said(session, await atAddRepo(session));
  expect(await said(session, code(session))).toContain("Couldn't reach the office");
  expect(session.thread.shown.list!.screen.items.length).toBeGreaterThan(1);
});

test("an app that doesn't answer holds the person's prompt for a limited time", async () => {
  const session = await testSession({ config: { codexMenuWaitSeconds: 0.05 } });
  vi.spyOn(session.parts, "askApp").mockImplementation((_message, _answers, signal) => new Promise((resolve) => signal!.addEventListener("abort", () => resolve("called-off"))));
  // Reading the office is bounded by the same time, so the list is opened with all of it.
  await said(session, "$isoplan:settings");
  expect(session.thread.shown.list).not.toBeNull();
});
