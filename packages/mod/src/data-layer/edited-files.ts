// Where on this computer the files are that a session's agents edited lately (isoplan-app#490), so its
// Isoplan app can look at them. An office knows such a file by its key alone, so this is kept apart from the
// facts, which go to the office: no path can go with them.

/** An agent's edit: the file as its newest call named it, an absolute path, and when that call was made, in ms. */
export interface EditedFile {
  path: string;
  at: number;
}

/** A session's, by `editedKey`. */
export type EditedFiles = ReadonlyMap<string, EditedFile>;

/** `agent`: its id in the facts; `key`: the file's key (file-key.ts). */
export const editedKey = (agent: string, key: string) => `${agent}\n${key}`;
