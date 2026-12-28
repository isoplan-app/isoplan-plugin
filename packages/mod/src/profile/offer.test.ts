import fs from "node:fs";
import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { deleteCounts } from "./counting.js";
import { profileFiles } from "./folder.js";
import { daysFrom, madeUpCounts } from "./made-up-counts.js";
import { endOffer, offerShown, openOffer, startOfferDays } from "./offer.js";
import { writeWhole } from "./whole-file.js";

const START = new Date(2026, 11, 10, 12);

/** A computer that counted `n` active days since the 10th, and two years of days from before. */
async function counted(n: number, folder = tempRoot()) {
  await startOfferDays(folder, START);
  const days = Object.fromEntries([...daysFrom("2026-11-01", 20), ...daysFrom("2026-12-10", n)].map((d) => [d, { started: 2 }]));
  await writeWhole(profileFiles(folder).totals, madeUpCounts({ "claude-code": { from: "2026-11-01", days } }, START).totals);
  return folder;
}

test("it opens at the seventh active day since counting started here, however much history there was, with every session so far", async () => {
  const folder = await counted(6);
  expect(await openOffer(folder, 7)).toBeNull();
  await counted(7, folder);
  expect(await openOffer(folder, 7)).toEqual({ sessions: 54, shownIn: null });
});

test("only the first session to draw it keeps it, and ending it is for good", async () => {
  const folder = await counted(7);
  await Promise.all([offerShown(folder, "s1"), offerShown(folder, "s2")]);
  const { shownIn } = (await openOffer(folder, 7))!;
  expect(["s1", "s2"]).toContain(shownIn);
  await offerShown(folder, "s3");
  expect((await openOffer(folder, 7))!.shownIn).toBe(shownIn);
  await endOffer(folder);
  await startOfferDays(folder, START);
  await offerShown(folder, "s4");
  expect(await openOffer(folder, 7)).toBeNull();
});

test("it is never open while a profile is connected, or once the person deleted theirs", async () => {
  const connected = await counted(7);
  fs.writeFileSync(profileFiles(connected).account, "{}");
  expect(await openOffer(connected, 7)).toBeNull();

  const deleted = await counted(7);
  fs.writeFileSync(profileFiles(deleted).stopped, "{}");
  await deleteCounts(deleted);
  await startOfferDays(deleted);
  await endOffer(deleted);
  expect(fs.readdirSync(deleted)).toEqual(["stopped.json"]);
  expect(await openOffer(deleted, 0)).toBeNull();
});
