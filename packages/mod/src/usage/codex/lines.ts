// A session file's lines, one at a time: a file can be hundreds of megabytes, so it is never held whole.

import { createReadStream } from "node:fs";
import { pipeline, type Duplex, type Readable } from "node:stream";
import zlib from "node:zlib";

/** A line past this holds a picture or a tool's output, never anything that is counted. */
const MAX_LINE_BYTES = 16 * 1024 * 1024;

export interface Line {
  /** Null for one longer than the cap. */
  text: string | null;
  /** False for a last line with no line end: one still being written, or a file cut off. */
  ended: boolean;
}

export type Unzip = () => Duplex;

/** How a `.zst` file is opened; null on a Node from before 22.15, which can't. */
export const zstdUnzip: Unzip | null = typeof zlib.createZstdDecompress === "function" ? () => zlib.createZstdDecompress() : null;

export async function* linesOf(path: string, unzip: Unzip | null, maxBytes = MAX_LINE_BYTES): AsyncGenerator<Line> {
  const file = createReadStream(path);
  let source: Readable = file;
  // pipeline hands an error of either stream to the loop below, which throws it.
  if (unzip) source = pipeline(file, unzip(), () => {});
  let parts: Buffer[] = [];
  let bytes = 0;
  const keep = (part: Buffer) => {
    bytes += part.length;
    if (bytes > maxBytes) parts = [];
    else if (part.length) parts.push(part);
  };
  const take = (ended: boolean): Line => {
    const line = { text: bytes > maxBytes ? null : Buffer.concat(parts).toString("utf8"), ended };
    parts = [];
    bytes = 0;
    return line;
  };
  try {
    for await (const chunk of source as AsyncIterable<Buffer>) {
      let from = 0;
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, from)) {
        keep(chunk.subarray(from, end));
        yield take(true);
        from = end + 1;
      }
      keep(chunk.subarray(from));
    }
    if (bytes) yield take(false);
  } finally {
    source.destroy();
    file.destroy();
  }
}
