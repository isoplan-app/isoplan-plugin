// Which of an agent's notes a person's profile counts as a possible conflict: one that tells it of another
// agent's change to the file it edited. The office server's own start with "Possible conflict: " (live.ts
// there), and those Isoplan's app makes once it has compared the two files (isoplan-app#490) name whose
// agent changed the same lines: prompts/conflict-found.md and conflict-proposed.md, which
// conflict-note.test.ts holds to this. A session's own file has nothing else to know them by.

const NOTE = /^(?:Possible conflict: |Isoplan: .+ changed the same lines of .+ as you)/gm;

/** How many are in `text`, which may be several notes one after the other. */
export const conflictNotesIn = (text: string): number => text.match(NOTE)?.length ?? 0;
