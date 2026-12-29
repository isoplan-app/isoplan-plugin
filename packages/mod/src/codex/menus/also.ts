// Another menu of Isoplan's that is a choice in the one that is open: `$isoplan:menu` opens the one that is
// most needed, and the others are reached from there.

import type { MenuItem, MenuScreen } from "../../band/menu-screen.js";
import type { PersonsPrompt, Used } from "../prompt/step.js";

export interface AlsoMenu extends MenuItem {
  settingChange: null;
  open(prompt: PersonsPrompt): Promise<Used | null>;
}

export const alsoMenu = (label: string, open: AlsoMenu["open"]): AlsoMenu => ({ label, settingChange: null, open });

/** `screen` with the others before its way out, which is last. */
export const withAlso = (screen: MenuScreen, also: readonly AlsoMenu[]): MenuScreen => ({ ...screen, items: [...screen.items.slice(0, -1), ...also, ...screen.items.slice(-1)] });

export const isAlso = (item: MenuItem, also: readonly AlsoMenu[]): item is AlsoMenu => (also as readonly MenuItem[]).includes(item);
