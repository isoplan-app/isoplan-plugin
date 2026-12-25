// Codex cuts a tool's long answer in the middle, and says so to nobody: a brief would lose its end, and a
// list its half. So an answer is cut here, before that, at its end and with a line that says so. A tool
// whose rest matters gives the agent a way to read it instead of leaving it to this.

/** `text` in at most `maxBytes` of UTF-8, at a whole character, with a last line that says what is missing. */
export function cutAnswer(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  const said = (left: number) => `\n\n[Isoplan cut this here: ${left} more characters didn't fit.]`;
  const room = maxBytes - Buffer.byteLength(said(text.length));
  const bytes = Buffer.from(text);
  let end = Math.max(0, room);
  // Not in the middle of a character: a byte that goes on with one starts with the bits 10.
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  const kept = bytes.subarray(0, end).toString("utf8");
  return kept + said(text.length - kept.length);
}
