// Isoplan's footer in every state, as Codex itself draws it: on a wide window, a narrow one and short ones.

import os from "node:os";
import path from "node:path";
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
const listOf = (title: string, ...labels: string[]): ShownList => ({ screen: { title, said: null, detail: [], link: null, field: null, items: labels.map((label) => ({ label, settingChange: null })) }, page: 0, confirm: null });
const list = listOf("Add a repo to Acme", "This repo (team/app)", "Type a repo…", "Back");
const people = listOf("People", "Invite someone", "ana@team.example · member · new", "bo@team.example · member · new", "Kim · member · joined", "lee@team.example · member · invited", "mo@team.example · member · new", "Sam · admin · joined", "Back");
const HOW_TO = "Type their email in the prompt, then Enter. You confirm it, then get a link to send them.";
const invite: ShownList = { ...list, screen: { ...listOf("Invite by email", "Back").screen, field: { typed: "", text: HOW_TO } } };
/** The longest there can be: what the person has to do may be at its end. */
const SENTENCE = "Sam rounds each line and I round the sum. I kept both of them: please agree with Sam which one of the two you will keep.";
const TITLE = "Round every line of the cart to pennies.";
const NUMBERS = ["1 Take it", "2 Remind me later", "3 Reject"];

/** Codex's own item; an older one writes the name with a hyphen. */
const MODEL = "GPT-6 Sol medium";

/** Never parted by the end of a row, unlike a sentence. */
const TOGETHER = [...NUMBERS, "See summary", "then Enter", "▮▮▯ medium", "0. Back", "1. This repo (team/app)", "2. Type a repo…", "page 1 of 2", "8. Next"];

/**
 * Each state, with what must be read of it: what a window with room for one row must still show, and the
 * rest. `narrow`: what is read of it on a window of 50 columns, where not all there is has room.
 */
const STATES: [string, Partial<Shown>, first: string[], then?: string[], narrow?: string[]][] = [
  ["no office heard yet", { ...base, offices: new Map() }, ["ready"]],
  ["connected", base, ["Acme ✓"]],
  ["the first time", { ...base, isFirst: true }, ["Acme ✓", "$isoplan:handover"], ["$isoplan:settings"]],
  ["a handover to take", { ...base, ...waiting() }, ["Handover from Sam", ...NUMBERS], ["then Enter", "See summary", "Cart rounding · app"]],
  ["a handover with the longest title", { ...base, ...waiting({ title: TITLE }) }, ["Handover from Sam", ...NUMBERS], ["See summary", TITLE], ["See summary", "Round every line"]],
  ["a handover from someone with a long name", { ...base, ...waiting({ title: TITLE, from: "Bartholomew Featherstone" }) }, ["Handover from Bartholomew Featherstone", "1 Take it"], [...NUMBERS, "See summary", TITLE], [...NUMBERS, "See summary", "Round every line"]],
  ["a handover, and hooks not approved", { ...base, ...waiting(), hooks: "not-approved" }, ["Handover from Sam", "close Codex"], ['choose "Trust all and continue"']],
  ["a handover of another repo", { ...base, ...waiting({ here: false }) }, ["Handover from Sam waiting"], ["Cart rounding · start a new session in app to take it", "or type $isoplan:menu for its summary"]],
  ["a rejected handover", { ...base, rejected: [{ id: "h", by: "Kim", repo: "app", reason: "I am away this week" }] }, ["Kim rejected your handover in app"], ["I am away this week"]],
  ["a conflict", { ...base, conflict: { title: "Cart rounding", severity: "medium", summary: "Kept both.", with: "Sam", file: "cart.ts" } }, ["Conflict resolved with Sam's agent", "▮▮▯ medium"], ["Kept both."]],
  ["a conflict with the longest sentence", { ...base, conflict: { title: "Cart total rounding", severity: "high", summary: SENTENCE, with: "Sam", file: "cart.ts" } }, ["Conflict with Sam", "▮▮▮ high"], [SENTENCE], ["Sam rounds each line and I round the sum."]],
  ["a list", { ...base, list }, ["Add a repo to Acme", "0. Back", "1. This repo (team/app)"], ["2. Type a repo…"]],
  ["a long list", { ...base, list: people }, ["People", "0. Back", "page 1 of 2", "8. Next"], ["1. Invite someone", "2. ana@team.example · member · new", "3. bo@team.example · member · new", "4. Kim · member · joined"], ["1. Invite someone", "2. ana@team.example", "3. bo@team.example", "4. Kim"]],
  ["a line to type", { ...base, list: invite }, ["Invite by email", "Type their email in the prompt, then Enter."], [HOW_TO, "0. Back"]],
  ["a code to type", { ...base, list: { ...list, confirm: { question: "Add team/app to Acme?", code: "4831" } } }, ["Type 4831 to confirm"], ["Add team/app to Acme?"]],
  ["pairing", { ...base, offices: offices("pairing"), pairings: new Map([[OFFICE, { type: "pair", server: OFFICE, label: "Acme", url: PAIRING }]]) } as Partial<Shown>, ["Acme: Pair this machine:"], [PAIRING]],
  ["Isoplan's app isn't running", { ...base, app: "down" }, ["this session isn't reaching the office"], ["starting it"]],
];

