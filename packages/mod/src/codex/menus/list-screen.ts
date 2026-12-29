// A menu's screen as a numbered list has it: the way out last, which the list numbers 0
// (band/numbered-list.ts), and with a line to type where to type it, as a list has no line of its own.

import type { MenuScreen } from "../../band/menu-screen.js";
import type { OpenMenu } from "./open-menu.js";

export function listScreen(menu: OpenMenu): MenuScreen | null {
  const screen = menu.screen();
  if (!screen) return null;
  const wayOut = screen.items.findLast(menu.isWayOut);
  const items = wayOut ? [...screen.items.filter((item) => item !== wayOut), wayOut] : screen.items;
  const line = screen.field && menu.line();
  if (!line) return { ...screen, items };
  // The first choice does what the line is for: with nothing typed there is nothing to do it with yet.
  if (line.typed === null) return { ...screen, detail: [], field: { typed: "", text: line.howTo }, items: items.slice(1) };
  return { ...screen, detail: [], field: { ...screen.field!, text: line.typed }, items };
}
