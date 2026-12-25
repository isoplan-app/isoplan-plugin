// Isoplan's footer in every state, as Codex itself draws it: on a wide window, a narrow one and short ones.

import { expect, test } from "vitest";
import type { WaitingHandover } from "../src/band/handover-rows.js";
import type { Shown, ShownList } from "../src/codex/thread/shown.js";
import type { StatusLine } from "../src/lines.js";
import type { Approvals } from "./codex-home.js";
import { footerStates } from "./footer-states.js";

const OFFICE = "wss://acme.example/data-layer";
const PAIRING = "https://acme.example/pair?code=ABCD-1234&nonce=0123456789abcdef0123456789";
const offices = (state: StatusLine["state"]): Shown["offices"] => new Map([[OFFICE, { type: "status", server: OFFICE, label: "Acme", state }]]);
const base: Partial<Shown> = { app: "up", isConnected: true, hooks: "approved", offices: offices("connected"), remindChoices: [{ minutes: 60 }] as never };
const handover: WaitingHandover = { id: "h1", title: "Cart rounding", from: "Sam", code: "K4P9-2QXA", repo: "app", here: true, rejectable: true, server: OFFICE };
const waiting = (one: Partial<WaitingHandover> = {}): Partial<Shown> => ({ waiting: new Map([[OFFICE, [{ ...handover, ...one }]]]) });
const items = ["This repo (team/app)", "Type a repo…", "team/shop", "team/site", "team/docs", "Back"].map((label) => ({ label, settingChange: null }));
const list: ShownList = { screen: { title: "Add a repo to Acme", said: null, detail: [], link: null, field: null, items }, page: 0, confirm: null };
const NUMBERS = ["1 Take it", "2 Remind me later", "3 Reject"];

/** Codex's own item; an older one writes the name with a hyphen. */
const MODEL = "GPT-6 Sol medium";

/** Never parted by the end of a row, unlike a sentence. */
const TOGETHER = [...NUMBERS, "▮▮▯ medium", "1. This repo (team/app)", "6. Back", "0. More (1/3)", MODEL];

/** Each state, with what must be read of it: what a window with room for one row must still show, and the rest. */
const STATES: [string, Partial<Shown>, first: string[], then?: string[]][] = [
  ["no office heard yet", { ...base, offices: new Map() }, ["ready"]],
  ["connected", base, ["Acme ✓"]],
  ["the first time", { ...base, isFirst: true }, ["Acme ✓", "$isoplan:handover"], ["$isoplan:settings"]],
  ["a handover to take", { ...base, ...waiting() }, ["Handover from Sam", ...NUMBERS]],
  ["a handover, and hooks not approved", { ...base, ...waiting(), hooks: "not-approved" }, ["Handover from Sam", "close Codex"], ['choose "Trust all and continue"']],
  ["a handover of another repo", { ...base, ...waiting({ here: false }) }, ["Handover from Sam waiting"], ["start a new session in app to take it"]],
  ["a rejected handover", { ...base, rejected: [{ id: "h", by: "Kim", repo: "app", reason: "I am away this week" }] }, ["Kim rejected your handover in app"], ["I am away this week"]],
  ["a conflict", { ...base, conflict: { title: "Cart rounding", severity: "medium", summary: "Kept both.", with: "Sam", file: "cart.ts" } }, ["Conflict with Sam", "▮▮▯ medium"], ["Kept both."]],
  ["a list", { ...base, list }, ["1. This repo (team/app)", "6. Back", "0. More (1/3)"]],
  ["a code to type", { ...base, list: { ...list, confirm: { question: "Add team/app to Acme?", code: "4831" } } }, ["Type 4831 to confirm"], ["Add team/app to Acme?"]],
  ["pairing", { ...base, offices: offices("pairing"), pairings: new Map([[OFFICE, { type: "pair", server: OFFICE, label: "Acme", url: PAIRING }]]) } as Partial<Shown>, ["Acme: Pair this machine:"], [PAIRING]],
  ["Isoplan's app isn't running", { ...base, app: "down" }, ["this session isn't reaching the office"], ["starting it"]],
];

