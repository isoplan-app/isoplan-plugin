// Which coding agents' sessions each office takes, over a runner's real link (data-layer/link.ts) to a
// stand-in office. The worker's own use of it is in sources-offices-take.e2e.test.ts.

import type { AddressInfo } from "node:net";
import { PROTOCOL_VERSION as v } from "@isoplan/protocol";
import { afterEach, expect, test } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { createLink } from "../data-layer/link.js";
import { createSourcesOfficesTake } from "./sources-offices-take.js";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const NEW = { type: "session-sharing", v, default: true, required: true, sources: ["claude-code", "codex"] };
const FROM_BEFORE_SOURCES = { type: "session-sharing", v, default: true, required: true };
const FROM_BEFORE_SHARING = { type: "drive-policy", v, bypassAllowed: [] };

/** A stand-in office that says `says` to each runner that says hello, and the runner's side of its link; `says` may change between connections. */
async function office(says: object | null) {
  const o = { says, link: null as WebSocket | null, connections: 0 };
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => wss.once("listening", resolve));
  wss.on("connection", (ws) => {
    o.link = ws;
    o.connections++;
    ws.on("message", () => o.says && ws.send(JSON.stringify(o.says)));
  });
  const server = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/data-layer`;
  const logged: string[] = [];
  const sources = createSourcesOfficesTake({ log: (text) => void logged.push(text) });
  let dropped = 0;
  const link = createLink({
    url: server,
    hello: { type: "runner", v, account: { id: "claude:sam", name: "Sam" }, machine: { name: "sam-laptop" }, sessionSharing: true },
    emit: () => {},
    retryBaseMs: 200,
    onSharing: (m) => sources.heard(server, m),
    onDrive: (m) => sources.heard(server, m),
    onClose: () => (dropped++, sources.closed(server)),
    onNotWanted: () => sources.stopped(server),
  });
  cleanups.push(() => new Promise((resolve) => wss.close(resolve)), () => link.close());
  return { o, server, sources, logged, dropped: () => dropped, codex: () => sources.takes(server, "codex") };
}

test("an office that lists codex takes Codex sessions", async () => {
  const { codex, sources, server } = await office(NEW);
  // Not known until it has said.
  expect(codex()).toBeNull();
  await expect.poll(codex).toBe(true);
  expect(sources.takes(server, "claude-code")).toBe(true);
  // Another office's answer isn't this one's.
  expect(sources.takes("wss://elsewhere.test/data-layer", "codex")).toBeNull();
});

test.each([
  ["whose session-sharing names no sources", FROM_BEFORE_SOURCES],
  ["from before session-sharing, which sends something else first", FROM_BEFORE_SHARING],
])("an office %s takes Claude Code's sessions alone", async (_which, says) => {
  const { codex, sources, server } = await office(says);
  await expect.poll(codex).toBe(false);
  expect(sources.takes(server, "claude-code")).toBe(true);
});

test("an office put back to an earlier version is sent no Codex session once its link comes back, nor while it is down", async () => {
  const { o, codex, dropped, logged, server, sources } = await office(NEW);
  await expect.poll(codex).toBe(true);
  o.says = FROM_BEFORE_SOURCES;
  o.link!.terminate();
  await expect.poll(dropped).toBe(1);
  expect(codex()).toBeNull();
  expect(sources.isAway(server)).toBe(true);
  await expect.poll(codex).toBe(false);
  expect(o.connections).toBe(2);
  expect(sources.isAway(server)).toBe(false);
  expect(logged).toEqual([`${server} takes sessions of claude-code, codex`, `${server} takes sessions of claude-code`]);
});

test("a message after an office's session-sharing changes nothing, and a later session-sharing does", () => {
  const sources = createSourcesOfficesTake({ log: () => {} });
  sources.heard("a", NEW);
  sources.heard("a", FROM_BEFORE_SHARING);
  expect(sources.takes("a", "codex")).toBe(true);
  sources.heard("a", FROM_BEFORE_SOURCES);
  expect(sources.takes("a", "codex")).toBe(false);
});

test("an office whose pairing with this computer ended isn't one out of reach, until the link that opens once it is paired again drops", () => {
  const sources = createSourcesOfficesTake({ log: () => {} });
  const now = () => [sources.takes("a", "codex"), sources.isAway("a"), sources.isUnpaired("a")];
  sources.heard("a", NEW);
  sources.unpaired("a");
  sources.closed("a");
  expect(now()).toEqual([null, false, true]);
  sources.connecting("a");
  expect(now()).toEqual([null, false, false]);
  sources.closed("a");
  expect(now()).toEqual([null, true, false]);
  // One that was never paired is out of reach until its link knows better.
  sources.unpaired("a");
  expect(now()).toEqual([null, false, true]);
  sources.connecting("a");
  sources.heard("a", NEW);
  expect(now()).toEqual([true, false, false]);
});
