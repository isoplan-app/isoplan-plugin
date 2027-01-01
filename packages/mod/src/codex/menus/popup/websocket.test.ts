// The WebSocket over a program's stdin and stdout, against a real server's (ws) on the other end.

import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { openWebSocket } from "./websocket.js";

async function server(onSocket: (socket: WebSocket) => void): Promise<net.Socket> {
  const listener = http.createServer((_request, response) => response.writeHead(404).end());
  new WebSocketServer({ server: listener, maxPayload: 2 ** 22 }).on("connection", onSocket);
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const stream = net.connect((listener.address() as AddressInfo).port, "127.0.0.1");
  onTestFinished(() => new Promise<void>((resolve) => (stream.destroy(), listener.closeAllConnections(), listener.close(() => resolve()))));
  return stream;
}

test("messages of every length go both ways whole", async () => {
  const stream = await server((socket) => socket.on("message", (data) => socket.send(String(data))));
  const got: string[] = [];
  const socket = await openWebSocket(stream, stream, (text) => got.push(text));
  // Each side of the two lengths a frame's size is written in more bytes from.
  const sent = [1, 125, 126, 65535, 65536, 1_000_000].map((n) => "é".repeat(n).slice(0, n));
  for (const text of sent) socket.send(text);
  await expect.poll(() => got.length, { timeout: 5000 }).toBe(sent.length);
  expect(got).toEqual(sent);
});

test("a message in pieces is one message, and a ping is answered", async () => {
  let ponged = false;
  const stream = await server((socket) => {
    socket.on("pong", () => (ponged = true));
    socket.ping();
    socket.send("one ", { fin: false });
    socket.send("message", { fin: true });
  });
  const got: string[] = [];
  await openWebSocket(stream, stream, (text) => got.push(text));
  await expect.poll(() => got).toEqual(["one message"]);
  await expect.poll(() => ponged).toBe(true);
});

test("a server that isn't one, or that goes, is an error and never a wait without end", async () => {
  const listener = net.createServer((socket) => socket.once("data", () => socket.end("HTTP/1.1 404 Not Found\r\n\r\n")));
  await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const stream = net.connect((listener.address() as AddressInfo).port, "127.0.0.1");
  onTestFinished(() => void (stream.destroy(), listener.close()));
  await expect(openWebSocket(stream, stream, () => {})).rejects.toThrow("404");
});
