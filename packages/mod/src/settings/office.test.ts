import { expect, test } from "vitest";
import type { Pairing } from "../data-layer/pairing.js";
import { changeAt, lookAt, tooOldText, type Fetch } from "./office.js";

const OFFICE = "wss://office.example/data-layer";
const pairing: Pairing = { token: async () => "t0ken", refused: async () => {}, close: async () => {} };

/** An office answering each route as `routes` says, recording each call. */
function office(routes: Record<string, [number, unknown]>) {
  const calls: { method: string; url: string; auth?: string; body?: unknown }[] = [];
  const fetcher: Fetch = async (url, init) => {
    calls.push({ method: init.method, url, auth: init.headers.authorization, ...(init.body && { body: JSON.parse(init.body) }) });
    const [status, body] = routes[`${init.method} ${new URL(url).pathname}`] ?? [404, { message: "Route not found", error: "Not Found", statusCode: 404 }];
    return { status, json: async () => body };
  };
  return { fetcher, calls };
}

test("settings: an office from before the settings routes reads as too old, and a change there says so plainly (isoplan-app#513)", async () => {
  const old = office({});
  expect(await lookAt(OFFICE, pairing, old.fetcher)).toEqual({ state: "too-old" });
  expect(await changeAt(OFFICE, pairing, { op: "invite", email: "kim@team.com" }, old.fetcher)).toEqual({ text: tooOldText(OFFICE), failed: true });
});

test("settings: a self-hosted office too old for the band is to be updated; a hosted one, which its admin can't update, points at its own page (isoplan-app#526)", () => {
  expect(tooOldText("wss://office.example/data-layer")).toBe("This office is too old to change its settings from here: change them on the floor, or update the office.");
  expect(tooOldText("wss://acme.isoplan.app/data-layer")).toBe("This office can't change its settings from here yet: change them on its Isoplan page, https://acme.isoplan.app/, for now.");
});

test("settings: a member is told whom to ask, and asks for nothing more; an admin gets the offices and the people, with the machine's token; no look sends a repo's id (isoplan-app#513, ADR 0004)", async () => {
  const member = office({ "GET /data-layer/me": [200, { signIn: true, admin: false, admins: ["Adam"] }] });
  expect(await lookAt(OFFICE, pairing, member.fetcher)).toEqual({ state: "ok", admin: false, admins: ["Adam"] });
  expect(member.calls.map((c) => c.url)).toEqual(["https://office.example/data-layer/me"]);

  const admin = office({
    "GET /data-layer/me": [200, { signIn: true, admin: true, admins: ["Adam"] }],
    "GET /data-layer/repos/offices": [200, { version: "v1", offices: [{ id: "team", name: "Team", repos: [{ id: "github.com/team/app", name: "app" }], skipPermissions: true }] }],
    "GET /data-layer/people": [200, [{ email: "sam@team.com", name: "Sam", role: "member", state: "joined", inviteExpires: null, linked: [] }]],
  });
  expect(await lookAt(OFFICE, pairing, admin.fetcher)).toEqual({
    state: "ok",
    admin: true,
    admins: ["Adam"],
    offices: [{ id: "team", name: "Team", repos: ["github.com/team/app"] }],
    people: [{ email: "sam@team.com", name: "Sam", role: "member", state: "joined" }],
  });
  expect(admin.calls.every((c) => c.method === "GET" && c.auth === "Bearer t0ken" && c.body === undefined)).toBe(true);
});

test("settings: a change goes to its route with the machine's token; an invite gives its link, and the office's refusal is said as a sentence (isoplan-app#514, #516)", async () => {
  const o = office({
    "POST /data-layer/people/invite": [200, { link: "https://office.example/#join=abc", expires: "2026-12-27T00:00:00Z" }],
    "POST /data-layer/people/revoke": [400, { error: "the office needs at least one admin: make someone else an admin first" }],
    "POST /data-layer/repos/remove": [200, { version: "v2", offices: [] }],
  });
  expect(await changeAt(OFFICE, pairing, { op: "invite", email: "kim@team.com" }, o.fetcher)).toEqual({ text: "Invite link for kim@team.com. Send it to them:", link: "https://office.example/#join=abc" });
  expect(await changeAt(OFFICE, pairing, { op: "revoke", email: "adam@team.com" }, o.fetcher)).toEqual({ text: "The office needs at least one admin: make someone else an admin first.", failed: true });
  expect(await changeAt(OFFICE, pairing, { op: "remove-repo", project: "github.com/team/app", office: "team" }, o.fetcher)).toEqual({ text: "Took github.com/team/app out." });
  expect(o.calls.map((c) => [c.url, c.auth, c.body])).toEqual([
    ["https://office.example/data-layer/people/invite", "Bearer t0ken", { email: "kim@team.com" }],
    ["https://office.example/data-layer/people/revoke", "Bearer t0ken", { email: "adam@team.com" }],
    ["https://office.example/data-layer/repos/remove", "Bearer t0ken", { project: "github.com/team/app", office: "team" }],
  ]);
});
