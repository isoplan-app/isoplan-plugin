// The conflict notice's parts that run in Claude Code (isoplan-app#484; conflict-notice.ts has its
// words and rules). register.ts hands this its session starts, its conflict notes, its tool calls and
// the transcript's tool rows.
//
// - prompts/conflict.md is read as the session starts, to follow each conflict note; a build without
//   $.fs.read, or a file that can't be read, leaves the notes as the office wrote them.
// - conflict_resolved is registered with the first conflict note, so a session that never gets one
//   never lists it. A call is checked and answered with a short ack; nothing is sent anywhere.
// - Its row is drawn as the notice: a round box with an Isoplan blue border and label, like the handover
//   band, the words in the theme's own colour, the meter in its severity's colour. On mobile the box holds the engine's own row too,
//   which makes it a card under that row. A call that failed, an input that isn't a report, and the
//   expanded transcript (ctrl+o) get the engine's own row.

import { BAND_LABEL, isoplanBlue } from "./band.js";
import { CONFLICT_ACK, CONFLICT_PROMPT, CONFLICT_TOOL, CONFLICT_TOOL_DESCRIPTION, CONFLICT_TOOL_SCHEMA, conflictReport, meterText, noticeText, SEVERITY_METER } from "./conflict-notice.js";
import type { Host, RenderInput, RenderNode, ToolCallInput, ToolCallResult } from "./host.js";

let instructions: string | undefined; // prompts/conflict.md, once read
let toolName: string | null = null; // the tool's full name, as registering it answered
let adding = false; // registered, or being registered

/** Reads prompts/conflict.md for the notes to come. */
export async function readConflictPrompt($: Host): Promise<void> {
  try {
    instructions = await $.fs.read!($.plugin.root.replace(/\\/g, "/") + "/" + CONFLICT_PROMPT); // throws when the host has no fs.read
  } catch (err) {
    $.ui.log(`isoplan: ${CONFLICT_PROMPT} couldn't be read: ` + String((err as Error)?.message ?? err), { to: "debug" });
  }
}

/** What follows each conflict note: prompts/conflict.md, once read. */
export const conflictInstructions = () => instructions;

/** A conflict note came: the tool the instructions name is registered, once. */
export function addConflictTool($: Host): void {
  if (adding) return;
  adding = true;
  void $.tool
    .register({ name: CONFLICT_TOOL, description: CONFLICT_TOOL_DESCRIPTION, inputSchema: CONFLICT_TOOL_SCHEMA, isDeferred: false })
    .then(({ tool }) => void (toolName = tool))
    .catch((err) => {
      adding = false;
      $.ui.log(`isoplan: the ${CONFLICT_TOOL} tool couldn't be added: ` + String((err as Error)?.message ?? err), { to: "debug" });
    });
}

/** Answers a call of conflict_resolved; null for any other tool. */
export function conflictToolCall(e: ToolCallInput): ToolCallResult | null {
  if (toolName === null || e.tool !== toolName) return null;
  const { tool: _, tool_use_id: __, agentId: ___, ...input } = e;
  const r = conflictReport(input);
  return "why" in r ? { result: r.why, isError: true } : { result: CONFLICT_ACK };
}

// The row of an earlier session's call too, before this one registered the tool.
const EARLIER_TOOL = new RegExp(`^mcp__.*isoplan.*__${CONFLICT_TOOL}$`);
/** Whether a call, by its tool's full name, is of conflict_resolved. */
export const isConflictTool = (name: string | undefined) => name !== undefined && (name === toolName || EARLIER_TOOL.test(name));

/** The tool's row in the transcript, drawn as the notice in the blue for `theme`. */
export async function conflictRow($: Host, e: RenderInput, next: (e: RenderInput) => Promise<RenderNode>, theme: unknown): Promise<RenderNode> {
  const { tool, input, isErrored, isExpanded } = e.props;
  if (!isConflictTool(tool) || isErrored || isExpanded || !input || typeof input !== "object") return next(e);
  const r = conflictReport(input as Record<string, unknown>);
  if ("why" in r) return next(e);
  const { report } = r;
  const { Box, Text } = $.ui.resolve(e);
  const blue = isoplanBlue(theme);
  const plain = (text: string) => Text({ children: [text] });
  const lines = [
    Box({ key: "isoplan-conflict-headline", flexDirection: "row", flexWrap: "wrap", children: [Text({ color: blue, bold: true, children: [BAND_LABEL] }), plain(` · ${noticeText(report)} · `), Text({ color: SEVERITY_METER[report.severity].color, bold: true, children: [meterText(report.severity)] })] }),
    plain(report.summary),
  ];
  const row = e.surface === "mobile" ? [await next(e)] : [];
  return Box({ key: "isoplan-conflict", flexDirection: "column", borderStyle: "round", borderColor: blue, paddingX: 1, children: [...row, ...lines] });
}