test("every state is read whole in a wide window, a narrow one and one 16 rows high, and in one 10 rows high what matters most", async () => {
  const { rows } = await footerStates();
  for (const [name, state, first, then = [], narrow = then] of STATES) {
    const at = async (cols: number, high: number) => ({ size: `${name} at ${cols} by ${high}`, drawn: await rows(state, { cols, rows: high }) });
    for (const [{ size, drawn }, most, texts] of [
      [await at(120, 36), 3, [...first, ...then, MODEL]],
      [await at(80, 30), 3, [...first, ...then, MODEL]],
      [await at(50, 30), 3, [...first, ...narrow]],
      [await at(80, 16), 2, first],
      [await at(80, 10), 1, first],
    ] as const) {
      expect(drawn[0], size).toMatch(/^Isoplan {2}\S/);
      expect(drawn.length, `${size}:\n${drawn.join("\n")}`).toBeLessThanOrEqual(most);
      const all = `${drawn.join(" ")}\n${drawn.join("")}`.replaceAll("GPT-6-Sol", "GPT-6 Sol");
      const missing = texts.filter((text) => !all.includes(text));
      const parted = TOGETHER.filter((text) => all.includes(text) && !drawn.some((row) => row.includes(text)));
      expect({ missing, parted }, `${size}:\n${drawn.join("\n")}`).toEqual({ missing: [], parted: [] });
    }
  }
}, 400_000);

test("a handover waiting elsewhere is whole beside a conflict's notice, which gives way first, and an open list has its first choices at once, also in a narrow window", async () => {
  const { rows } = await footerStates();
  const conflict = { title: "Cart rounding", severity: "medium", summary: "Kept both.", with: "Kim", file: "cart.ts" } as const;
  const menu = listOf("Handover from Kim: Refund button · app", "Take it", "Remind me later", "Reject", "Open summary", "Settings", "Close");
  for (const cols of [80, 50]) {
    const beside = (await rows({ ...base, ...waiting({ here: false }), conflict }, { cols, rows: 30 })).join(" ");
    for (const text of ["Handover from Sam waiting: ", "start a new session in app to take it", "or type $isoplan:menu for its summary", ...(cols === 80 ? ["Conflict resolved", "▮▮▯ medium"] : [])]) expect(beside, `${cols}: ${text}`).toContain(text);
    const open = (await rows({ ...base, list: menu }, { cols, rows: 30 })).join(" ");
    expect(open, String(cols)).toMatch(/^Isoplan {2}Handover from Kim: Refund button · app\s+0\. Close\s+1\. Take it\s+2\. Remind me later\s+3\. Reject\s+4\. Open summary/);
  }
}, 120_000);

