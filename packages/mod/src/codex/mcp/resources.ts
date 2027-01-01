// What Codex reads from Isoplan by address, which is its footer alone. A model can read one too, with a
// tool of Codex's own, so a read says whether it is Codex's (`meta`), and one that isn't must give away
// nothing the person alone may know.

export interface Resource {
  uri: string;
  name: string;
  mimeType: string;
  /** Its text now. It answers at once, from what is known: Codex gives up on a footer that is slow or fails. */
  read(meta: Record<string, unknown>): string;
}
