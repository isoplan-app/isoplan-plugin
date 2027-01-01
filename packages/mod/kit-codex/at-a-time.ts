// How many of the kit's files run at a time. Each has windows of Codex, whose keys and screen it times, so
// a computer that is short of either cores or memory makes them slow enough to fail. Measured with Codex
// 0.180 on 16 cores and 64 GB: one file at a time took 25 minutes, six took 6 and eight took 4, with about
// 1.3 GB for each at most, and less than a core. They get more than twice that, for what else the computer does.
//
// ISOPLAN_KIT_AT_A_TIME says another number.

import os from "node:os";

const CORES_EACH = 2;
const MEMORY_EACH = 3 * 2 ** 30;
/** More than this gains nothing: with eight, all are done about when the longest one is, which waits for minutes on Isoplan's own clock. */
const MOST = 8;

/** The memory of this computer, or of the container it runs in. */
const memoryHere = () => Math.min(os.totalmem(), process.constrainedMemory() || Infinity);

export function filesAtATime(cores = os.availableParallelism(), memory = memoryHere(), named = process.env.ISOPLAN_KIT_AT_A_TIME): number {
  if (Number(named) >= 1) return Math.floor(Number(named));
  return Math.max(1, Math.min(MOST, Math.floor(cores / CORES_EACH), Math.floor(memory / MEMORY_EACH)));
}
