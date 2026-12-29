// Which model names may leave this computer: those in a shape the mod's usage-model-names.json lists,
// or the person's own ~/.claude/isoplan/usage-model-names.json, which only adds to it. Any other is
// "other", since a gateway's name for a model can hold a company's.

import fs from "node:fs/promises";

export const OTHER = "other";

// What Contract D (section 3) takes as a model's name.
const SENDABLE = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/** The plain name of a model as its agent wrote it, or "other". A plain name gives itself. */
export type ModelNames = (written: string) => string;

export function modelNames(patterns: readonly RegExp[]): ModelNames {
  const known = new Map<string, string>();
  return (written) => {
    let name = known.get(written);
    if (name === undefined) {
      const lower = written.trim().toLowerCase();
      const plain = patterns.map((p) => p.exec(lower)?.[1]).find((n) => n !== undefined);
      known.set(written, (name = plain !== undefined && SENDABLE.test(plain) ? plain : OTHER));
    }
    return name;
  };
}

/** The shapes in the mod's file and in the person's own; one of theirs that can't be used is left out, with a log line. */
export async function loadModelNames(modFile: string, ownFile: string, log: (line: string) => void): Promise<ModelNames> {
  const own = await readShapes(ownFile).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") log("your usage-model-names.json can't be used, so only the shapes Isoplan came with are known");
    return [];
  });
  return modelNames([...(await readShapes(modFile)), ...own]);
}

async function readShapes(file: string): Promise<RegExp[]> {
  const { patterns } = JSON.parse(await fs.readFile(file, "utf8")) as { patterns: { regex: string }[] };
  return patterns.map((p) => new RegExp(`^(?:${p.regex})$`));
}
