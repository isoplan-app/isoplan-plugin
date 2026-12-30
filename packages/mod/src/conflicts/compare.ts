// Two agents changed one file, on two computers or in two folders, and nothing need be pushed: what each
// computer's Isoplan app does to find out whether git could merge the two, and to agree on the lines where
// it couldn't (isoplan-app#490). The messages, and who sends which, are in the protocol's
// conflict-between-agents.ts. This has the work behind them: each function looks at the file as it is now.
//
// Both apps work it out in one exchange (`under`), whose secret only the two have (comparison-key.ts): every
// hash and key below is made with it.
//
// 1. The later side's app: `numbers`, for a `conflict-check`.
// 2. The other side's app: `compare`, which answers it, with its own lines where the two touch.
// 3. The later side's again: `marked` puts those lines beside its own. When git finds no conflict in them,
//    nothing is said of one.
// 4. Whoever proposes: `linesNow` has the lines of its own file where they touch. Whoever is to agree:
//    `marked`, for the proposal's lines, and `holds`, whether its own file has them yet.
//
// The rule that holds for all of it: `same` and `clean` are said only when git would merge the two as they
// are now. Anything in doubt is `cannot-tell`, with why for this computer's log.

import { ConflictLinesSchema, MAX_CONFLICT_CHANGES, MAX_CONFLICT_UNSEALED_BYTES, type ConflictLines, type ConflictNumbers, type ConflictPlace } from "@isoplan/protocol";
import type { RunGit } from "../handoff/git.js";
import { cantTell, type CannotTell } from "./cant-tell.js";
import { changesSince, WAYS, type Changes } from "./changed-lines.js";
import { editStillHere } from "./edit-still-here.js";
import { createFewAtOnce } from "./few-at-once.js";
import { createFileHistories, type FileHistory } from "./file-history.js";
import { fileWithKey } from "./file-with-key.js";
import { withGitApart, type GitApart } from "./git-apart.js";
import { inGitsForm, isFileMode, textOf, textsOf, type FileInGit } from "./git-form.js";
import { linesHash, nowHash, secretInExchange, versionHash, versionSecret } from "./hashes.js";
import { linesAt, linesOf, placesInFile, withLinesAt } from "./lines-at-places.js";
import { gapsOf, placeAt, touch, whereTheyTouch, type HeldPlace } from "./lines-touch.js";
import { markedLines } from "./marked-lines.js";
import { historySaid, versionToMergeFrom } from "./merge-from.js";
import { createRepoSecrets } from "./repo-secret.js";
import { around, type Around } from "./secret-near.js";
import { versionsToTell } from "./versions-to-tell.js";

/** The later side's change in numbers, as a `conflict-check` seals it. */
export type Numbers = Required<ConflictNumbers>;
/** Lines, and what it takes to seal them (seal.ts): the secret of the version they are for, and the texts `around` them. */
export interface LinesToSeal {
  lines: ConflictLines;
  secret: string;
  around: Around[];
}
/** How the two changes compare. `touches` has this side's lines where they do. */
export type Compared = { result: "same" | "clean" } | ({ result: "touches" } & LinesToSeal) | CannotTell;
/** The lines this side's own file has at some places of a version, and their hash. */
export interface LinesNow extends LinesToSeal {
  result: "lines";
  holds: string;
}

export interface Comparisons {
  /** The secret of the repo `file` is in; null when it has none, so no conflict may be opened (repo-secret.ts). */
  secretOf(file: string): Promise<string | null>;
  /** Where the file with this key is in the checkout that `near` is in, when nothing else says it; null when it isn't there. */
  fileWithKey(near: string, key: string): Promise<string | null>;
  /** The work of the two sides in one exchange, by its secret. */
  under(exchange: string): ComparedInExchange;
}

/** Every hash given here or returned is of that exchange. */
export interface ComparedInExchange {
  /** The secret of a version of `file`, by the version's hash, which opens what was sealed for it; null when this clone doesn't have that version. */
  secretFor(file: string, version: string): Promise<string | null>;
  /** `edited`: when this side's agent changed the file, so it is asked whether that is still there; null when that is known. */
  numbers(file: string, edited: number | null): Promise<{ result: "numbers"; numbers: Numbers } | CannotTell>;
  /** Answers the other side's numbers for `file`. `edited` as for `numbers`: with it, both sides must have a change of their own. */
  compare(file: string, theirs: ConflictNumbers, edited: number | null): Promise<Compared>;
  /** The other side's lines beside this side's, as marked blocks an agent can read, theirs named `theirName`; none when git merges the two. */
  marked(file: string, theirs: ConflictLines, theirName: string): Promise<{ result: "marked"; blocks: string[] } | CannotTell>;
  /** What this side's file has now at `places`, the other side's or an earlier proposal's: what its agent proposes. A place grows over this side's own changes that touch it. */
  linesNow(file: string, places: Pick<ConflictLines, "version" | "places">): Promise<LinesNow | CannotTell>;
  /** Whether this side's file has the proposed lines, with nothing else changed right beside them, and the hash of what it does have. */
  holds(file: string, proposed: ConflictLines): Promise<{ result: "holds"; theSame: boolean; holds: string } | CannotTell>;
}