test("Codex's own items are beside Isoplan's words where there is room for all of them, as one line that Codex would write itself, and never one of them alone on a row", async () => {
  const { kit, codex, rows } = await footerStates();
  const folder = path.join("~", path.relative(os.userInfo().homedir, kit.computer.repo));
  const own = `${MODEL} · ${folder}`;
  for (const [cols, drawn] of [[120, [`Isoplan  Acme ✓  ${own}`]], [70, ["Isoplan  Acme ✓", own]]] as const) expect(await rows(base, { cols, rows: 30 }).then((all) => all.map((row) => row.replace("GPT-6-Sol", "GPT-6 Sol")))).toEqual(drawn);
  // Told apart as in Codex's own: the model in its colour, and what is between them dim.
  expect(codex.colorOf(MODEL)).not.toBe(null);
  expect(codex.colorOf("· ~")).toBe("#7f7f7f");
}, 120_000);

test("colour is Isoplan's name and how the session stands with it, and a conflict's meter, by how bad it is; the words need none", async () => {
  const { codex, rows } = await footerStates();
  const conflict = { title: "Cart rounding", summary: "Kept both.", with: "Sam", file: "cart.ts" } as const;
  const meter: Record<string, unknown> = {};
  for (const [severity, bars] of [["low", "▮▯▯"], ["medium", "▮▮▯"], ["high", "▮▮▮"]] as const) {
    expect((await rows({ ...base, conflict: { ...conflict, severity } })).join(" ")).toContain(`${bars} ${severity}`);
    meter[severity] = codex.colorOf(bars);
    expect(codex.colorOf(severity === "high" ? "Conflict with Sam" : "Conflict resolved with Sam's agent")).toBe(null);
  }
  expect(new Set(Object.values(meter)).size).toBe(3);
  expect(Object.values(meter)).not.toContain(null);
  await rows({ ...base, ...waiting() });
  expect(codex.colorOf("Isoplan")).toBe("#7aa7f5");
  for (const plain of ["Handover from Sam", ...NUMBERS]) expect(codex.colorOf(plain), plain).toBe(null);
});

test("the plugin's version is after the offices, with a newer one in brackets, all in Isoplan's blue and whole in a narrow window too", async () => {
  const { codex, rows } = await footerStates();
  const active = "1.2.0";
  for (const [versions, said] of [
    [{ active, installed: null, available: null, isOutdated: false }, "v1.2.0"],
    [{ active, installed: active, available: "1.3.0", isOutdated: false }, "v1.2.0 (v1.3.0 available)"],
    [{ active, installed: "1.3.0", available: null, isOutdated: false }, "v1.2.0 (v1.3.0 installed, close Codex and open it again to enable it)"],
  ] as const)
    for (const cols of [120, 50]) {
      expect((await rows({ ...base, versions }, { cols, rows: 30 })).join(" ").replace(/\s+/g, " "), `${cols}`).toContain(`Isoplan Acme ✓ ${said}`);
      for (const word of ["Isoplan", "Acme ✓", "v1.2.0"]) expect(codex.colorOf(word), `${cols}: ${word}`).toBe("#7aa7f5");
    }
}, 120_000);

test.for<[Approvals, object]>([
  ["never", { approvals: "never" }],
  ["on-request", { approvals: "on-request", reviewer: "user" }],
  ["auto-review", { approvals: "on-request", reviewer: "auto-review" }],
])("with approvals set to %s the footer is the same, and Codex says which they are", async ([approvals, seen]) => {
  const states = await footerStates({ approvals, sandbox: "workspace-write" });
  expect((await states.rows({ ...base, ...waiting() })).join(" ")).toContain([...NUMBERS, "then Enter"].join("  "));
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
