// Reading one of Isoplan's own records of an install (wake.json, agents-set-up.json), so that "there
// is none" is never taken for "it can't be told what it says": an uninstall goes by these records, and
// it removes everything the agents share. Kept free of zod so the wake hook starts fast.

import fs from "node:fs/promises";

/**
 * What came of reading a record. `damaged` is a file that was read but holds no JSON object (emptied,
 * or cut short), which may be written anew; `unreadable` is one that is there but couldn't be read (a
 * scanner or a backup has it open), which must be left as it is.
 */
export type RecordFile = { kind: "none" } | { kind: "read"; record: Record<string, unknown> } | { kind: "damaged" } | { kind: "unreadable"; err: Error };

export async function readRecordFile(file: string): Promise<RecordFile> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (err) {
    return ["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "") ? { kind: "none" } : { kind: "unreadable", err: err as Error };
  }
  try {
    const record: unknown = JSON.parse(text);
    if (record && typeof record === "object" && !Array.isArray(record)) return { kind: "read", record: record as Record<string, unknown> };
  } catch {
    // Not JSON: damaged, as below.
  }
  return { kind: "damaged" };
}

/** Whether there is a record, but not what it says. */
export const isUnknown = (file: RecordFile) => file.kind === "damaged" || file.kind === "unreadable";