interface Looked {
  git: GitApart;
  /** The repo's, in the exchange. */
  secret: string;
  file: FileInGit;
  history: FileHistory;
}

/** How many files are compared at a time. What an agent waits for with its tool isn't held up by them. */
const COMPARED_AT_ONCE = 3;

/** One for as long as the app runs, since it keeps what doesn't change. Every `file` is an absolute path. `linesMax`: the most lines one side sends the other. */
export function createComparisons({ run, timeoutMs, linesMax }: { run: RunGit; timeoutMs: number; linesMax: number }): Comparisons {
  const secrets = createRepoSecrets(run);
  const histories = createFileHistories();
  const inTurn = createFewAtOnce(COMPARED_AT_ONCE);

  const lookIn = (exchange: string) => <T>(at: string, work: (looked: Looked) => Promise<T>, edited: number | null = null): Promise<T | CannotTell> =>
    withGitApart(at, { run, timeoutMs }, async (git) => {
      // The history of the file by the name it was given, which is nearly always how git spells it.
      const early = histories(git, git.file);
      early.catch(() => {});
      const [reposSecret, file] = await Promise.all([secrets.of(git, git.left()), inGitsForm(git), edited !== null && editStillHere(git, git.file, edited)]);
      if (!reposSecret) cantTell("the repo's first commit isn't in this clone");
      return work({ git, secret: secretInExchange(exchange, reposSecret), file, history: file.path === git.file ? await early : await histories(git, file.path) });
    });

  /** The version the other side means, by its hash: its id, its text and its secret. On whatever branch it is, since another may be checked out by now. */
  const named = async ({ git, secret, file, history }: Looked, version: string) => {
    const isIt = (id: string) => versionHash(secret, id) === version;
    const id = history.find((c) => c.version && isFileMode(c.version.mode) && isIt(c.version.id))?.version?.id
      ?? (await git.ask("look for a version of the file", ["--literal-pathspecs", "rev-list", "--objects", "--all", "--", file.path])).split("\n").map((line) => line.split(" ", 1)[0]!).find(isIt)
      ?? cantTell("this clone doesn't have the version the lines are for");
    const text = await textOf(git, id);
    return { id, text, secret: versionSecret(secret, text) };
  };

  const changesTo = async ({ git, file }: Looked, version: string) => (await changesSince(git, [version], file.id)).get(version) ?? cantTell("this clone doesn't have the version's contents");

  const linesHeld = async (looked: Looked, { version, places }: Pick<ConflictLines, "version" | "places">): Promise<LinesNow> => {
    const { id, text, secret } = await named(looked, version);
    const { histogram } = await changesTo(looked, id);
    const lines = { version, places: linesAt(text, histogram, places) };
    return { result: "lines", lines, secret, around: aroundThem(looked, text, histogram, lines.places), holds: linesHash(secret, lines) };
  };

  /** Both files that lines at `places` are part of: this side's own, which `changes` made of the version, and the version. */
  const aroundThem = ({ file }: Looked, version: string, changes: readonly ConflictPlace[], places: readonly ConflictPlace[]) => [around(file.text, placesInFile(changes, places)), around(version, places)];

  return {
    async secretOf(at) {
      const found = await withGitApart(at, { run, timeoutMs }, (git) => secrets.of(git, git.left()));
      return typeof found === "string" ? found : null;
    },

    async fileWithKey(near, key) {
      const found = await withGitApart(near, { run, timeoutMs }, (git) => fileWithKey(git, key));
      return typeof found === "string" ? found : null;
    },

    under(exchange) {
      const lookedAt = lookIn(exchange);
      return {
        async secretFor(at, version) {
          const found = await lookedAt(at, async (looked) => (await named(looked, version)).secret);
          return typeof found === "string" ? found : null;
        },

        numbers: (at, edited) =>
          inTurn(() => lookedAt(at, async ({ git, secret, file, history }) => {
            const versions = await versionsToTell(git, history, file.path);
            const [changes, texts] = await Promise.all([changesSince(git, versions, file.id), textsOf(git, versions)]);
            const told = versions.flatMap((id) => {
              const version = versionHash(secret, id);
              const text = texts.get(id);
              const changed = text !== undefined && changes.has(id) ? heldPlaces(versionSecret(secret, text), version, changes.get(id)!).map(({ from, count, holds }) => ({ from, count, holds })) : null;
              return changed && changed.length <= MAX_CONFLICT_CHANGES ? [{ version, changed }] : [];
            });
            return { result: "numbers", numbers: { now: nowHash(secret, file), versions: told, history: historySaid(history, file.path, secret) } };
          }, edited)),

        compare: (at, theirs, edited) =>
          inTurn(() => lookedAt<Compared>(at, async (looked) => {
            const { git, secret, file, history } = looked;
            const isSame = theirs.now === nowHash(secret, file);
            // The same as an earlier version, neither side has what its agent changed. A file no commit has yet is new.
            if (isSame && (edited === null || !history.some((c) => c.version?.id === file.id))) return { result: "same" };
            const base = versionToMergeFrom(history, file.path, secret, theirs.history ?? cantTell("the other side didn't say which commits it has"));
            if (!isFileMode(base.mode)) cantTell("the two branches have it in common as something other than a file");
            const version = versionHash(secret, base.id);
            const theirChanges = theirs.versions.find((v) => v.version === version)?.changed ?? cantTell("the other side didn't say what it changed since the version the two have in common");
            // Nothing of its own since what both have: whatever that side's agent changed isn't in the file.
            if (edited !== null && (!theirChanges.length || file.id === base.id)) cantTell("one side's file has no change of its own, so what its agent changed is somewhere else");
            if (isSame) return { result: "same" };
            // Git takes the version from its base as it is, so it has to be text there too.
            const text = await textOf(git, base.id);
            const ofVersion = versionSecret(secret, text);
            const mine = await changesTo(looked, base.id);
            if (!whereTheyTouch(heldPlaces(ofVersion, version, mine), theirChanges).length) return { result: "clean" };
            const lines = { version, places: whereTheyTouch(held(ofVersion, version, mine.histogram), theirChanges).map(({ from, count, lines }) => ({ from, count, lines })) };
            if (!lines.places.length) cantTell("only some of git's ways to compare find that the two touch");
            return { result: "touches", lines: sendable(lines), secret: ofVersion, around: aroundThem(looked, text, mine.histogram, lines.places) };
          }, edited)),

        marked: (at, theirs, theirName) =>
          lookedAt(at, async (looked) => {
            const { text: version } = await named(looked, theirs.version);
            const theirFile = withLinesAt(version, theirs.places) ?? cantTell("the other side's lines don't fit the version they are for");
            return { result: "marked", blocks: await markedLines(looked.git, { version, mine: looked.file.text, theirs: theirFile, theirName }) };
          }),

        linesNow: (at, places) =>
          lookedAt(at, async (looked) => {
            const now = await linesHeld(looked, places);
            sendable(now.lines);
            return now;
          }),

        holds: (at, proposed) =>
          lookedAt(at, async (looked) => {
            const now = await linesHeld(looked, proposed);
            const wanted = linesHash(now.secret, proposed);
            if (now.holds === wanted || (await differsElsewhere(looked, proposed))) return { result: "holds", theSame: true, holds: wanted };
            return { result: "holds", theSame: false, holds: now.holds };
          }),
      };
    },
  };

  /** The lines, when they aren't more than one side sends the other. */
  function sendable(lines: ConflictLines): ConflictLines {
    const long = lines.places.reduce((sum, place) => sum + linesOf(place.lines).length, 0);
    if (long > linesMax) cantTell(`the lines where the two touch are ${long}, too many to send`);
    if (!ConflictLinesSchema.safeParse(lines).success || Buffer.byteLength(JSON.stringify(lines)) > MAX_CONFLICT_UNSEALED_BYTES) cantTell("the lines where the two touch are too many to send");
    return lines;
  }

  /**
   * Whether the file differs from the version with the proposed lines in it only away from them. It asks
   * git once more, since between equal lines git may place the same change elsewhere, going by what else
   * changed in the file.
   */
  async function differsElsewhere(looked: Looked, proposed: ConflictLines): Promise<boolean> {
    const { git } = looked;
    const agreed = withLinesAt((await named(looked, proposed.version)).text, proposed.places);
    if (agreed === null) return false;
    const id = (await git.ask("store the proposed lines", ["hash-object", "-w", "--no-filters", "--stdin"], { input: agreed })).trim();
    const mine = (await changesTo(looked, id)).histogram;
    let moved = 0;
    return proposed.places.every((place) => {
      const [first] = gapsOf(place);
      const count = linesOf(place.lines).length;
      const there = placeAt(first + moved, first + moved + count);
      moved += count - place.count;
      return !mine.some((change) => touch(change, there));
    });
  }
}

/** Each place with the hash of the lines it has now. `secret`: the version's. */
const held = (secret: string, version: string, places: readonly ConflictPlace[]): (ConflictPlace & HeldPlace)[] => places.map((place) => ({ ...place, holds: linesHash(secret, { version, places: [place] }) }));

/** The places of every way git compares, each once. */
function heldPlaces(secret: string, version: string, changes: Changes): HeldPlace[] {
  const all = WAYS.flatMap((way) => held(secret, version, changes[way]));
  return [...new Map(all.map((place) => [`${place.from} ${place.count} ${place.holds}`, place])).values()];
}
