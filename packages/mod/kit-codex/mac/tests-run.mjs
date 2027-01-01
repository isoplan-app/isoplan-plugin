// What one run of tests gave, from vitest's JSON report, or why there is none.

import fs from "node:fs";
import { lastLines, plain } from "./run-step.mjs";

/** Lines of one failure's text that the result has: the message, and where it was. */
const LINES_EACH = 30;

/**
 * @typedef {{ name: string, text: string }} Failure
 * @typedef {{ what: string, passed: number, failed: Failure[], leftOut: number, seconds: number, broke?: string, skipped?: string }} TestsRun
 */

/** One that wasn't run, and why. @returns {TestsRun} */
export const notRun = (what, why) => ({ what, passed: 0, failed: [], leftOut: 0, seconds: 0, skipped: why });

/** One that a step before its tests ended. @returns {TestsRun} */
export const brokeOff = (what, doing, step) => ({ what, passed: 0, failed: [], leftOut: 0, seconds: step.seconds, broke: `${doing} ${step.tookTooLong ? "took too long" : "failed"}:\n${lastLines(step.log)}` });

const shortened = (text) => {
  const lines = plain(text).split("\n").filter((line) => !/^\s+at .*(node_modules|node:internal)/.test(line));
  return lines.length > LINES_EACH ? [...lines.slice(0, LINES_EACH), `… and ${lines.length - LINES_EACH} more lines`].join("\n") : lines.join("\n");
};

/** @param {{ ok: boolean, log: string, seconds: number, tookTooLong: boolean }} step @returns {TestsRun} */
export function testsRun(what, report, step) {
  if (!fs.existsSync(report)) return brokeOff(what, "The run", step);
  const { testResults } = JSON.parse(fs.readFileSync(report, "utf8"));
  const run = { what, passed: 0, failed: [], leftOut: 0, seconds: step.seconds };
  for (const { name: file, message, assertionResults: tests } of testResults) {
    const inFile = file.split("/").at(-1);
    for (const { status, fullName, failureMessages } of tests) {
      if (status === "passed") run.passed++;
      else if (status === "failed") run.failed.push({ name: `${inFile}: ${fullName}`, text: shortened(failureMessages?.join("\n") ?? "") });
      else run.leftOut++;
    }
    // A file that couldn't be loaded, or whose set-up failed, has no failed test to show it.
    if (message && !tests.some(({ status }) => status === "failed")) run.failed.push({ name: inFile, text: shortened(message) });
  }
  // Every test passed and vitest still says no: an error outside of them, which only its output has.
  if (!step.ok && !run.failed.length) run.broke = `The run ended with an error outside its tests:\n${lastLines(step.log)}`;
  return run;
}
