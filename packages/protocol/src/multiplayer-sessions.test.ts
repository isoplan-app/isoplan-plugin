import { describe, expect, test } from "vitest";
import {
  MAX_MULTIPLAYER_BRIEF_LENGTH,
  MAX_MULTIPLAYER_CHOICES,
  MAX_MULTIPLAYER_SAID,
  MAX_MULTIPLAYER_SAID_LENGTH,
  MAX_MULTIPLAYER_SUMMARY_LENGTH,
  MAX_MULTIPLAYER_TITLE_LENGTH,
  MAX_MULTIPLAYER_VIEW_LENGTH,
  MAX_MULTIPLAYER_WORDS_LENGTH,
  parseDataLayerMessage,
  parseOfficeServerMessage,
  PROTOCOL_VERSION,
} from "./index.js";

const v = PROTOCOL_VERSION;
const at = "2026-12-28T09:00:00.000Z";
const id = "mp-0a1b2c3d4e5f";
const pointId = "mpp-9f8e7d6c5b4a";
const uuid = "0b5c4d3e-0000-4000-8000-000000000001";
const written = { title: "Refund button", summary: "Adds a refund button to the orders page.", brief: "The orders page has no way to refund yet." };
const said = { id: "0b5c4d3e-0000-4000-8000-00000000000a", from: "owner", at, text: "Add the button beside the total." };
const point = { id: pointId, multiplayer: id, kind: "blocker", from: "Sam", text: "You can't refund an order that hasn't settled.", reason: "The payment API refuses it.", round: 1, revision: 1, state: "sent", at };
const fact = { id, role: "owner", other: "Sam", state: "live", view: "The refund rules", liveSeconds: 90, listening: true, passOn: { from: at } };
const waiting = { id, from: "Adam", project: "github.com/acme/shop", title: written.title, summary: written.summary };
const start = { id, session: uuid, owner: "Adam", ownerSession: `claude-code:${uuid}`, colleague: "Sam", ...written, briefAt: at, ownerBranch: "refunds" };
// A colleague who joins in a Codex session they have open: its id, and the bare one its start names.
const thread = "01a2a9ba-c91e-7f31-bdf9-a258ab193c31";
const open = `codex:${thread}`;
const drive = { type: "drive", v, id: "d-1", by: { id: "sam", name: "Sam" }, kind: "start", project: { id: "github.com/acme/shop", name: "shop" }, folder: "C:/code/shop", permissions: "auto", multiplayer: start };

// Each message that crosses the wire: valid, then with one field wrong, and that field.
const fromSession = {
  "multiplayer-invite": [{ type: "multiplayer-invite", v, key: "toolu_1", person: "Sam", view: "The refund rules", ...written }, { person: " " }, "person"],
  "multiplayer-brief": [{ type: "multiplayer-brief", v, key: "toolu_1", multiplayer: id, ...written }, { multiplayer: "m-1" }, "multiplayer"],
  "multiplayer-send-point": [{ type: "multiplayer-send-point", v, key: "toolu_1", multiplayer: id, kind: "heads-up", text: "Sam's team renames this table on Monday." }, { kind: "idea" }, "kind"],
  "multiplayer-give-outcome": [{ type: "multiplayer-give-outcome", v, key: "toolu_1", point: pointId, outcome: "used", words: "The button now shows only on settled orders.", proof: "payments.test.ts refuses it" }, { outcome: "ignored" }, "outcome"],
  "multiplayer-point-shown": [{ type: "multiplayer-point-shown", v, point: pointId, revision: 2 }, { revision: 0 }, "revision"],
  "multiplayer-said": [{ type: "multiplayer-said", v, multiplayer: id, said: [said, { id: "b", from: "agent", at, withheld: true }], missed: true, turnEnded: true }, { said: [{ ...said, from: "tool" }] }, "said[0].from"],
  "multiplayer-heard-taken": [{ type: "multiplayer-heard-taken", v, multiplayer: id, until: at }, { until: "just now" }, "until"],
  "multiplayer-end": [{ type: "multiplayer-end", v, key: "toolu_1", multiplayer: id }, { key: "" }, "key"],
  "multiplayer-invitation-answer": [{ type: "multiplayer-invitation-answer", v, multiplayer: id, answer: "accept", place: "terminal" }, { place: "desktop" }, "place"],
  "multiplayer-invitation-answer in an open session": [{ type: "multiplayer-invitation-answer", v, multiplayer: id, answer: "accept", session: open }, { session: "" }, "session"],
} as const;
const fromServer = {
  "multiplayer-state": [{ type: "multiplayer-state", v, sessions: [fact], suggestion: { person: "Sam", text: "Sam changed these files last week." } }, { sessions: [{ ...fact, role: "guest" }] }, "sessions[0].role"],
  "multiplayer-point": [{ type: "multiplayer-point", v, point }, { point: { ...point, state: "lost" } }, "point.state"],
  "multiplayer-heard": [{ type: "multiplayer-heard", v, multiplayer: id, said: [said], turnEnded: true }, { turnEnded: false }, "turnEnded"],
  "multiplayer-answer": [{ type: "multiplayer-answer", v, key: "toolu_1", ok: true, multiplayer: fact, point, note: "Sam was emailed." }, { ok: "yes" }, "ok"],
  "multiplayer-answer refused": [{ type: "multiplayer-answer", v, key: "toolu_1", ok: false, code: "no-such-person", instead: "Nobody in this office is called Sma." }, { instead: undefined }, "instead"],
  "multiplayer-invitations": [{ type: "multiplayer-invitations", v, waiting: [{ ...waiting, view: "The refund rules", page: "https://office.example/?multiplayer=mp-0a", problem: "No copy of shop was found on this computer." }] }, { waiting: [{ ...waiting, id: "h-1" }] }, "waiting[0].id"],
  "multiplayer-invitations that can be joined in an open session": [{ type: "multiplayer-invitations", v, waiting: [waiting], joinsFromSession: true }, { joinsFromSession: false }, "joinsFromSession"],
  "multiplayer-joined": [{ type: "multiplayer-joined", v, multiplayer: id, session: open, start: { ...start, session: thread } }, { start: { ...start, session: "s2" } }, "start.session"],
  "multiplayer-joined refused": [{ type: "multiplayer-joined", v, multiplayer: id, session: open, problem: "Adam has ended it. Ask Adam to invite you again." }, { problem: "" }, "problem"],
  "a colleague's drive start": [drive, { multiplayer: { ...start, session: "s2" } }, "multiplayer.session"],
} as const;

