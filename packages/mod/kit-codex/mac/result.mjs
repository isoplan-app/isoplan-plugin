// The text of the result: one line that says it all, then this Mac, each run and the text of each failure.

/** @import { TestsRun } from "./tests-run.mjs" */

/** Enough for some fifty failures, and still pasted in one go. */
const MOST = 60_000;

const time = (seconds) => (seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);
const indented = (text) => text.split("\n").map((line) => `    ${line}`.trimEnd()).join("\n");
const isFine = ({ failed, broke }) => !failed.length && !broke;

/** @param {TestsRun[]} runs */
export function inOneLine(runs) {
  const checks = runs.reduce((n, { passed, failed }) => n + passed + failed.length, 0);
  const failed = runs.reduce((n, run) => n + run.failed.length, 0);
  const [broke, skipped] = [runs.filter((run) => run.broke), runs.filter((run) => run.skipped)];
  const said = [];
  if (failed) said.push(`${failed} of ${checks} checks failed`);
  else if (checks) said.push(broke.length ? `the ${checks} checks that ran passed` : `all ${checks} checks passed`);
  if (broke.length) said.push(`not finished: ${broke.map(({ what }) => what).join(", ")}`);
  if (skipped.length) said.push(`not run: ${skipped.map(({ what }) => what).join(", ")}`);
  return said.join("; ") || "nothing was run";
}

/** @param {TestsRun} run */
function oneRun(run) {
  if (run.skipped) return `${run.what}: not run. ${run.skipped}`;
  const { passed, failed, leftOut, seconds, broke } = run;
  const lines = [`${run.what}: ${passed} passed, ${failed.length} failed${leftOut ? `, ${leftOut} left out` : ""}, in ${time(seconds)}${isFine(run) ? "" : "  <-- look here"}`];
  if (broke) lines.push(indented(broke));
  for (const { name, text } of failed) lines.push(`  FAILED ${name}`, indented(text));
  return lines.join("\n");
}

/**
 * @param {{ facts: string[], runs: TestsRun[], notes: string[], hide: (text: string) => string }} o
 * `facts` is what this Mac has, a line each; `hide` takes out what names the person (without-names.mjs).
 */
export function resultText({ facts, runs, notes, hide }) {
  const text = hide([`Isoplan in Codex on a Mac: ${inOneLine(runs)}`, "", ...facts, "", ...runs.flatMap((run) => [oneRun(run), ""]), ...notes].join("\n")).trimEnd();
  return `${text.length > MOST ? `${text.slice(0, MOST)}\n… cut here: ${text.length - MOST} more characters` : text}\n`;
}
