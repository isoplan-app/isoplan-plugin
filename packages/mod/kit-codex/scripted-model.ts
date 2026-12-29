// The stand-in for the model: it answers every request Codex makes, from a script, and keeps them all.
//
// A prompt that names a script (`RUN:edit`) plays its steps, one for each request of that turn: the first
// answers the prompt, the next the first step's result, and so on, on past a `say` when a hook doesn't let
// the turn end; past the last, and for any other prompt, it says "Done.". A script can be named by some words
// instead, for a prompt that isn't the test's own, such as a line of Isoplan's. Codex's own request for a title
// for the session is told apart and never counts.

import http from "node:http";
import type { AddressInfo } from "node:net";

/**
 * One answer of the model's. `js` is Codex's own way to work, a program that calls its tools:
 * `tools.apply_patch(…)`, `tools.exec_command({ cmd })`, `tools.mcp__isoplan__take_handover(…)`, and
 * `text(…)` for what the model is to read. `call` is one plain tool call.
 */
export type Step = ({ js: string } | { say: string } | { call: { name: string; namespace?: string; arguments: string } }) & {
  /** Waited for before the model answers, for what must have happened first. */
  after?: () => Promise<unknown>;
  /** What the model says in the same answer, before the call. */
  words?: string;
};

/** A step that makes `patch` (the lines between Begin Patch and End Patch), as Codex's model does. */
export const editStep = (patch: string): Step => ({ js: `text(await tools.apply_patch(${JSON.stringify(`*** Begin Patch\n${patch}\n*** End Patch\n`)}));` });
/** A step that runs a shell command. */
export const shellStep = (cmd: string): Step => ({ js: `text(JSON.stringify(await tools.exec_command(${JSON.stringify({ cmd })})));` });
/** A step that starts a subagent with `message`, which may name a script of its own. */
export const subagentStep = (message: string): Step => ({ call: { namespace: "collaboration", name: "spawn_agent", arguments: JSON.stringify({ task_name: "helper", message, fork_turns: "none" }) } });
/** A step that waits for the subagents, for `ms` at most. */
export const waitForSubagentsStep = (ms: number): Step => ({ call: { namespace: "collaboration", name: "wait_agent", arguments: JSON.stringify({ timeout_ms: ms }) } });
/** A step that calls a tool of Isoplan's, and has the model read what it answers. */
export const isoplanToolStep = (tool: string, args: object = {}): Step => ({ js: `text(JSON.stringify(await tools.mcp__isoplan__${tool}(${JSON.stringify(args)})));` });

interface Item {
  type?: string;
  role?: string;
  content?: { text?: string }[] | string;
  output?: { text?: string }[] | string;
  [field: string]: unknown;
}
export interface ModelRequest {
  input: Item[];
  [field: string]: unknown;
}

export interface ScriptedModel {
  url: string;
  scripts: Record<string, Step[]>;
  /** Every request but those for a title, oldest first. */
  requests: ModelRequest[];
  /** Whether the model was sent `text`, by the person, a hook, a skill or a tool. */
  wasTold(text: string): boolean;
  /** What each tool call gave the model, oldest first. */
  toolOutputs(): string[];
  close(): Promise<void>;
}

/** Codex takes a title in this form alone, and otherwise goes on calling the session by its first prompt. */
const TITLE = JSON.stringify({ title: "A session" });
const isTitle = (input: Item[]) => /task title|concise, single-line/.test(JSON.stringify(input.slice(-1)));
/** What the person asked, or an agent asked its subagent, which has a kind of item of its own. */
const isAsked = ({ type, role }: Item) => !/_output$|_call$|^additional_tools$/.test(type ?? "") && role !== "assistant" && role !== "developer";
const isOutput = ({ type }: Item) => !!type?.endsWith("_output");
const textOf = (content: Item["content"]) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));

export async function startModel(scripts: Record<string, Step[]> = {}): Promise<ScriptedModel> {
  const requests: ModelRequest[] = [];
  let count = 0;

  const nextStep = (input: Item[]): Step | undefined => {
    const nameOf = (item: Item) => [...JSON.stringify(item).matchAll(/RUN:(\w+)/g)].at(-1)?.[1] ?? Object.keys(scripts).find((words) => words.includes(" ") && textOf(item.content).includes(words));
    const at = input.findLastIndex((item) => isAsked(item) && nameOf(item) !== undefined);
    if (at < 0) return undefined;
    const name = nameOf(input[at]!)!;
    const since = input.slice(at + 1);
    // A later prompt; what Codex itself adds in the person's name is in a tag.
    if (since.some((item) => isAsked(item) && !textOf(item.content).startsWith("<"))) return undefined;
    return scripts[name]?.[since.filter((item) => isOutput(item) || (item.role === "assistant" && item.phase !== "commentary")).length];
  };

  const server = http.createServer(async (request, response) => {
    let sent = "";
    request.setEncoding("utf8");
    for await (const piece of request) sent += String(piece);
    if (!request.url?.includes("/responses")) return void response.writeHead(200, { "content-type": "application/json" }).end('{"models":[],"data":[]}');
    const body = JSON.parse(sent || "{}") as ModelRequest;
    const input = (body.input ??= []);
    const n = ++count;
    const forTitle = isTitle(input);
    if (!forTitle) requests.push(body);
    const step = forTitle ? undefined : nextStep(input);
    await step?.after?.();
    const item =
      step && "js" in step
        ? { type: "custom_tool_call", id: `ct${n}`, call_id: `call_${n}`, name: "exec", input: step.js }
        : step && "call" in step
          ? { type: "function_call", id: `fc${n}`, call_id: `call_${n}`, ...step.call }
          : { type: "message", id: `m${n}`, role: "assistant", content: [{ type: "output_text", text: step?.say ?? (forTitle ? TITLE : "Done.") }] };
    const id = `r${n}`;
    const usage = { input_tokens: 1000, output_tokens: 20, total_tokens: 1020, input_tokens_details: null, output_tokens_details: null };
    response.writeHead(200, { "content-type": "text/event-stream" });
    const before = step?.words ? [{ type: "response.output_item.done", item: { type: "message", id: `w${n}`, role: "assistant", phase: "commentary", content: [{ type: "output_text", text: step.words }] } }] : [];
    for (const event of [{ type: "response.created", response: { id } }, ...before, { type: "response.output_item.done", item }, { type: "response.completed", response: { id, usage } }]) response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    scripts,
    requests,
    wasTold: (text) => requests.some(({ input }) => input.some((item) => (textOf(item.content) + textOf(item.output)).includes(text))),
    toolOutputs() {
      const outputs = new Map<unknown, string>();
      for (const { input } of requests) for (const item of input) if (isOutput(item)) outputs.set(item.call_id, textOf(item.output));
      return [...outputs.values()];
    },
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
