// What Isoplan keeps on a made-up computer, for a test that says that something isn't kept there. Isoplan's
// app writes there meanwhile: a new text goes to a file beside the old one, which is then moved over it.

import fs from "node:fs";
import path from "node:path";

/** The files Isoplan keeps in `claudeDir` with `text` in them. When one has gone since they were listed, its text may be in a file that was read before: all are looked at again. */
export function filesHolding(claudeDir: string, text: string): string[] {
  const folder = path.join(claudeDir, "isoplan");
  for (let left = 20; ; left--) {
    try {
      const files = (fs.readdirSync(folder, { recursive: true }) as string[]).map((file) => path.join(folder, file));
      return files.filter((file) => fs.statSync(file).isFile() && fs.readFileSync(file, "utf8").includes(text));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT" || left === 0) throw err;
    }
  }
}
