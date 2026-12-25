// Whether Codex will take a footer: it drops one that breaks a rule and then shows Isoplan's no more in
// that session, so every one is checked before it is sent. The limits are Codex's own.

import type { Element, UiTree } from "./ui-tree.js";

const MAX_JSON = 64 * 1024;
const MAX_TEXT = 16 * 1024;
const MAX_NODES = 256;
const MAX_DEPTH = 16;
const TYPES = new Set(["text", "link", "row", "col", "spacer"]);
const COLOR = /^(?:primary|surface|accent|red|green|yellow|blue|magenta|cyan|white|black|status-(?:model|path|branch|state|usage|limit|metadata|mode|thread|progress)|#[0-9a-f]{6})$/i;

const isCount = (n: unknown) => n === undefined || (Number.isSafeInteger(n) && (n as number) >= 0);

/** Why Codex wouldn't take `tree`; null when it would. */
export function whyNotSendable(tree: UiTree): string | null {
  if (tree === null) return null;
  let nodes = 0;
  let text = 0;
  const look = (element: Element, depth: number): string | null => {
    if (++nodes > MAX_NODES) return "too many elements";
    if (depth > MAX_DEPTH) return "too deep";
    if (typeof element === "string") {
      text += Buffer.byteLength(element);
      return null;
    }
    if (!TYPES.has(element?.type)) return `an element of type ${String(element?.type)}`;
    if (element.type === "spacer") return null;
    const props = ("props" in element && element.props ? element.props : {}) as Record<string, unknown>;
    for (const name of ["color", "background"]) if (props[name] !== undefined && !COLOR.test(String(props[name]))) return `the colour ${String(props[name])}`;
    if ((element.type === "row" || element.type === "col") && props.gap === undefined) return "a row or column without a gap";
    if (!isCount(props.gap) || !isCount(props.rowGap)) return "a gap that isn't a whole number";
    if (props.maxLines !== undefined && !(Number.isSafeInteger(props.maxLines) && (props.maxLines as number) > 0)) return "maxLines that isn't a whole number above 0";
    if (element.type === "link" && !/^https?:\/\/[^\s\p{Cc}]+$/u.test(String(props.href))) return "a link that isn't a web address";
    if (!Array.isArray(element.children)) return "no children";
    for (const child of element.children) {
      const why = look(child, depth + 1);
      if (why) return why;
    }
    return null;
  };
  const why = look(tree, 0);
  return why ?? (text > MAX_TEXT ? "too much text" : JSON.stringify(tree).length > MAX_JSON ? "too large" : null);
}
