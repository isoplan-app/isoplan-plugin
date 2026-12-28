// The first day the count is complete. Claude Code deletes a transcript not written for
// `cleanupPeriodDays` (30 when it isn't set), so on a first count the days before that may miss
// sessions, even where a few old transcripts are left.

import fs from "node:fs/promises";
import path from "node:path";
import { daysBefore } from "../day.js";
import type { Day } from "../types.js";

const DEFAULT_DAYS = 30;

/** Where an organization's settings are, which win over the person's own. */
export function managedSettingsPath(platform: NodeJS.Platform = process.platform, env: Record<string, string | undefined> = process.env): string {
  if (platform === "win32") return path.win32.join(env.ProgramFiles ?? "C:\\Program Files", "ClaudeCode", "managed-settings.json");
  return platform === "darwin" ? "/Library/Application Support/ClaudeCode/managed-settings.json" : "/etc/claude-code/managed-settings.json";
}

/** How many days Claude Code keeps a transcript: the first of `settings` that says. */
export async function keptDays(settings: readonly string[]): Promise<number> {
  for (const file of settings) {
    const text = await fs.readFile(file, "utf8").catch(() => "");
    try {
      const days = (JSON.parse(text.replace(/^\uFEFF/, "")) as { cleanupPeriodDays?: unknown } | null)?.cleanupPeriodDays;
      if (typeof days === "number" && Number.isFinite(days) && days >= 0) return Math.max(1, Math.floor(days));
    } catch {
      // Missing or not JSON: it says nothing.
    }
  }
  return DEFAULT_DAYS;
}

/**
 * The first complete day, or null with nothing counted yet. It never moves back. It moves forward
 * when the last count was so long ago that transcripts written since may be gone.
 *
 * The first time, a period longer than the usual one may have been set only lately, after older
 * transcripts were deleted. Claude Code deletes the longest unwritten first, so every transcript
 * written since the oldest one still there is there too: it goes back past the usual period only to
 * the day that one was last written (`oldestKept`), and never before `earliest`, the first day
 * anything was counted.
 */
export function completeFrom({ today, kept, before, countedOn, earliest, oldestKept }: { today: Day; kept: number; before: Day | null; countedOn: Day | null; earliest: Day | null; oldestKept: Day | null }): Day | null {
  const allKeptFrom = daysBefore(today, kept - 1);
  if (before !== null) return countedOn !== null && countedOn < allKeptFrom && before < allKeptFrom ? allKeptFrom : before;
  if (earliest === null) return null;
  const usual = daysBefore(today, DEFAULT_DAYS - 1);
  const known = oldestKept !== null && oldestKept < usual ? oldestKept : usual;
  return [allKeptFrom, known, earliest].sort().at(-1)!;
}
