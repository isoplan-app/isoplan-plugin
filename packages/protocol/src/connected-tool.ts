import { z } from "zod";

// The tools connected on a computer (ADR 0004): each tool's name, where it comes from, and whether it
// only reads. Isoplan reads nothing a tool says about itself.

/** The most tools one computer's list holds. */
export const MAX_CONNECTED_TOOLS = 1_000;

/**
 * One tool connected on a computer, as Claude Code names it (`mcp__<server>__<tool>`,
 * `Skill(<name>)`, a built-in); `from`: its server or connector; `onlyReads`: only where known. A
 * person reads its name through toolNameInWords.
 */
export const ConnectedToolSchema = z.object({
  name: z.string().min(1).max(200),
  from: z.string().trim().min(1).max(200).optional(),
  onlyReads: z.literal(true).optional(),
});

export type ConnectedTool = z.infer<typeof ConnectedToolSchema>;
