// The lines of a stream of messages, one JSON a line. Only a newline ends one: JSON may have U+2028 and
// U+2029 as they are inside a string, where node:readline ends a line as well.

import type { Readable } from "node:stream";

export function onLines(stream: Readable, line: (text: string) => void): void {
  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (piece: string) => {
    buffer += piece;
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const text = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (text) line(text);
    }
  });
}
