// What a person does with one of Isoplan's menus on Codex's screen: picks with the arrow keys, or types
// the number a list gives a choice, and the code it asks for.

import { KEYS, type Screen } from "./screen.js";

/** Moves to the choice with `label` in the menu that is open, and picks it. */
export async function choose(codex: Screen, label: string): Promise<void> {
  const choice = (marked: boolean) => new RegExp(`^[^\\w\\n]*${marked ? "› *" : ""}\\d+\\. .*${label}`, "m");
  await codex.until(choice(false));
  for (let i = 0; i < 15 && !choice(true).test(codex.text()); i++) await codex.press(KEYS.down);
  await codex.press(KEYS.enter);
}

/** Types the number the newest list gives the choice with `label`. */
export async function chooseByNumber(codex: Screen, label: string): Promise<void> {
  const choice = new RegExp(`(\\d+)\\.? [^\\n]*${label}`, "g");
  await codex.until(new RegExp(choice.source));
  await codex.type([...codex.text().matchAll(choice)].at(-1)![1]!);
}

/** The code the newest list asks for: only the person's screen has it. */
export async function codeShown(codex: Screen): Promise<string> {
  await codex.until(/Type [A-Z]{4} to confirm/);
  return [...codex.text().matchAll(/Type ([A-Z]{4}) to confirm/g)].at(-1)![1]!;
}
