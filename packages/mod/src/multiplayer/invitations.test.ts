import type { MultiplayerInvitationAnswerMessage } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { INVITATION_GONE, INVITATION_UNREACHABLE } from "./answer-text.js";
import { createInvitations } from "./invitations.js";
import type { MultiplayerInvitationsLine } from "./lines.js";

const waiting = [{ id: "mp-1", from: "Adam", project: "github.com/team/shop", title: "Refund button", summary: "Adds one." }];
const message = (w = waiting) => ({ type: "multiplayer-invitations" as const, v: 1 as const, waiting: w });

function open() {
  const lines: Record<string, MultiplayerInvitationsLine[]> = { new: [], old: [], late: [] };
  const hooks = (session: string, multiplayer: boolean) => ({ session, multiplayer, send: (line: MultiplayerInvitationsLine) => void lines[session]!.push(line) });
  const connected = [hooks("new", true), hooks("old", false)];
  const sent: [string, MultiplayerInvitationAnswerMessage][] = [];
  const link = { up: true };
  const invitations = createInvitations({ hooked: () => connected, send: (server, m) => link.up && (sent.push([server, m]), true) });
  return { invitations, lines, connected, hooks, sent, link };
}

test("every session that can take part is sent the whole list each time, one that connects later too; an older hooks module nothing", () => {
  const { invitations, lines, connected, hooks } = open();
  invitations.take("ws://a", message());
  connected.push(hooks("late", true));
  invitations.rehooked("late");
  invitations.rehooked("old");
  invitations.take("ws://a", message([]));
  expect(lines.new!.map((l) => l.waiting.map((w) => w.repo))).toEqual([["shop"], []]);
  expect(lines.late!.map((l) => l.waiting.length)).toEqual([1, 0]);
  expect(lines.old).toEqual([]);
});

test("an answer goes only for an invitation that waits, and only on a connection that office sent its invitations on", () => {
  const { invitations, sent, link } = open();
  const accept = { multiplayer: "mp-1", answer: "accept" as const, place: "terminal" as const };
  const unreachable = { text: INVITATION_UNREACHABLE, failed: true };
  // A runner that has just started: the hooks module may still show what an earlier one sent it.
  expect(invitations.answer("ws://a", accept)).toEqual(unreachable);
  invitations.take("ws://a", message());
  expect(invitations.answer("ws://b", accept)).toEqual(unreachable);
  expect(invitations.answer("ws://a", { ...accept, multiplayer: "mp-2" })).toEqual({ text: INVITATION_GONE, failed: true });
  invitations.unlinked("ws://a");
  for (const multiplayer of ["mp-1", "mp-2"]) expect(invitations.answer("ws://a", { ...accept, multiplayer })).toEqual(unreachable);
  invitations.take("ws://a", message());
  link.up = false;
  expect(invitations.answer("ws://a", accept)).toEqual(unreachable);
  expect(sent).toEqual([]);
  link.up = true;
  expect(invitations.answer("ws://a", accept)).toEqual({ text: "Joining Adam. Your office is asked to open your session in a new terminal window." });
  expect(sent).toEqual([["ws://a", { type: "multiplayer-invitation-answer", v: 1, multiplayer: "mp-1", answer: "accept", place: "terminal" }]]);
});

test("whether the office takes a join from a session is said with its invitations, as it says it each time", () => {
  const { invitations, lines, connected, hooks } = open();
  invitations.take("ws://a", { ...message(), joinsFromSession: true });
  connected.push(hooks("late", true));
  invitations.rehooked("late");
  invitations.take("ws://a", message());
  expect(lines.new!.map((l) => l.joinsFromSession)).toEqual([true, undefined]);
  expect(lines.late!.map((l) => l.joinsFromSession)).toEqual([true, undefined]);
});

test("a session that can only be joined in itself is told which are for the repo it is in, by the newest list", async () => {
  const lines: MultiplayerInvitationsLine[] = [];
  let answer = (_: string[]) => {};
  const asked: string[] = [];
  const codex = { session: "c", source: "codex" as const, cwd: "C:/shop", multiplayer: true, send: (line: MultiplayerInvitationsLine) => void lines.push(line) };
  const invitations = createInvitations({ hooked: () => [codex], send: () => true, projectsOf: (cwd) => (asked.push(cwd), new Promise((resolve) => (answer = resolve))) });
  const site = { ...waiting[0]!, id: "mp-2", project: "github.com/team/site" };
  invitations.take("ws://a", message([...waiting, site]));
  const late = answer;
  invitations.take("ws://a", message([site]));
  answer(["github.com/team/site"]);
  await expect.poll(() => lines.length).toBe(1);
  // What was looked up for the list before is of no use any more.
  late(["github.com/team/shop"]);
  await new Promise((r) => setTimeout(r, 10));
  expect(lines.map((l) => l.waiting.map((w) => [w.id, w.here]))).toEqual([[["mp-2", true]]]);
  invitations.take("ws://a", message([]));
  await expect.poll(() => lines.length).toBe(2);
  expect(asked).toEqual(["C:/shop", "C:/shop"]);
});

test("which wait for a session in a folder is known without one, but not of an office no open session can join in", async () => {
  const invitations = createInvitations({ hooked: () => [], send: () => true, projectsOf: async (cwd) => (cwd === "C:/shop" ? ["github.com/team/shop"] : []) });
  invitations.take("ws://old", message([{ ...waiting[0]!, id: "mp-0" }]));
  expect(await invitations.joinableIn(null)).toEqual([]);
  invitations.take("ws://a", { ...message(), joinsFromSession: true });
  expect(await Promise.all([null, "C:/shop", "C:/site"].map((folder) => invitations.joinableIn(folder)))).toEqual([["mp-1"], ["mp-1"], []]);
});

test("the folder of a session that may join an invitation in it is told once for each office that has one: a session with nothing typed is in no other list", async () => {
  const seen: [string, string][] = [];
  const connected = [
    { session: "codex-one", source: "codex" as const, cwd: "/w/shop", multiplayer: true, send: () => {} },
    { session: "codex-elsewhere", source: "codex" as const, cwd: "/w/blog", multiplayer: true, send: () => {} },
    { session: "claude", cwd: "/w/shop", multiplayer: true, send: () => {} },
  ];
  const invitations = createInvitations({ hooked: () => connected, send: () => true, projectsOf: async (cwd) => (cwd === "/w/shop" ? ["github.com/team/shop"] : []), openIn: (server, folder) => void seen.push([server, folder]) });
  invitations.take("ws://a", message());
  invitations.take("ws://a", message());
  invitations.rehooked("codex-one");
  invitations.take("ws://b", message([]));
  await expect.poll(() => seen).toEqual([["ws://a", "/w/shop"]]);
  invitations.take("ws://b", message());
  await expect.poll(() => seen).toEqual([["ws://a", "/w/shop"], ["ws://b", "/w/shop"]]);
});
