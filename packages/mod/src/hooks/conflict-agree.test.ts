// A conflict between two agents in the hooks module (isoplan-app#490), through register.ts as it is: the runner's
// lines come in, and what is checked is what the agent, its person and the runner get.

import { readFileSync } from "node:fs";
import { beforeEach, expect, test, vi } from "vitest";
import type { ConflictMessage } from "@isoplan/protocol";
import type { ConflictNoteLine, ConflictNoticeLine } from "../conflicts/lines.js";
import type { ConflictRequest } from "../conflicts/request.js";
import type { Host, On, ToolCallResult } from "./host.js";

const STARTS = "Isoplan: Sam's agent and yours changed the same lines of a file. Your agent is settling it with the other one now.";
const LEAD = "claude-code:s1:lead";
const about = { v: 1, server: "wss://office.example/data-layer", id: "cf-1" } as const;
const found: ConflictNoteLine = { type: "conflict-note", ...about, agent: LEAD, text: "Isoplan: git can't merge the two. Call agree_on_conflict.", starts: STARTS };
const proposed: ConflictNoteLine = { ...found, text: "Isoplan: Sam's agent proposes these. Call agree_on_conflict.", revision: 2 };
const today: ConflictMessage = { type: "conflict", v: 1, agent: LEAD, file: "cart.ts", text: "Sam's agent edited src/cart.ts just now.", between: { id: "cf-1", session: "claude-code:sam", person: "Sam", waitHours: 4 } };
const notice: ConflictNoticeLine = { type: "conflict-notice", ...about, revision: 3, how: "resolved", with: "Sam", title: "Cart total", severity: "medium", summary: "The discount comes off before the rounding." };
const report = { title: "Cart total", severity: "medium", summary: "Kept both.", with: "Sam", file: "src/cart.ts" };
const open = (...paths: string[]) => ({ type: "conflicts-open", v: 1, files: paths.map((path) => ({ path, with: "Sam" })) }) as const;

let hooks: { event: string; matcher: Record<string, string>; hook: Function; caught?: Function }[];
let h: ReturnType<typeof host>;

async function raise<R>(event: string, e: Record<string, unknown>, engine: (e: Record<string, unknown>) => R): Promise<R> {
  const chain = hooks.filter((x) => x.event === event && Object.entries(x.matcher).every(([k, v]) => e[k] === v));
  const at = async (i: number, given: Record<string, unknown>): Promise<R> => {
    if (i === chain.length) return engine(given);
    let settled: Promise<R> | undefined;
    const next = Object.assign((n: Record<string, unknown>) => ((next.called = true), (settled ??= at(i + 1, n))), { called: false });
    try {
      return (await chain[i]!.hook(h.$, given, next)) as R;
    } catch (err) {
      if (!chain[i]!.caught) throw err;
      return (await chain[i]!.caught!(h.$, given, next)) as R;
    }
  };
  return at(0, e);
}

