// What the footer's lines have in common that offer something with a number to type for each thing to do.

import { together, type Piece } from "./flow.js";

// More than an office lets a title have, and than a name or a repo has: only what was made to take the footer over is cut here.
export const NAME_COLUMNS = 40;
export const TITLE_COLUMNS = 60;

export const key = (number: number, label: string): Piece => ({ text: together(`${number} ${label}`), elements: [{ type: "text", props: { weight: "bold" }, children: [String(number)] }, together(` ${label}`)], isMust: true });

/** A prompt is sent with Enter, and a number too. */
export const thenEnter = (): Piece => ({ text: together("then Enter"), isMust: true });
