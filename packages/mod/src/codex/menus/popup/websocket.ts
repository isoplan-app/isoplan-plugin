// The client side of a WebSocket over any two streams, as far as Codex's background server needs it: text
// messages both ways, and an answer to its pings. Its socket speaks WebSocket, and Node can't open that
// socket on Windows, so it is reached through a program's stdin and stdout, which Node's own client can't use.

import { randomBytes } from "node:crypto";
import type { Readable, Writable } from "node:stream";

const TEXT = 1;
const CLOSE = 8;
const PING = 9;
const PONG = 10;

/** Opens it, and calls `onMessage` with each text message; `send` sends one. It rejects when the other side won't have it, or `input` ends first. */
export function openWebSocket(input: Readable, output: Writable, onMessage: (text: string) => void): Promise<{ send(text: string): void }> {
  let left = Buffer.alloc(0);
  let isOpen = false;
  let pieces: Buffer[] = [];
  const send = (opcode: number, data: Buffer) => void (output.writable && output.write(frame(opcode, data)));

  return new Promise((resolve, reject) => {
    input.on("end", () => reject(new Error("the connection ended before it was open")));
    input.on("error", reject);
    output.on("error", reject);
    input.on("data", (data: Buffer) => {
      left = Buffer.concat([left, data]);
      if (!isOpen) {
        const end = left.indexOf("\r\n\r\n");
        if (end < 0) return;
        const [status = ""] = left.toString("latin1", 0, end).split("\r\n");
        left = left.subarray(end + 4);
        if (!/^HTTP\/1\.1 101\b/.test(status)) return reject(new Error(`it answered "${status}"`));
        isOpen = true;
        resolve({ send: (text) => send(TEXT, Buffer.from(text)) });
      }
      for (let read = readFrame(left); read; read = readFrame(left)) {
        left = left.subarray(read.length);
        if (read.opcode === PING) send(PONG, read.data);
        else if (read.opcode < CLOSE) {
          pieces.push(Buffer.from(read.data));
          if (!read.isLast) continue;
          const text = Buffer.concat(pieces).toString("utf8");
          pieces = [];
          onMessage(text);
        }
      }
    });
    output.write(["GET / HTTP/1.1", "Host: localhost", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13", `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`, "", ""].join("\r\n"));
  });
}

/** A whole message, masked, as a client's must be. */
function frame(opcode: number, data: Buffer): Buffer {
  const size = data.length < 126 ? Buffer.from([data.length]) : data.length < 2 ** 16 ? Buffer.alloc(3) : Buffer.alloc(9);
  if (size.length === 3) {
    size[0] = 126;
    size.writeUInt16BE(data.length, 1);
  } else if (size.length === 9) {
    size[0] = 127;
    size.writeBigUInt64BE(BigInt(data.length), 1);
  }
  size[0]! |= 0x80;
  const mask = randomBytes(4);
  return Buffer.concat([Buffer.from([0x80 | opcode]), size, mask, data.map((byte, i) => byte ^ mask[i % 4]!)]);
}

/** The first frame of `data`, with its length there; null until all of it has come. A server's isn't masked. */
function readFrame(data: Buffer): { opcode: number; isLast: boolean; data: Buffer; length: number } | null {
  if (data.length < 2) return null;
  let size = data[1]! & 0x7f;
  let start = 2;
  if (size === 126) {
    if (data.length < 4) return null;
    size = data.readUInt16BE(2);
    start = 4;
  } else if (size === 127) {
    if (data.length < 10) return null;
    size = Number(data.readBigUInt64BE(2));
    start = 10;
  }
  if (data.length < start + size) return null;
  return { opcode: data[0]! & 0x0f, isLast: (data[0]! & 0x80) !== 0, data: data.subarray(start, start + size), length: start + size };
}
