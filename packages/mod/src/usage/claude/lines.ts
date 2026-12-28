// The new lines of a transcript, read in pieces so a file of any size costs little memory. Lines are
// split at the byte "\n" alone: U+2028 inside a message is no line's end, as Node's readline has it.
// A last line with no "\n" yet is still being written, and is left for the next time.

import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";

const PIECE = 4 * 1024 * 1024;
// A line longer than this holds a pasted file or picture, never a reply's usage; it is stepped over.
const LONGEST_LINE = 64 * 1024 * 1024;
const NEWLINE = 0x0a;
// How much before a read position is remembered, to tell a file that grew from one written anew.
const TAIL = 256;

/**
 * Gives `onLine` each whole line in bytes [from, to), and `readTo` the position after the lines read
 * so far. `onLine` answering false stops the read before that line. A line's buffer is only good
 * during the call.
 */
export async function eachLine(file: FileHandle, from: number, to: number, onLine: (line: Buffer) => boolean, readTo: (offset: number) => void): Promise<void> {
  const buffer = Buffer.allocUnsafe(Math.min(PIECE, Math.max(0, to - from)));
  let held: Buffer[] = []; // the start of a line whose end is in a later piece
  let heldBytes = 0;
  let tooLong = false;
  for (let at = from; at < to; ) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, to - at), at);
    if (!bytesRead) return;
    const piece = buffer.subarray(0, bytesRead);
    let start = 0;
    for (let end = piece.indexOf(NEWLINE); end >= 0; end = piece.indexOf(NEWLINE, start)) {
      const rest = piece.subarray(start, end);
      const line = held.length ? Buffer.concat([...held, rest]) : rest;
      if (!tooLong && line.length && !onLine(line)) return;
      held = [];
      heldBytes = 0;
      tooLong = false;
      start = end + 1;
      readTo(at + start);
    }
    if (start < bytesRead) {
      heldBytes += bytesRead - start;
      if (heldBytes > LONGEST_LINE) tooLong = true;
      if (tooLong) held = [];
      else held.push(Buffer.from(piece.subarray(start)));
    }
    at += bytesRead;
  }
}

/** A fingerprint of what comes just before `offset`: the same as long as the file was only added to. */
export async function tailBefore(file: FileHandle, offset: number): Promise<string> {
  const length = Math.min(TAIL, offset);
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset - length);
  return createHash("sha256").update(buffer.subarray(0, bytesRead)).digest("hex").slice(0, 16);
}
