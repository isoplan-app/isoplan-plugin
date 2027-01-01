// Whether a session's hooks run is only said once it is known, and for the session it is true of.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { createHooksApproval } from "./hooks-approval.js";
import { createListHooks } from "./list-hooks.js";
import { session } from "./footer-fixture.js";

// Real processes and files, which a busy computer slows to many seconds.
vi.setConfig({ testTimeout: 60000 });

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});
const home = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isoplan-hooks-"));
  dirs.push(dir);
  return dir;
};
const hook = (trustStatus: string, more: object = {}) => ({ eventName: "userPromptSubmit", server: "isoplan", tool: "agent_event", enabled: true, trustStatus, ...more });
const fresh = (id = "t1") => Object.assign(session({ hooks: "unknown" }), { id });

function approval(first: object[] | null) {
  const codexHome = home();
  let hooks = first;
  let asked = 0;
  let at = 0;
  const change = (next: object[] | null) => {
    hooks = next;
    fs.writeFileSync(path.join(codexHome, "config.toml"), "x".repeat(++at));
  };
  return { ...createHooksApproval({ codexHome, listHooks: async () => (asked++, hooks as never), retryMs: 1000, now: () => at * 10_000 }), change, asked: () => asked };
}

test("what Codex lists is what the session has", async () => {
  const says: [object[], string][] = [
    [[hook("trusted"), hook("trusted", { eventName: "stop" })], "approved"],
    [[hook("managed")], "approved"],
    [[hook("untrusted")], "not-approved"],
    [[hook("trusted"), hook("modified", { eventName: "stop" })], "not-approved"],
    [[hook("trusted"), hook("trusted", { eventName: "stop", enabled: false })], "turned-off"],
    [[], "missing"],
    // Another tool's hooks are its own business.
    [[hook("trusted", { server: "other" })], "missing"],
    [[hook("trusted"), hook("untrusted", { server: "other" })], "approved"],
  ];
  for (const [listed, is] of says) {
    const thread = fresh();
    await approval(listed).look(thread);
    expect(thread.shown.hooks, JSON.stringify(listed)).toBe(is);
  }
});

test("a session opened before the person let the hooks run has them only once one comes; one opened after has them at once", async () => {
  const { look, came, change } = approval([hook("untrusted")]);
  const before = fresh("before");
  await look(before);
  change([hook("trusted")]);
  await look(before);
  expect(before.shown.hooks).toBe("not-approved");
  const after = fresh("after");
  await look(after);
  expect(after.shown.hooks).toBe("approved");
  came(before);
  await look(before);
  expect(before.shown.hooks).toBe("approved");
  // What a session has already isn't taken from it by a change to the file; what the person turns off is.
  change([hook("modified")]);
  await look(before);
  expect(before.shown.hooks).toBe("approved");
  change([hook("trusted", { enabled: false })]);
  await look(before);
  expect(before.shown.hooks).toBe("turned-off");
});

test("a session in which the person let only some of the hooks run is never said to be all there, until they let the rest", async () => {
  const some = [hook("trusted"), hook("untrusted", { eventName: "preToolUse" })];
  const { look, came, change } = approval(some);
  const thread = fresh();
  await look(thread);
  expect(thread.shown.hooks).toBe("not-approved");
  // Their first prompt comes through the one they let.
  came(thread);
  expect(thread.shown.hooks).toBe("partly-approved");
  await look(thread);
  expect(thread.shown.hooks).toBe("partly-approved");
  change([hook("trusted"), hook("trusted", { eventName: "preToolUse" })]);
  await look(thread);
  expect(thread.shown.hooks).toBe("approved");
});

test("a session that opened as the hooks were put in goes on without them, though Codex lists them as approved before", async () => {
  const { look, came, openedWithout } = approval([hook("trusted")]);
  const [quick, heard, later] = [fresh("quick"), fresh("heard"), fresh("later")];
  // Read between the file being written and the install saying so.
  await look(quick);
  came(heard);
  openedWithout([quick, heard], "not-approved");
  for (const thread of [quick, heard, later]) await look(thread);
  expect([quick, heard, later].map(({ shown }) => shown.hooks)).toEqual(["not-approved", "approved", "not-approved"]);
  came(quick);
  expect(quick.shown.hooks).toBe("approved");
});

test("nothing is said while Codex can't be asked, and it is asked again only for a change or after a while", async () => {
  const { look, change, asked } = approval(null);
  const thread = fresh();
  await look(thread);
  await look(thread);
  expect([thread.shown.hooks, asked()]).toEqual(["unknown", 1]);
  change([hook("trusted")]);
  await look(thread);
  await look(thread);
  expect([thread.shown.hooks, asked()]).toEqual(["approved", 2]);
});

test("Codex is asked by its own JSON-RPC, and one that ends, says no or never answers costs no more than the time given", async () => {
  const codexHome = home();
  const stand = (body: string) => {
    const file = path.join(codexHome, `codex-${dirs.length}-${Math.random()}.mjs`);
    fs.writeFileSync(file, `import { createInterface } from "node:readline";\nconst say = (m) => console.log(JSON.stringify(m));\ncreateInterface({ input: process.stdin }).on("line", (line) => { const m = JSON.parse(line); ${body} });`);
    const said: string[] = [];
    return { said, list: createListHooks({ command: async () => [process.execPath, file], codexHome, timeoutMs: 1500, log: (text) => said.push(text) }) };
  };
  const answers = stand(`console.log("not json"); if (m.id === 1) say({ id: 1, result: {} }); if (m.method === "hooks/list") say({ id: m.id, result: { data: [{ hooks: [{ key: process.argv.at(-1) + process.env.CODEX_HOME + m.params.cwds[0] }] }] } });`);
  expect(await answers.list("/repo")).toEqual([{ key: `app-server${codexHome}/repo` }]);
  for (const [body, why] of [
    [`say({ id: m.id, error: { message: "no such method" } })`, /no such method/],
    [`process.exit(0)`, /it ended, or took too long/],
    [`if (m.id === 2) say({ id: 2, result: { data: [] } })`, /something else/],
    [``, /it ended, or took too long/],
  ] as const) {
    const codex = stand(body);
    expect(await codex.list("/repo"), body).toBeNull();
    expect(codex.said.join()).toMatch(why);
  }
  expect(await createListHooks({ command: async () => null, codexHome, timeoutMs: 100, log: () => {} })("/repo")).toBeNull();
});
