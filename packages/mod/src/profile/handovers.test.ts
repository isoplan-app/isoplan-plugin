import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { profileFiles } from "./folder.js";
import { handoversByDay, readHandovers, recordHandover, startRecordingHandovers } from "./handovers.js";

const FIRST = new Date(2026, 11, 20, 23, 59);
const LATER = new Date(2026, 11, 22, 0, 1);

test("a handover counts once, on the day it was first recorded, sent and taken apart", async () => {
  const folder = tempRoot();
  await recordHandover(folder, "sent", "h1", FIRST);
  await recordHandover(folder, "sent", "h1", LATER);
  await recordHandover(folder, "taken", "h1", LATER);
  await recordHandover(folder, "taken", "__proto__", LATER);
  const kept = (await readHandovers(folder))!;
  expect(kept.since).toBe("2026-12-20");
  expect([...handoversByDay(kept)]).toEqual([
    ["2026-12-20", { sent: 1, taken: 0 }],
    ["2026-12-22", { sent: 0, taken: 2 }],
  ]);
});

test("the day recording started is kept, with no handover yet and after later ones", async () => {
  const folder = tempRoot();
  await startRecordingHandovers(folder, FIRST);
  await startRecordingHandovers(folder, LATER);
  await recordHandover(folder, "sent", "h1", LATER);
  expect((await readHandovers(folder))!.since).toBe("2026-12-20");
});

test("handovers recorded at the same moment are all kept", async () => {
  const folder = tempRoot();
  await Promise.all(Array.from({ length: 25 }, (_, i) => recordHandover(folder, i % 2 ? "sent" : "taken", `h${i}`, FIRST)));
  const kept = (await readHandovers(folder))!;
  expect(Object.keys(kept.sent).length + Object.keys(kept.taken).length).toBe(25);
  expect(fs.readdirSync(folder)).toEqual(["handovers.json"]);
});

test("one recorded while another process holds the file waits for it, and takes over from one that is gone", async () => {
  const folder = tempRoot();
  const lock = `${profileFiles(folder).handovers}.lock`;
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
  try {
    fs.writeFileSync(lock, JSON.stringify({ pid: other.pid }));
    const recorded = recordHandover(folder, "sent", "h1", FIRST);
    await new Promise((r) => setTimeout(r, 200));
    expect(await readHandovers(folder)).toBeNull();
    const gone = new Promise((r) => other.on("exit", r));
    other.kill();
    await gone;
    await recorded;
    expect(Object.keys((await readHandovers(folder))!.sent)).toEqual(["h1"]);
  } finally {
    other.kill();
  }
});

test("a file that can't be written never gets in the way of a handover", async () => {
  const inTheWay = path.join(tempRoot(), "file");
  fs.writeFileSync(inTheWay, "");
  await expect(recordHandover(inTheWay, "sent", "h1")).resolves.toBeUndefined();
});
