// What a file, some of its lines or a commit are, told to the other side of a conflict so that only a
// clone of the repo can tell what they stand for: the definitions are the protocol's (ConflictHashSchema).

import { createHmac } from "node:crypto";
import { conflictLinesText, FILE_KEY_LENGTH, type ConflictLines } from "@isoplan/protocol";

const hashed = (secret: string, text: string) => createHmac("sha256", secret).update(text).digest("hex").slice(0, FILE_KEY_LENGTH);

/** Of a version of a file, by git's id for its contents. */
export const versionHash = (secret: string, id: string) => hashed(secret, id);
/** Of a file as it is now. With its mode: git merges two files that are new on both sides only when both are the same. */
export const nowHash = (secret: string, { mode, id }: { mode: string; id: string }) => hashed(secret, `${mode} ${id}`);
/** Of a commit that changed the file at `path`. With the path, as git spells it: `Cart.ts` and `cart.ts` have one key, and may be two files. */
export const commitHash = (secret: string, sha: string, path: string) => hashed(secret, `${sha} ${path}`);
/** Of several commits at once, in whatever order they are given. */
export const commitsHash = (secret: string, shas: readonly string[]) => hashed(secret, [...shas].sort().join("\n"));
/** The secret of a version of the file, by its contents as git has them, which only somebody who has the file can work out: for its lines' hashes and their seal. */
export const versionSecret = (secret: string, contents: string) => createHmac("sha256", secret).update(contents).digest("hex");
/** Of the lines a file holds at some places, with the secret of the version they are places of. */
export const linesHash = (ofVersion: string, lines: Pick<ConflictLines, "version" | "places">) => hashed(ofVersion, conflictLinesText(lines));
