// `$isoplan:handover` in a repo the office doesn't take yet.

import { expect, test } from "vitest";
import { numberOf, picking, testSession } from "./session-fixture.js";

const HANDOVER = "$isoplan:handover Sam";

test("in a repo the office takes, the handover goes to the model as typed", async () => {
  const session = await testSession();
  session.office.repos.push("github.com/team/app");
  expect(await session.type(HANDOVER)).toBeNull();
});

test("an admin is offered to add the repo, and the handover goes on with the same prompt once it is", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking("Add") });
  expect(await session.type(HANDOVER)).toMatchObject({ to: "on" });
  expect(session.changes).toEqual([{ op: "add-repo", project: "github.com/team/app", office: "team" }]);
});

test("one that isn't added goes nowhere: the model would only find that it can't be handed over", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking("Not now") });
  expect(await session.type(HANDOVER)).toMatchObject({ to: "person" });
  expect(session.changes).toEqual([]);
});

test("added from a numbered list, the person is told to type the command again: the prompt that had it is gone", async () => {
  const session = await testSession();
  expect(await session.type(HANDOVER)).toMatchObject({ to: "person" });
  await session.type(numberOf(session.thread, "Add"));
  const used = await session.type(session.thread.shown.list!.confirm!.code);
  expect(used).toMatchObject({ to: "person", say: expect.stringContaining("type $isoplan:handover again") });
});

test("a member is told whom to ask, and is shown no menu", async () => {
  const session = await testSession({ approvals: "on-request", arrows: picking() });
  session.office.admin = false;
  expect(await session.type(HANDOVER)).toEqual({ to: "person", say: "team/app isn't in the office yet: ask Ada to add it." });
});