describe.each([
  ["from a session or runner", fromSession, parseDataLayerMessage, parseOfficeServerMessage],
  ["from the server", fromServer, parseOfficeServerMessage, parseDataLayerMessage],
] as const)("%s", (_, messages, parse, other) => {
  test.each(Object.entries(messages))("%s parses whole, only on its own side, and not with a field wrong", (_name, [message, wrong, path]) => {
    expect(parse(message)).toEqual({ ok: true, message });
    expect(other(message)).toMatchObject({ ok: false, kind: "invalid" });
    const broken = parse({ ...message, ...wrong });
    expect(broken).toMatchObject({ ok: false, kind: "invalid" });
    expect(!broken.ok && broken.error).toContain(path);
  });
});

test("a session is told of each state with what it needs: when the brief was asked for, to start from the beginning, and an end that is news once", () => {
  const { passOn: _p, liveSeconds: _l, ...bare } = fact;
  const facts = [{ ...bare, state: "writing", briefAsked: at, listening: false }, { ...fact, passOn: {} }, { ...bare, role: "colleague", state: "ended", listening: false, ended: "Adam ended it.", news: true }];
  const message = { type: "multiplayer-state", v, sessions: facts };
  expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
});

test("either side is told that the other person's session isn't connected, as true or not at all; a fact has neither rounds nor a title", () => {
  const tell = (more: object) => parseOfficeServerMessage({ type: "multiplayer-state", v, sessions: [{ ...fact, ...more }] });
  for (const role of ["owner", "colleague"]) {
    const away = { ...fact, role, otherAway: true };
    expect(tell(away)).toEqual({ ok: true, message: { type: "multiplayer-state", v, sessions: [away] } });
  }
  const wrong = tell({ otherAway: false });
  expect(!wrong.ok && wrong.error).toContain("sessions[0].otherAway");
  // An office from before that still sends them is read, and nothing passes them on.
  expect(tell({ rounds: 2, title: "Refund button" })).toEqual({ ok: true, message: { type: "multiplayer-state", v, sessions: [fact] } });
});

test("nothing to say still parses: no multiplayer sessions, no invitations, a turn that ended with nothing new", () => {
  for (const message of [{ type: "multiplayer-state", v, sessions: [] }, { type: "multiplayer-invitations", v, waiting: [] }]) expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
  const ended = { type: "multiplayer-said", v, multiplayer: id, said: [], turnEnded: true };
  expect(parseDataLayerMessage(ended)).toEqual({ ok: true, message: ended });
});

test("a blocker and a different approach give their reason; a heads-up and a question needn't", () => {
  const send = (kind: string, reason?: string) => parseDataLayerMessage({ ...fromSession["multiplayer-send-point"][0], kind, reason });
  for (const kind of ["blocker", "different-approach"]) {
    expect(send(kind)).toMatchObject({ ok: false });
    expect(send(kind, "The payment API refuses it.")).toMatchObject({ ok: true });
  }
  for (const kind of ["heads-up", "question"]) expect(send(kind)).toMatchObject({ ok: true });
});

