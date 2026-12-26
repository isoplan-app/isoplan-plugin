import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { colleagueSessionsPath, createColleagueSessions } from "./colleague-sessions.js";
import { whyNotHandedOver } from "./handover-office.js";
import { createOwnerSessions, ownerSessionsPath } from "./owner-sessions.js";

const TEAM = { server: "wss://team.example", label: "Team" };
const OTHER = { server: "wss://other.example", label: "Other" };
const OFFICES = [TEAM, OTHER];
const JOINED = "0b5c4d3e-0000-4000-8000-000000000001";
const COLLEAGUES = "0b5c4d3e-0000-4000-8000-000000000002";
const ORDINARY = "0b5c4d3e-0000-4000-8000-000000000003";

test("a session a colleague joined is handed over in that office alone, a colleague's own in no other, and any other session anywhere", async () => {
  const claudeDir = tempRoot();
  const log = () => {};
  createOwnerSessions({ file: ownerSessionsPath(claudeDir), log }).live(JOINED, [TEAM.server]);
  await createColleagueSessions({ file: colleagueSessionsPath(claudeDir), log }).add({ session: COLLEAGUES, server: TEAM.server, owner: "Adam", at: "2026-12-26T10:00:00.000Z" });
  await expect.poll(() => fs.existsSync(ownerSessionsPath(claudeDir))).toBe(true);
  const why = (session: string, office: typeof TEAM, offices = OFFICES) => whyNotHandedOver(session, office, offices, claudeDir);

  expect(await why(JOINED, TEAM)).toBe(null);
  expect(await why(JOINED, OTHER)).toBe('A colleague joined this session in the office Team, so what was said in it goes to no other: it can\'t be handed over in Other. It can be in Team: use --office "Team".');
  // Its own office refuses it itself.
  expect(await why(COLLEAGUES, TEAM)).toBe(null);
  expect(await why(COLLEAGUES, OTHER)).toBe("This session holds Adam's conversation, so it can't be handed over.");
  expect([await why(ORDINARY, TEAM), await why(ORDINARY, OTHER)]).toEqual([null, null]);
});

test("while the record of joined sessions is damaged, a computer with two offices hands nothing over, and one with one office does; the record is left for the runner to put aside", async () => {
  const claudeDir = tempRoot();
  const file = ownerSessionsPath(claudeDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ not json");
  expect(await whyNotHandedOver(ORDINARY, OTHER, OFFICES, claudeDir)).toContain("can't tell now whether a colleague joined this session in another office");
  expect(await whyNotHandedOver(ORDINARY, TEAM, [TEAM], claudeDir)).toBe(null);
  expect(fs.readFileSync(file, "utf8")).toBe("{ not json");
});