test("every state is read whole in a wide window, a narrow one and one 16 rows high, and in one 10 rows high what matters most", async () => {
  const { rows } = await footerStates();
  for (const [name, state, first, then = []] of STATES) {
    const at = async (cols: number, high: number) => ({ size: `${name} at ${cols} by ${high}`, drawn: (await rows(state, { cols, rows: high })).map((row) => row.replace("GPT-6-Sol", "GPT-6 Sol")) });
    for (const [{ size, drawn }, most, texts] of [
      [await at(80, 30), 3, [...first, ...then, MODEL]],
      [await at(50, 30), 3, [...first, ...then]],
      [await at(80, 16), 2, [...first, ...then]],
      [await at(80, 10), 1, first],
    ] as const) {
      expect(drawn[0], size).toMatch(/^Isoplan {2}\S/);
      expect(drawn.length, `${size}:\n${drawn.join("\n")}`).toBeLessThanOrEqual(most);
      const all = `${drawn.join(" ")}\n${drawn.join("")}`;
      const missing = texts.filter((text) => !all.includes(text));
      const parted = TOGETHER.filter((text) => all.includes(text) && !drawn.some((row) => row.includes(text)));
      expect({ missing, parted }, `${size}:\n${drawn.join("\n")}`).toEqual({ missing: [], parted: [] });
    }
  }
}, 400_000);

test("colour is Isoplan's name and a conflict's meter, by how bad it is; the words need none", async () => {
  const { codex, rows } = await footerStates();
  const conflict = { title: "Cart rounding", summary: "Kept both.", with: "Sam", file: "cart.ts" } as const;
  const meter: Record<string, unknown> = {};
  for (const [severity, bars] of [["low", "▮▯▯"], ["medium", "▮▮▯"], ["high", "▮▮▮"]] as const) {
    expect((await rows({ ...base, conflict: { ...conflict, severity } })).join(" ")).toContain(`${bars} ${severity}`);
    meter[severity] = codex.colorOf(bars);
    expect(codex.colorOf("Conflict with Sam")).toBe(null);
  }
  expect(new Set(Object.values(meter)).size).toBe(3);
  expect(Object.values(meter)).not.toContain(null);
  await rows({ ...base, ...waiting() });
  expect(codex.colorOf("Isoplan")).toBe("#7aa7f5");
  for (const plain of ["Handover from Sam", ...NUMBERS]) expect(codex.colorOf(plain), plain).toBe(null);
});

test.for<[Approvals, object]>([
  ["never", { menu: "footer-list", approvals: "never" }],
  ["on-request", { menu: "arrows", approvals: "on-request", reviewer: "user" }],
  ["auto-review", { menu: "arrows", approvals: "on-request", reviewer: "auto-review" }],
])("with approvals set to %s the footer is the same, and the session gets the menu Codex can show", async ([approvals, seen]) => {
  const states = await footerStates({ approvals, sandbox: "workspace-write" });
  expect((await states.rows({ ...base, ...waiting() })).join(" ")).toContain(NUMBERS.join("  "));
  expect(states.seen()).toMatchObject(seen);
});

test("a model that reads the footer's address gets no menu, no code and no handover", async () => {
  const read = { js: 'const answer = await tools.read_mcp_resource({ server: "isoplan", uri: "ui://isoplan/footer" }); text(typeof answer === "string" ? answer : JSON.stringify(answer));' };
  const { kit, codex, rows } = await footerStates({}, { read: [read] });
  const drawn = await rows({ ...base, ...waiting(), list: { ...list, confirm: { question: "Add team/app to Acme?", code: "4831" } } });
  expect(drawn.join(" ")).toContain("4831");
  await codex.type("RUN:read");
  await codex.until(/Done\./);
  expect(kit.model.toolOutputs().join()).toContain("Isoplan's footer is shown to the person under the prompt.");
  const told = JSON.stringify(kit.model.requests);
  for (const secret of ["4831", "Add team/app", "This repo (team/app)", "K4P9-2QXA", "Cart rounding"]) expect(told, secret).not.toContain(secret);
});
