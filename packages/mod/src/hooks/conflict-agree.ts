// A conflict between this session's agent and another's (isoplan-app#490), in Claude Code: the runner compares
// the two changes and says what there is to show (src/conflicts/lines.ts), and this gives it to the agent, shows
// the person the one line that is for them, and passes on what the agent says with agree_on_conflict.
//
// - The notes wait among the agent's others (register.ts), one for each conflict: a newer one takes the place
//   of one it wasn't given yet, whichever of the session's agents either is for. Once its person stopped a turn
//   it starts none until their next prompt (multiplayer-turns.ts).
// - The office's own note is held while the two are compared. When the runner stops before it is done, the
//   agent is given it, and checks in git itself as it did before the two could be compared.
// - agree_on_conflict is registered when an office first says it takes part, behind ToolSearch: Claude Code
//   gives a turn that a note starts only the tools the person's own last prompt had (multiplayer-tools.ts), so
//   one registered with the note wouldn't be there. A note that names it says how to load it.
// - Its row in the transcript is empty, and so is its result's: the one was written for the other agent, the
//   other for this one, and the person reads how the conflict ended in a line of its own, which Claude Code
//   begins with the plugin's name. Rows they open (ctrl+o) are Claude Code's own.
// - Claude Code shows what starts a turn, and lets no plugin draw it another way (seen in 2.1.358). So a note
//   that starts one goes into the conversation first, for the model alone, and the turn begins with a line
//   that its person can read too.

import type { ConflictMessage } from "@isoplan/protocol";
import type { ConflictNoteLine, ConflictNoticeLine, ConflictsLine } from "../conflicts/lines.js";
import { namesFile } from "../conflicts/names-file.js";
import { AGREE_TOOL, AGREE_TOOL_DESCRIPTION, AGREE_TOOL_SCHEMA } from "../conflicts/tool-schema.js";
import { oneLine, wordsForPeople } from "../conflicts/words-for-people.js";
import { CONFLICT_TOOL, meterText, noticeText } from "./conflict-notice.js";
import { sendConflictRequest } from "./conflict-send.js";
import type { Host, RenderInput, RenderNode, ToolCallInput, ToolCallResult } from "./host.js";

/** What a note is about: the conflict's id, and the runner's line, when it is one of those and not the office's own note. */
export interface ConflictAbout {
  id: string;
  line?: ConflictNoteLine;
}

/** How a note reaches an agent, and is taken back before it did: register.ts holds the notes. */
export interface ConflictNotes {
  add(note: { agent: string; text: string; noWake?: true; conflict: ConflictAbout }): void;
  /** The office's own note, followed by prompts/conflict.md. */
  addOffices(note: ConflictMessage): void;
  drop(id: string): void;
}

const LOAD_IT = `If that Isoplan tool isn't among your tools, load it first with ToolSearch (query: ${AGREE_TOOL}).`;

let toolName: string | null = null; // the tool's full name, as registering it answered
let adding = false; // registered, or being registered
let files: string[] = []; // the files it is for now
const held = new Map<string, ConflictMessage>(); // the offices' own notes, by conflict, while two changes are compared
const given = new Map<string, Pick<ConflictNoteLine, "revision" | "text">>(); // the last note the agent was given of each conflict
const read = new Map<string, number>(); // the last line the person was shown of each

function addAgreeTool($: Host): void {
  if (adding) return;
  adding = true;
  void $.tool
    .register({ name: AGREE_TOOL, description: AGREE_TOOL_DESCRIPTION, inputSchema: AGREE_TOOL_SCHEMA, isDeferred: true })
    .then(({ tool }) => void (toolName = tool))
    .catch((err) => {
      adding = false;
      $.ui.log(`isoplan: the ${AGREE_TOOL} tool couldn't be added: ` + String((err as Error)?.message ?? err), { to: "debug" });
    });
}

/** One of the runner's lines about a conflict. */
export function conflictLine($: Host, line: ConflictsLine, notes: ConflictNotes): void {
  if (line.type === "conflicts-open") {
    files = line.files;
    return addAgreeTool($);
  }
  if (line.type === "conflict-notice") return noticeCame($, line);
  notes.drop(line.id);
  held.delete(line.id);
  if (line.type === "conflict-note-held") held.set(line.id, line.note);
  if (line.type !== "conflict-note") return;
  const last = given.get(line.id);
  // The runner says a line again until it knows it was shown.
  if (last && (line.revision === undefined ? last.text === line.text : last.revision === line.revision)) return shown($, line);
  const text = line.text.includes(AGREE_TOOL) ? `${line.text}\n\n${LOAD_IT}` : line.text;
  notes.add({ agent: line.agent, text, ...(line.quiet && { noWake: true }), conflict: { id: line.id, line } });
}

