// Isoplan's settings worked with the arrow keys, inside one prompt.

import { expect, test, vi } from "vitest";
import { picking, testSession } from "./session-fixture.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

test("the whole way to a change is one prompt, with no code: only a person can answer Codex's menus", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking("Acme", "Repos", "Add repo", "Acme", "team/app", null) });
  expect(await session.type("$isoplan:settings")).toEqual({ to: "person", say: "Done." });
  expect(session.changes).toEqual([{ op: "add-repo", project: "github.com/team/app", office: "team" }]);
  expect(session.thread.shown.list).toBeNull();
  // The person sees what came of it over the next choices.
  expect(session.forms.at(-1)!.message).toContain("Done.");
});

test("an email and a repo are typed as one line, and the link of an invite stays once the menu is closed", async () => {
  const people = await testSession({ approvals: "on-request", arrows: picking("Invite someone", "kim@team.com", null, null) });
  expect(await people.type("$isoplan:people")).toMatchObject({ to: "person", say: expect.stringContaining("https://acme.example/invite/k") });
  expect(people.changes).toEqual([{ op: "invite", email: "kim@team.com" }]);

  const repos = await testSession({ approvals: "on-request", arrows: picking("Add repo", "Acme", "Type a repo", "github.com/team/api", "Add", null) });
  repos.office.repos.push("github.com/team/app");
  await repos.type("$isoplan:repos");
  expect(repos.changes).toEqual([{ op: "add-repo", project: "github.com/team/api", office: "team" }]);
});

test("a line to type says over it what is typed, and a question has one way back", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking("Sam", "Revoke", "No, keep them", "Back", "Invite someone", null, "Back", "Repos", "Add repo", "Acme", "Type a repo", "github.com/team/api", "Cancel", null, null) });
  await session.type("$isoplan:people");
  const asks = session.forms.map(({ asks }) => asks);
  expect(asks.filter((one) => "typed" in one).map(({ title }) => title)).toEqual(["Their email", "Git remote URL, or host/owner/repo", "Git remote URL, or host/owner/repo"]);
  const choices = asks.flatMap((one) => ("choices" in one ? [one.choices.map(({ label }) => label)] : []));
  // No first, so Enter at once changes nothing; an add has Add first.
  expect(choices).toContainEqual(["No, keep them", "Yes, revoke"]);
  expect(choices).toContainEqual(["Add", "Cancel"]);
  expect(choices).toContainEqual(["Revoke · can't sign in until they use a new invite link", "Remove · taken off the office's list of people", "Back"]);
  expect(session.changes).toEqual([]);
});

test("Esc in a line to type goes back to the choices, Esc in the choices closes them, and nothing is changed", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking("Invite someone", null, null) });
  expect(await session.type("$isoplan:people")).toEqual({ to: "person", say: "Settings closed." });
  expect(session.forms.map(({ asks }) => ("typed" in asks ? "line" : "choices"))).toEqual(["choices", "line", "choices"]);
  expect(session.changes).toEqual([]);
});

test("the first menu comes at once, and each after it a moment after the last was answered", async () => {
  const pick = picking("Invite someone", null, null);
  const at: number[] = [];
  const session = await testSession({ approvals: "on-request", arrows: (form) => (at.push(performance.now()), pick(form)) });
  await session.type("$isoplan:people");
  // On Windows a menu that takes the place of another at once is left with holes in its background (as-forms.ts).
  expect(at).toHaveLength(3);
  for (const [i, time] of at.slice(1).entries()) expect(time - at[i]!).toBeGreaterThanOrEqual(90);
});

test("where Codex shows none, the same menu goes on as a numbered list, at the choices it was at", async () => {
  // Codex's finer approvals, whose menus are off, say no to the first already.
  const session = await testSession({ approvals: "granular" });
  await session.type("$isoplan:people");
  expect(session.forms).toHaveLength(1);
  expect(session.thread.shown.list!.screen.items.map(({ label }) => label)).toContain("Invite someone");
});

test("a prompt that is stopped takes its menu with it, and leaves no list behind", async () => {
  const stop = new AbortController();
  const session = await testSession({ approvals: "on-request", arrows: () => (stop.abort(), { did: "closed" }) });
  await session.type("$isoplan:settings", "person", stop.signal);
  expect(session.forms).toHaveLength(1);
  expect(session.thread.shown.list).toBeNull();
});
