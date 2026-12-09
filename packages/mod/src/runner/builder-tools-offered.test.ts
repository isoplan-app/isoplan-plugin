import { expect, test } from "vitest";
import type { DataLayerLine, StatusLine } from "../lines.js";
import { createBuilderToolsOffered } from "./builder-tools-offered.js";

const INTERNAL = "wss://isoplan-internal.example/data-layer";
const DEV = "ws://127.0.0.1:4747/data-layer";
const status = (server: string, state: StatusLine["state"]): StatusLine => ({ type: "status", server, state });

test("builder tools offered: a session is given the offices its link is connected to whose links carry the employee builder, in config order, again whenever that changes; the builder's own session none", () => {
  const carries = new Set<string>();
  const sent: [string, DataLayerLine][] = [];
  const offered = createBuilderToolsOffered({ offices: [INTERNAL, DEV], offers: (server) => carries.has(server), send: (session, line) => void sent.push([session, line]) });

  // Connected to an office that doesn't take the builder: nothing to say.
  offered.status("s1", status(DEV, "connected"), false);
  expect(sent).toEqual([]);
  carries.add(DEV);
  offered.changed();
  expect(sent).toEqual([["s1", { type: "employee-builder-tools", servers: [DEV] }]]);
  carries.add(INTERNAL);
  offered.status("s1", status(INTERNAL, "connected"), false);
  expect(sent.at(-1)).toEqual(["s1", { type: "employee-builder-tools", servers: [INTERNAL, DEV] }]);
  // The same list isn't sent twice.
  offered.changed();
  expect(sent).toHaveLength(2);
  expect(offered.servers("s1")).toEqual([INTERNAL, DEV]);

  // An office that doesn't take its repo, or whose link dropped, gives it none.
  offered.status("s1", status(INTERNAL, "not-wanted"), false);
  carries.delete(DEV);
  offered.changed();
  expect(sent.slice(2)).toEqual([
    ["s1", { type: "employee-builder-tools", servers: [DEV] }],
    ["s1", { type: "employee-builder-tools", servers: [] }],
  ]);

  // A hooks module that connects again is sent its list afresh once its links are said again.
  carries.add(DEV);
  offered.status("s1", status(DEV, "connected"), false);
  offered.rehooked("s1");
  offered.status("s1", status(DEV, "connected"), false);
  expect(sent.slice(-2)).toEqual([
    ["s1", { type: "employee-builder-tools", servers: [DEV] }],
    ["s1", { type: "employee-builder-tools", servers: [DEV] }],
  ]);

  // The builder's own session has the tools from the runner's endpoint already.
  offered.status("b1", status(DEV, "connected"), true);
  expect(sent.filter(([session]) => session === "b1")).toEqual([]);
  expect(offered.servers("b1")).toEqual([]);
});