/** The office's own note goes to the agent: nothing is held for it, or waits, any more. */
export function officesNoteCame(id: string, notes: ConflictNotes): void {
  held.delete(id);
  notes.drop(id);
}

/** The agent was given a note. */
export function conflictNoteShown($: Host, { id, line }: ConflictAbout): void {
  if (!line) return;
  given.set(id, { text: line.text, revision: line.revision });
  shown($, line);
}

/** What the turn that a note starts begins with, once the note itself is in the conversation; the note, where it can't be put there. From then on the line is all that is left of the note to give. */
export async function startsTurnWith($: Host, note: { text: string; conflict?: ConflictAbout }): Promise<string> {
  const starts = note.conflict?.line?.starts;
  if (!starts || note.text === starts) return note.text;
  try {
    const r = await $.session.append!({ message: { type: "user", content: [{ type: "text", text: note.text }] } }); // throws when the host has none
    if (typeof r.deny !== "string") note.text = starts;
  } catch {
    // The note is what starts the turn.
  }
  return note.text;
}

/** The person reads how a conflict stands. A line already read isn't shown twice. */
function noticeCame($: Host, line: ConflictNoticeLine): void {
  if (read.get(line.id) !== line.revision) {
    read.set(line.id, line.revision);
    const words = wordsForPeople(line);
    // One resolved as it should be reads as conflict_resolved's notice does.
    const asNotice = line.how === "resolved" && !line.late && line.severity !== "high";
    const text = asNotice ? `${noticeText({ with: oneLine(line.with), title: oneLine(line.title) })} · ${meterText(line.severity)}` : words.text;
    $.ui.log(words.summary ? `${text}${text.endsWith(".") ? " " : " · "}${words.summary}` : text);
  }
  shown($, line);
}

const shown = ($: Host, { server, id, revision }: ConflictNoteLine | ConflictNoticeLine) => void sendConflictRequest($, { do: "shown", server, id, ...(revision !== undefined && { revision }) });

/** The runner can't be reached, or is reached afresh: it says again what it still knows. The notes it held go to the agent, which it may know nothing of any more. */
export function conflictsAppGone(notes: ConflictNotes): void {
  files = [];
  const all = [...held.values()];
  held.clear();
  for (const note of all) notes.addOffices(note);
}

/** The process goes on under another session id: these were the last one's. */
export function conflictsForgotten(): void {
  files = [];
  held.clear();
  given.clear();
  read.clear();
}

/** Answers a call of agree_on_conflict, or one of conflict_resolved about a file that isn't its to report; null for any other. */
export function agreeToolCall($: Host, e: ToolCallInput, isConflictResolved: (tool: string) => boolean): Promise<ToolCallResult> | null {
  const { tool, tool_use_id: key, agentId: _, ...said } = e as ToolCallInput & Record<string, unknown>;
  if (toolName !== null && tool === toolName) return sendConflictRequest($, { do: "agree-on-conflict", key: String(key), said }).then(({ ok, text }) => ({ result: text, ...(!ok && { isError: true }) }));
  if (!isConflictResolved(tool) || typeof said.file !== "string" || !files.some((file) => namesFile(file, said.file as string))) return null;
  return Promise.resolve({ result: `Not reported: Isoplan is settling the conflict in ${said.file} between you and the other agent. Call ${AGREE_TOOL} for it, as the note says; your person is told once both agree. ${LOAD_IT}`, isError: true });
}

// The row of an earlier session's call too, before this one registered the tool.
const EARLIER_TOOL = new RegExp(`^mcp__.*isoplan.*__${AGREE_TOOL}$`);

/** agree_on_conflict's row in the transcript, or its result's: nothing, unless it is opened. Any other is `next`'s. */
export async function agreeRow($: Host, e: RenderInput, next: (e: RenderInput) => Promise<RenderNode>): Promise<RenderNode> {
  const { tool, isExpanded } = e.props;
  if (tool === undefined || isExpanded || (tool !== toolName && !EARLIER_TOOL.test(tool))) return next(e);
  return $.ui.resolve(e).Box({ key: "isoplan-conflict-agree", children: [] });
}
