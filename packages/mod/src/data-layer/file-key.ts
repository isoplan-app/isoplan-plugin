// A file's key (isoplan-app#480), so an office server can tell two agents edited the same file
// without ever learning which: the definition is the protocol's (FileFactSchema). The repo's root
// commit is the HMAC key, which every clone of the repo has and the server never sees; the path is
// lower-cased, as conflicts have always matched paths case-insensitively.

import { createHmac } from "node:crypto";
import { FILE_KEY_LENGTH } from "@isoplan/protocol";

/** `path` relative to its repo's root, with forward slashes; `rootCommit` that repo's root commit SHA. */
export const fileKey = (rootCommit: string, path: string): string =>
  createHmac("sha256", rootCommit).update(path.replace(/\\/g, "/").toLowerCase()).digest("hex").slice(0, FILE_KEY_LENGTH);
