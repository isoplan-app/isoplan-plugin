// Joining a multiplayer session in the session its person has open: what goes to the office, what is
// written down before anyone hears of it, and what the one who asked is told.

import type { MultiplayerInvitationAnswerMessage, MultiplayerJoinedMessage, MultiplayerStart } from "@isoplan/protocol";
import { expect, test } from "vitest";
import { INVITATION_UNREACHABLE } from "./answer-text.js";
import { createJoins, NOT_WRITTEN_DOWN } from "./join-from-session.js";
import type { ColleagueSession } from "./colleague-sessions.js";

const session = "01a2b3c4-0000-4000-8000-000000000001";
const about = { server: "ws://a", multiplayer: "mp-1", source: "codex" as const, session, cwd: "C:/w" };
const invitations = (joinsFromSession = true) => ({ type: "multiplayer-invitations" as const, v: 1 as const, waiting: [], ...(joinsFromSession && { joinsFromSession: true as const }) });
const start: MultiplayerStart = { id: "mp-1", session, owner: 'Adam "A"\nLee', ownerSession: "claude-code:01a2b3c4-0000-4000-8000-00000000000a", colleague: "Noor", title: "Refund button", summary: "Adds one.", brief: "It calls refund().", briefAt: "2026-12-29T10:00:00.000Z" };
const joined = (more: Partial<MultiplayerJoinedMessage> = { start }): MultiplayerJoinedMessage => ({ type: "multiplayer-joined", v: 1, multiplayer: "mp-1", session: `codex:${session}`, ...more });
const accept = { type: "multiplayer-invitation-answer", v: 1, multiplayer: "mp-1", answer: "accept", session: `codex:${session}` };

function open({ add = async () => {} }: { add?: () => Promise<void> } = {}) {
  const sent: [string, MultiplayerInvitationAnswerMessage][] = [];
  const order: string[] = [];
  const recorded: ColleagueSession[] = [];
  const ended: unknown[] = [];
  const link = { up: true };
  const joins = createJoins({
    send: (server, m) => link.up && (sent.push([server, m]), true),
    colleagues: {
      add: async (entry) => (await add(), order.push("written down"), void recorded.push(entry)),
      tell: (id) => void order.push(`told ${id}`),
    },
    hooked: () => null,
    end: (end) => void ended.push(end),
    log: () => {},
    now: () => Date.parse("2026-12-29T10:05:00.000Z"),
  });
  return { joins, sent, order, recorded, ended, link };
}

test("an accept names the session, which is a colleague's on this computer's record before the one who asked hears of it", async () => {
  const { joins, sent, order, recorded } = open();
  joins.linked("ws://a", invitations());
  const told = joins.join(about).then((t) => (order.push("answered"), t));
  expect(sent).toEqual([["ws://a", accept]]);
  joins.joined("ws://a", joined());
  expect(await told).toEqual({ text: "", start });
  expect(recorded).toEqual([{ session, server: "ws://a", owner: "Adam 'A' Lee", at: "2026-12-29T10:05:00.000Z" }]);
  expect(order).toEqual(["written down", `told ${session}`, "answered"]);
});

test("what the office refuses is told in its words, and no session is written down for it", async () => {
  const { joins, recorded } = open();
  joins.linked("ws://a", invitations());
  const told = joins.join(about);
  joins.joined("ws://a", joined({ start: undefined, problem: "This isn't open any more.\nAsk Adam to invite you again." }));
  expect(await told).toEqual({ text: "This isn't open any more. Ask Adam to invite you again.", failed: true });
  expect(recorded).toEqual([]);
});

test("nothing is sent to an office that can't be reached, or that never said it takes a join from a session", async () => {
  const { joins, sent, link } = open();
  const unreachable = { text: INVITATION_UNREACHABLE, failed: true };
  expect(await joins.join(about)).toEqual(unreachable);
  joins.linked("ws://a", invitations(false));
  expect(await joins.join(about)).toEqual(unreachable);
  joins.linked("ws://a", invitations());
  joins.unlinked("ws://a");
  expect(await joins.join(about)).toEqual(unreachable);
  joins.linked("ws://a", invitations());
  link.up = false;
  expect(await joins.join(about)).toEqual(unreachable);
  expect(sent).toEqual([]);
});

test("an accept the office may have taken stands: it is sent again on its next connection, once, until it answers", async () => {
  const { joins, sent, recorded } = open();
  joins.linked("ws://a", invitations());
  const told = joins.join(about);
  // The person's Esc, and the same again: one accept, one answer to both.
  const again = joins.join(about);
  joins.unlinked("ws://a");
  joins.linked("ws://b", invitations());
  joins.linked("ws://a", invitations());
  joins.linked("ws://a", invitations()); // its list changed on the same connection
  expect(sent.length).toBe(2);
  joins.joined("ws://b", joined());
  joins.joined("ws://a", joined({ session: "codex:another" }));
  joins.joined("ws://a", joined());
  joins.joined("ws://a", joined());
  expect(await told).toEqual({ text: "", start });
  expect(await again).toEqual({ text: "", start });
  expect(recorded.length).toBe(1);
});

test("an accept that an app before this one may have sent waits for the office, however long that is away, and is sent again; only an office that takes none ends that", async () => {
  const { joins, sent, recorded, link } = open();
  const told = joins.join({ ...about, again: true });
  expect(sent).toEqual([]);
  link.up = false;
  joins.linked("ws://a", invitations());
  link.up = true;
  joins.linked("ws://a", invitations());
  expect(sent).toEqual([["ws://a", accept]]);
  joins.joined("ws://a", joined());
  expect(await told).toEqual({ text: "", start });
  expect(recorded.length).toBe(1);

  const other = open();
  const toldThere = other.joins.join({ ...about, again: true });
  other.joins.linked("ws://a", invitations(false));
  expect(await toldThere).toEqual({ text: INVITATION_UNREACHABLE, failed: true });
});

test("a session that can't be written down doesn't join: its part is ended at the office, and its person is told", async () => {
  const { joins, ended } = open({ add: () => Promise.reject(new Error("no room")) });
  joins.linked("ws://a", invitations());
  const told = joins.join(about);
  joins.joined("ws://a", joined());
  expect(await told).toEqual({ text: NOT_WRITTEN_DOWN, failed: true });
  expect(ended).toEqual([{ source: "codex", session, cwd: "C:/w", server: "ws://a", multiplayer: "mp-1", key: expect.any(String) }]);
});

test("a join its person gave up on is ended at the office, which may have taken it: at once, and again where the office answers it only later", async () => {
  const { joins, ended, recorded } = open();
  const end = { source: "codex", session, cwd: "C:/w", server: "ws://a", multiplayer: "mp-1", key: expect.any(String), joining: true };
  joins.linked("ws://a", invitations());
  const told = joins.join(about);
  joins.stop(about);
  expect(await told).toMatchObject({ failed: true });
  expect(ended).toEqual([end]);
  joins.joined("ws://a", joined({ start: undefined, problem: "This isn't open any more." }));
  expect(ended).toHaveLength(1);
  joins.joined("ws://a", joined());
  expect(ended).toEqual([end, end]);
  // An app that started since knows nothing of it.
  const next = open();
  next.joins.stop(about);
  expect(next.ended).toEqual([end]);
  expect([...recorded, ...next.recorded]).toEqual([]);
});