test("only a proven blocker gives choices, two to MAX_MULTIPLAYER_CHOICES of them, each with its own label", () => {
  const give = (change: object) => parseDataLayerMessage({ ...fromSession["multiplayer-give-outcome"][0], ...change });
  const choices = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Way ${i + 1}`, description: "What it is." }));
  expect(give({ choices: choices(2) })).toMatchObject({ ok: true });
  expect(give({ choices: choices(MAX_MULTIPLAYER_CHOICES) })).toMatchObject({ ok: true });
  for (const wrong of [{ choices: choices(1) }, { choices: choices(MAX_MULTIPLAYER_CHOICES + 1) }, { choices: [choices(1)[0], choices(1)[0]] }, { outcome: "turned-down", choices: choices(2) }]) expect(give(wrong)).toMatchObject({ ok: false });
});

test("the owner's choice, told to their agent, comes with their words; no other outcome claims them", () => {
  const give = (change: object) => parseDataLayerMessage({ ...fromSession["multiplayer-give-outcome"][0], proof: undefined, ...change });
  expect(give({ outcome: "owner-chose", ownerSaid: "go with Sam's", choice: "Sam's way" })).toMatchObject({ ok: true });
  expect(give({ outcome: "owner-chose", ownerSaid: "neither, drop the button" })).toMatchObject({ ok: true });
  for (const wrong of [{ outcome: "owner-chose", choice: "Sam's way" }, { outcome: "used", ownerSaid: "go with Sam's" }, { outcome: "used", choice: "Sam's way" }]) expect(give(wrong)).toMatchObject({ ok: false });
});

test("what was said has its text, or says it is withheld, never both or neither", () => {
  const say = (one: object, n = 1) => parseDataLayerMessage({ type: "multiplayer-said", v, multiplayer: id, said: Array.from({ length: n }, () => one) });
  expect(say({ ...said, text: "x".repeat(MAX_MULTIPLAYER_SAID_LENGTH), cut: true }, MAX_MULTIPLAYER_SAID)).toMatchObject({ ok: true });
  for (const wrong of [{ ...said, withheld: true }, { ...said, text: undefined }, { ...said, text: "x".repeat(MAX_MULTIPLAYER_SAID_LENGTH + 1) }]) expect(say(wrong)).toMatchObject({ ok: false });
  expect(say(said, MAX_MULTIPLAYER_SAID + 1)).toMatchObject({ ok: false });
});

test("each text a person or an agent writes has its limit, once trimmed", () => {
  const invite = fromSession["multiplayer-invite"][0];
  const sendPoint = { ...fromSession["multiplayer-send-point"][0], reason: "Why." };
  for (const [message, field, max] of [
    [invite, "view", MAX_MULTIPLAYER_VIEW_LENGTH],
    [invite, "title", MAX_MULTIPLAYER_TITLE_LENGTH],
    [invite, "summary", MAX_MULTIPLAYER_SUMMARY_LENGTH],
    [invite, "brief", MAX_MULTIPLAYER_BRIEF_LENGTH],
    [sendPoint, "text", MAX_MULTIPLAYER_WORDS_LENGTH],
    [sendPoint, "reason", MAX_MULTIPLAYER_WORDS_LENGTH],
  ] as const) {
    expect(parseDataLayerMessage({ ...message, [field]: "x".repeat(max) })).toMatchObject({ ok: true });
    for (const wrong of ["  ", "x".repeat(max + 1)]) expect(parseDataLayerMessage({ ...message, [field]: wrong })).toMatchObject({ ok: false });
  }
});

test("a colleague's session starts in a folder, on a branch or in another place if named, with the runner's brief and nothing else", () => {
  const { multiplayer, ...ordinary } = drive;
  for (const more of [{ branch: "refunds" }, { mode: "terminal" }, { mode: "orca", branch: "refunds" }, { mode: "driven" }]) expect(parseOfficeServerMessage({ ...drive, ...more })).toMatchObject({ ok: true });
  for (const wrong of [{ folder: undefined }, { instruction: "Do this." }, { mode: "desktop" }, { mode: "headless" }, { hidden: true }, { room: "room:claude-code:s1", roomSessions: ["claude-code:s1"] }]) expect(parseOfficeServerMessage({ ...drive, ...wrong })).toMatchObject({ ok: false });
  // Without `multiplayer` the rules are the ones they were.
  expect(parseOfficeServerMessage({ ...ordinary, instruction: "Fix the tests." })).toMatchObject({ ok: true });
  expect(parseOfficeServerMessage({ ...ordinary, mode: "terminal" })).toMatchObject({ ok: false });
  expect(multiplayer.session).toBe(uuid);
});