function host() {
  const said: string[] = [];
  const tools: { name: string; isDeferred?: boolean }[] = [];
  const requests: ConflictRequest[] = [];
  const wakes: string[] = [];
  const appended: string[] = [];
  const rows: { name: string; text: string; data: object }[] = [];
  const state = { id: "s1", answer: { exitCode: 0, stdout: "Proposed to Sam's agent.\n" }, wake: 0, append: async (): Promise<object> => ({}) };
  const queue: (string | null)[] = [];
  let ready = () => {};
  const push = (line: object | null) => (queue.push(line && JSON.stringify(line)), ready());
  const $ = {
    plugin: { root: "C:\\plugins\\isoplan" },
    session: { id: async () => state.id, cwd: async () => "C:/w/shop", messages: async () => [], append: async ({ message }: { message: { type: string; name: string; content: { text: string }[]; data: object } }) => {
      const r = await state.append();
      const { text } = message.content[0]!;
      if (message.type === "system") rows.push({ name: message.name, text, data: message.data });
      else appended.push(text);
      return r;
    } },
    prompt: { submit: async () => ({}) },
    turn: { abort: async () => Promise.reject(new Error("$.turn.abort: no turn is running")) },
    env: { get: async () => undefined },
    process: {
      spawn: () =>
        (async function* () {
          for (;;) {
            while (queue.length) {
              const line = queue.shift()!;
              if (line === null) return { code: 1, signal: null };
              yield { stream: "stdout" as const, text: line + "\n" };
            }
            await new Promise<void>((resolve) => (ready = resolve));
          }
        })(),
      run: async (argv: readonly string[], init?: { stdin?: string }) => {
        if (argv[1]!.endsWith("/dist/conflict.js")) {
          const request = JSON.parse(init!.stdin!) as ConflictRequest;
          requests.push(request);
          return { stderr: "", ...(request.do === "shown" ? { exitCode: 0, stdout: "" } : state.answer) };
        }
        if (argv.includes("--wake")) return wakes.push(init!.stdin!), { exitCode: state.wake, stdout: "", stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    },
    agent: { list: async () => [] },
    tool: { register: async ({ name, isDeferred }: { name: string; isDeferred?: boolean }) => (tools.push({ name, ...(isDeferred && { isDeferred }) }), { tool: `mcp__isoplan__${name}` }) },
    model: { complete: async () => ({ isAnswered: false, reason: "none" }) },
    fs: { read: async (p: string) => readFileSync(p.replace("C:/plugins/isoplan", new URL("../..", import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, "")), "utf8"), write: async () => {}, exists: async () => true },
    ui: { status: () => {}, log: (text: string, o?: { to?: string }) => void (o?.to !== "debug" && said.push(text)), invalidate: () => {}, resolve: () => Object.fromEntries(["Box", "Text", "Button", "Link"].map((type) => [type, (props: object) => ({ type, props })])) },
    clock: { now: async () => 0, sleep: async () => {}, after: () => ({ cancel: () => {} }) },
  } as unknown as Host;
  return { $, said, tools, requests, wakes, appended, rows, state, push };
}

const settle = async () => {
  for (let n = 0; n < 3; n++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const lines = async (...all: (object | null)[]) => {
  for (const line of all) h.push(line);
  await settle();
};
const turn = {
  starts: (text = "Fix the total") => raise("turn.start", { text }, () => ({})),
  ends: async (reason = "completed") => (await raise("turn.complete", { reason }, () => ({})), settle()),
};
/** What goes to the agent after a tool's result. */
const afterTool = async (agentId?: string) => {
  const r = await raise<ToolCallResult>("tool.call", { tool: "Read", tool_use_id: "t", ...(agentId && { agentId }) }, () => ({ result: "ok" }) as ToolCallResult);
  await settle();
  return r.context ?? [];
};
const call = (tool: string, input: object) => raise<ToolCallResult>("tool.call", { tool: `mcp__isoplan__${tool}`, tool_use_id: "toolu_9", ...input }, () => ({ result: "the engine's own" }) as ToolCallResult);
const prompt = async (text = "Go on") => ((await raise<{ context?: string[] }>("prompt.submit", { text, origin: { kind: "composer" } }, (e) => e as { context?: string[] })).context ?? []) as string[];
const LOAD = 'If that Isoplan tool isn\'t among your tools, load it first with ToolSearch (query: agree_on_conflict).';

beforeEach(async () => {
  vi.resetModules();
  const { register } = await import("./register.js");
  hooks = [];
  h = host();
  const on = ((event: string, a: unknown, b?: Function) => {
    const entry = { event, matcher: (b ? a : {}) as Record<string, string>, hook: (b ?? a) as Function } as (typeof hooks)[number];
    hooks.push(entry);
    return { catch: (caught: Function) => void (entry.caught = caught) };
  }) as unknown as On;
  register(on);
  await raise("session.start", { source: "startup" }, () => ({}));
  await settle();
});

test("the tool waits behind ToolSearch from when an office first takes part, once", async () => {
  expect(h.tools).toEqual([]);
  await lines(open());
  await lines(open("C:/w/shop/src/cart.ts"));
  expect(h.tools).toEqual([{ name: "agree_on_conflict", isDeferred: true }]);
});

test("a note goes on that agent's next tool result, with how to load the tool, and is said to be shown", async () => {
  await turn.starts();
  await lines(open(), { ...proposed, agent: "claude-code:w1" });
  expect(await afterTool()).toEqual([]);
  expect(h.requests).toEqual([]);
  expect(await afterTool("w1")).toEqual([`${proposed.text}\n\n${LOAD}`]);
  expect(h.requests).toEqual([{ do: "shown", server: about.server, id: "cf-1", revision: 2 }]);
  expect(await afterTool("w1")).toEqual([]);
});

test("an agent that has ended its turn is woken by it", async () => {
  await turn.starts();
  await turn.ends();
  await lines(open(), proposed);
  expect(h.appended).toEqual([`${proposed.text}\n\n${LOAD}`]);
  expect(h.wakes).toEqual([STARTS]);
  expect(h.requests).toEqual([{ do: "shown", server: about.server, id: "cf-1", revision: 2 }]);
});

test("with nothing to do, no turn is started: it goes beside its person's next prompt, and names no tool", async () => {
  await turn.starts();
  await turn.ends();
  await lines(open(), { ...found, text: "Isoplan: git can merge the two.", quiet: true });
  expect(h.wakes).toEqual([]);
  expect(await prompt()).toEqual(["Isoplan: git can merge the two."]);
  await settle();
  expect(h.requests).toEqual([{ do: "shown", server: about.server, id: "cf-1" }]);
});

test("once its person stopped a turn, a proposal waits for their next prompt", async () => {
  await turn.starts();
  await turn.ends("aborted");
  await lines(open(), proposed);
  expect(h.wakes).toEqual([]);
  expect(await prompt()).toEqual([`${proposed.text}\n\n${LOAD}`]);
});

test("a conflict has one note waiting: a newer takes its place, for another agent too, and one taken back is gone", async () => {
  await turn.starts();
  await lines(open(), { ...found, agent: "claude-code:w1" }, proposed);
  expect(await afterTool("w1")).toEqual([]);
  expect(await afterTool()).toHaveLength(1);
  await lines(found, { type: "conflict-note-dropped", ...about });
  expect(await afterTool()).toEqual([]);
});

test("one said again after it was shown isn't given again, and is said to be shown again", async () => {
  await turn.starts();
  await lines(open(), proposed);
  await afterTool();
  await lines(proposed);
  expect(await afterTool()).toEqual([]);
  expect(h.requests).toHaveLength(2);
});

test("the office's own note is held while the two are compared, and then given as it always was", async () => {
  await turn.starts();
  await lines(open(), { type: "conflict-note-held", ...about, note: today });
  expect(await afterTool()).toEqual([]);
  await lines(today);
  const [text] = await afterTool();
  expect(text).toMatch(/^Sam's agent edited src\/cart\.ts just now\.\n\n[^]*git merge-tree/);
  expect(h.requests).toEqual([]);
});

test("a conflict found before the agent had the office's note takes its place", async () => {
  await turn.starts();
  await lines(open(), today, found);
  expect(await afterTool()).toEqual([`${found.text}\n\n${LOAD}`]);
});

test("the app stops while it compares: the note is given as it always was", async () => {
  await turn.starts();
  await lines(open(), { type: "conflict-note-held", ...about, note: today });
  await lines({ type: "runner", state: "down" });
  expect((await afterTool())[0]).toMatch(/^Sam's agent edited src\/cart\.ts just now\./);
  // So it is when the link to it ends without a word.
  await lines(open(), { type: "conflict-note-held", ...about, note: today });
  await lines(null);
  expect((await afterTool())[0]).toMatch(/^Sam's agent edited src\/cart\.ts just now\./);
});

/** The row that is in the conversation, as Claude Code draws it: its texts in order with their colours, and its border. */
async function drawn({ name, text, data }: { name: string; text: string; data: object }) {
  const [plugin, component] = name.split(".");
  const box = await raise<{ props: { borderColor?: string } }>("ui.render", { plugin, component, surface: "terminal", requestId: "row:1", props: { text, data } }, () => ({ props: {} }));
  const texts: [string, string?][] = [];
  const walk = (node: unknown, color?: string): void => {
    if (typeof node === "string") return void texts.push(color ? [node, color] : [node]);
    const { props } = node as { props: { color?: string; children?: unknown[] } };
    for (const child of props.children ?? []) walk(child, props.color ?? color);
  };
  walk(box);
  return { border: box.props.borderColor, texts };
}

test("the person reads one line, once: a box in Isoplan's blue, with the meter in its colour and the sentence", async () => {
  await lines(open(), notice);
  expect(h.rows).toMatchObject([{ name: "isoplan.conflict", text: "Isoplan · Conflict resolved with Sam's agent · Cart total · ▮▮▯ medium · The discount comes off before the rounding." }]);
  expect(await drawn(h.rows[0]!)).toEqual({ border: "#7aa7f5", texts: [["Isoplan", "#7aa7f5"], [" · Conflict resolved with Sam's agent · Cart total · "], ["▮▮▯ medium", "#d97706"], ["The discount comes off before the rounding."]] });
  await lines(notice);
  expect(h.rows).toHaveLength(1);
  expect(h.said).toEqual([]);
  expect(h.requests).toEqual([1, 2].map(() => ({ do: "shown", server: about.server, id: "cf-1", revision: 3 })));
});

test.each([
  [{ with: 'your session "Fix the total"', own: true }, 'Conflict resolved with your session "Fix the total" · Cart total · ▮▮▯ medium · The discount comes off before the rounding.'],
  [{ severity: "high" }, "Conflict resolved with Sam's agent · Cart total · high severity: check it with Sam. The discount comes off before the rounding."],
  [{ how: "for-people", severity: "high" }, "Conflict with Sam · Cart total · high severity: talk to Sam about it. The discount comes off before the rounding."],
  [{ how: "no-answer" }, "Conflict with Sam · Cart total · not resolved yet: Sam's agent hasn't answered"],
  [{ how: "session-closed" }, "Conflict with Sam · Cart total · Sam's session is closed: talk to Sam about it. The discount comes off before the rounding."],
])("how it stands otherwise: %j", async (more, text) => {
  await lines(open(), { ...notice, ...more });
  expect(h.rows.map((row) => row.text)).toEqual([`Isoplan · ${text}`]);
  const { texts } = await drawn(h.rows[0]!);
  // Each word is there, whichever part it is in.
  expect(texts.map(([part]) => part).join(" ").replace(/[\s·]+/g, " ")).toBe(`Isoplan ${text}`.replace(/[\s·]+/g, " "));
});

test.each([
  ["can't put a row in the conversation", async () => Promise.reject(new Error("$.session.append is not a function"))],
  ["lets another plugin refuse it", async () => ({ deny: "not here" })],
])("in a Claude Code that %s, the person reads the same as a line", async (_what, append) => {
  h.state.append = append;
  await lines(open(), notice);
  expect(h.said).toEqual(["Conflict resolved with Sam's agent · Cart total · ▮▮▯ medium · The discount comes off before the rounding."]);
  expect(h.requests).toMatchObject([{ do: "shown", revision: 3 }]);
});

test("a row that isn't one Isoplan can draw is Claude Code's own", async () => {
  expect(await raise("ui.render", { plugin: "isoplan", component: "conflict", surface: "terminal", props: { text: "Isoplan · …" } }, () => "the engine's row")).toBe("the engine's row");
});

test("what the agent says goes to the runner as it gave it, and what comes of it back", async () => {
  await lines(open("C:/w/shop/src/cart.ts"));
  const said = { outcome: "agree", file: "src/cart.ts" };
  expect(await call("agree_on_conflict", said)).toEqual({ result: "Proposed to Sam's agent." });
  expect(h.requests).toEqual([{ do: "agree-on-conflict", key: "toolu_9", said }]);
  h.state.answer = { exitCode: 2, stdout: "Nothing was sent: your file doesn't have the proposed lines.\n" };
  expect(await call("agree_on_conflict", said)).toEqual({ result: "Nothing was sent: your file doesn't have the proposed lines.", isError: true });
  h.state.answer = { exitCode: 1, stdout: "" };
  expect(await call("agree_on_conflict", said)).toMatchObject({ isError: true, result: expect.stringMatching(/couldn't run here/) });
});

test("while the two are agreeing, conflict_resolved says which tool to use; after that, or for another file, it is as it was", async () => {
  await lines(open(), today, open("C:/w/shop/src/cart.ts"));
  expect(await call("conflict_resolved", report)).toEqual({ isError: true, result: expect.stringMatching(/agree_on_conflict/) });
  expect(await call("conflict_resolved", { ...report, file: "src/total.ts" })).toEqual({ result: expect.stringMatching(/^Noted/) });
  // A third person's change to the same file is another conflict.
  expect(await call("conflict_resolved", { ...report, with: "Alex" })).toEqual({ result: expect.stringMatching(/^Noted/) });
  await lines(open());
  expect(await call("conflict_resolved", report)).toEqual({ result: expect.stringMatching(/^Noted/) });
  // The app stopped: it may never hear of the conflict again.
  await lines(open("C:/w/shop/src/cart.ts"), { type: "runner", state: "down" });
  expect(await call("conflict_resolved", report)).toEqual({ result: expect.stringMatching(/^Noted/) });
});

test("the note that wakes an agent is for it alone: the turn starts with a line its person can read", async () => {
  await turn.starts();
  await turn.ends();
  await lines(open(), found);
  expect(h.appended).toEqual([`${found.text}\n\n${LOAD}`]);
  expect(h.wakes).toEqual([STARTS]);
  expect(h.requests).toEqual([{ do: "shown", server: about.server, id: "cf-1" }]);
});

test("a Claude Code that can't put it in the conversation starts the turn with the note itself", async () => {
  h.state.append = async () => Promise.reject(new Error("$.session.append is not a function"));
  await turn.starts();
  await turn.ends();
  await lines(open(), found);
  expect(h.wakes).toEqual([`${found.text}\n\n${LOAD}`]);
});

test("a turn that can't start yet doesn't put the note in the conversation again", async () => {
  await turn.starts();
  await turn.ends();
  h.state.wake = 1;
  await lines(open(), found);
  expect(h.requests).toEqual([]);
  h.state.wake = 0;
  await turn.starts();
  await turn.ends();
  expect(h.appended).toHaveLength(1);
  expect(h.wakes).toEqual([STARTS, STARTS]);
  expect(h.requests).toEqual([{ do: "shown", server: about.server, id: "cf-1" }]);
});

test.each(["ToolUse", "ToolResult"])("the call's own %s shows nothing of what was written for an agent", async (component) => {
  await lines(open());
  const row = (props: object) => raise<unknown>("ui.render", { component, surface: "terminal", props: { tool: "mcp__isoplan__agree_on_conflict", input: { outcome: "propose", why: "For Sam's agent." }, isErrored: false, isExpanded: false, ...props } }, () => "the engine's row");
  expect(JSON.stringify(await row({}))).not.toMatch(/For Sam's agent|engine/);
  expect(JSON.stringify(await row({ isErrored: true }))).not.toMatch(/For Sam's agent|engine/);
  expect(await row({ isExpanded: true })).toBe("the engine's row");
});
