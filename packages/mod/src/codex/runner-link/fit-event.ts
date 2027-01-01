// An event's data cut to what Isoplan's app can take: it drops a line over a megabyte, and closes the
// connection, so an edit too large to send would never be counted, nor its note come back. What is left
// out is what nothing there reads: a tool's output, the body of a patch, the end of a long text.
//
// A patch keeps the lines that name its files. A shell command keeps its start, where what it writes to
// is most often named: a here-document's file comes before its text.

import type { AgentEvent } from "../../data-layer/agent-events/event.js";
import { isObject } from "../mcp/json-rpc.js";

/** The most of an event's data sent whole, in characters: under a megabyte however they are written out. */
const FITS = 150_000;
const TEXT_MAX = 20_000;

const FILE_LINE = /^\s*\*\*\* (?:Begin Patch|End Patch|Add File: |Update File: |Delete File: |Move to: )/;

const start = (text: string) => (text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) : text);
const filesOfPatch = (patch: string) =>
  patch
    .split("\n")
    .filter((line) => FILE_LINE.test(line))
    .join("\n");

// Every text in it no longer than TEXT_MAX: a tool of any other server's may take anything.
function shortened(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return start(value);
  if (!value || typeof value !== "object" || depth > 6) return typeof value === "object" ? null : value;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => shortened(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 50)
      .map(([key, item]) => [key, shortened(item, depth + 1)]),
  );
}

export function fitEvent<E extends AgentEvent>(event: E): E {
  if (JSON.stringify(event.data).length <= FITS) return event;
  const { tool_input: input, ...rest } = event.data as unknown as Record<string, unknown>;
  const data = shortened(rest) as Record<string, unknown>;
  if (isObject(input)) {
    const command = input.command;
    data.tool_input = typeof command === "string" && FILE_LINE.test(command) ? { command: start(filesOfPatch(command)) } : shortened(input);
  } else if (input !== undefined) data.tool_input = shortened(input);
  // Still too much, of many small parts: what says which event it is, alone.
  const fitted = JSON.stringify(data).length <= FITS ? data : Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value !== "object" || value === null));
  return { ...event, data: fitted } as unknown as E;
}
