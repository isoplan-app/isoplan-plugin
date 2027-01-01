// Takes out of a text what names the person or their Mac: their user name, name and email, the Mac's names
// and their folders. check-this-mac.sh collects those words, a line each: what it is, a tab, the word.

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Shorter ones are in too many other words, and say nothing. */
const LEAST = 3;
const STANDS_FOR = { user: "<person>", computer: "<this Mac>" };

/** @param {string} words @param {string} folder the check's own folder @returns {(text: string) => string} */
export function withoutNames(words, folder) {
  const all = words.split("\n").map((line) => line.split("\t")).filter(([, word]) => (word?.trim().length ?? 0) >= LEAST);
  const home = all.find(([kind]) => kind === "home")?.[1];
  // A full name also in its parts, and the longest first, so none is left half replaced.
  const names = all
    .filter(([kind]) => kind in STANDS_FOR)
    .flatMap(([kind, word]) => [word.trim(), ...(kind === "user" && !word.includes("@") ? word.trim().split(/\s+/) : [])].map((name) => ({ name, as: STANDS_FOR[kind] })))
    .filter(({ name }) => name.length >= LEAST)
    .sort((a, b) => b.name.length - a.name.length);
  const swaps = [
    [new RegExp(`(/private)?${escaped(folder.replace(/^\/private/, ""))}`, "g"), "<the check>"],
    ...(home ? [[new RegExp(escaped(home), "g"), "~"]] : []),
    // Whole words only, whatever their case: "sam" isn't "same".
    ...names.map(({ name, as }) => [new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "giu"), as]),
    [/\/Users\/(?!Shared\b)[^/\s"':]+/g, "/Users/<person>"],
  ];
  return (text) => swaps.reduce((out, [what, as]) => out.replace(what, () => as), text);
}
