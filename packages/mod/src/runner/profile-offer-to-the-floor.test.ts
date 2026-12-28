import { expect, test } from "vitest";
import { tempRoot } from "../data-layer/fixture.js";
import { madeUpCounts } from "../profile/made-up-counts.js";
import { profileFiles } from "../profile/folder.js";
import { endOffer, openOffer, startOfferDays } from "../profile/offer.js";
import { writeWhole } from "../profile/whole-file.js";
import { createProfileOfferToTheFloor } from "./profile-offer-to-the-floor.js";

const settings = { countUsage: true, profileOfferDays: 1 };

async function floor(active = true, takes = [0, 1]) {
  const folder = tempRoot();
  await startOfferDays(folder, new Date(2026, 11, 10));
  if (active) await writeWhole(profileFiles(folder).totals, madeUpCounts({ codex: { from: "2026-12-01", days: { "2026-12-10": {} } } }, new Date()).totals);
  const up = [true, true];
  const sent: [number, object][] = [];
  const offer = createProfileOfferToTheFloor({ folder, offices: 2, settings: async () => settings, send: (i, m) => up[i]! && !!sent.push([i, m]), log: () => {}, lookMs: 10 });
  for (const i of takes) offer.taken(i);
  const until = async (n: number) => {
    for (const end = Date.now() + 5000; sent.length < n && Date.now() < end; ) await new Promise((r) => setTimeout(r, 5));
    // Long enough for a few more looks, which say nothing more.
    await new Promise((r) => setTimeout(r, 60));
    return sent.splice(0);
  };
  return { folder, up, offer, until };
}

test("each office is told once per link that the offer stands and that it ended, and nothing else", async () => {
  const t = await floor();
  const told = await t.until(2);
  expect(told).toEqual([[0, { type: "profile-offered", v: 1 }], [1, { type: "profile-offered", v: 1 }]]);
  t.offer.linked(1);
  t.offer.taken(1);
  expect(await t.until(1)).toEqual([[1, { type: "profile-offered", v: 1 }]]);
  await endOffer(t.folder);
  expect((await t.until(2)).map(([i, m]) => [i, m])).toEqual([[0, { type: "profile-offer-ended", v: 1 }], [1, { type: "profile-offer-ended", v: 1 }]]);
  t.offer.stop();
});

test("an office that hasn't said on its link that it takes the offer is told neither that it stands nor that it ended", async () => {
  const t = await floor(true, [1]);
  expect((await t.until(1)).map(([i]) => i)).toEqual([1]);
  // Its server was put back to an older version.
  t.offer.linked(1);
  expect(await t.until(0)).toEqual([]);
  await endOffer(t.folder);
  expect(await t.until(0)).toEqual([]);
  t.offer.stop();
});

test("an office whose link was down is told once it is up, and one never offered to is told nothing", async () => {
  const t = await floor();
  t.up[0] = false;
  expect((await t.until(1)).map(([i]) => i)).not.toContain(0);
  t.up[0] = true;
  expect((await t.until(1)).map(([i]) => i)).toEqual([0]);
  t.offer.stop();
  const quiet = await floor(false);
  quiet.offer.linked(0);
  quiet.offer.taken(0);
  expect(await quiet.until(0)).toEqual([]);
  quiet.offer.stop();
});

test("answered on a floor, it ends on this computer and on every other floor", async () => {
  const t = await floor();
  await t.until(2);
  t.offer.endedOnTheFloor();
  expect(await t.until(2)).toHaveLength(2);
  expect(await openOffer(t.folder, 1)).toBeNull();
  t.offer.stop();
});
