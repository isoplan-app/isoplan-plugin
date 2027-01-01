// Where Isoplan's one status line is drawn. Claude Code draws a plugin's own status ($.ui.status) in
// its warning colour behind a warning sign, and shows a colour written into the text as characters
// (tested with 2.1.358). So on the terminal the line is drawn here instead, in Isoplan blue as the
// band is, where Claude Code draws the status line of the person's own settings: below theirs, which
// stays as it is.
//
// $.ui.status still has the line in a build that never asks for that drawing, and while the session is
// also on another surface, such as a phone, where that drawing doesn't exist. It reaches every surface
// at once, so then the terminal shows it there too, rather than twice.

import { BAND_LABEL, isoplanBlue } from "./band.js";
import type { Host, On, RenderInput, RenderNode } from "./host.js";

let line: string | undefined;
let isAsked = false; // Claude Code asks for the drawing
let isElsewhere = false; // the session is on another surface than the terminal
let isInStatus = false; // $.ui.status has a line

const isDrawnHere = () => isAsked && !isElsewhere;

export function showStatusLine($: Host, text: string | undefined): void {
  line = text;
  place($);
}

function place($: Host): void {
  if (!isDrawnHere()) {
    $.ui.status(line);
    isInStatus = line !== undefined;
  } else if (isInStatus) {
    $.ui.status(undefined);
    isInStatus = false;
  }
  if (!isAsked) return;
  try {
    $.ui.invalidate!("ui.render"); // throws when the host has no invalidate
  } catch {
    // Drawn again at its next draw.
  }
}

async function readSurfaces($: Host): Promise<void> {
  try {
    const was = isElsewhere;
    isElsewhere = (await $.session.surfaces!()).some((surface) => surface !== "terminal"); // throws when the host has none
    if (isElsewhere !== was) place($);
  } catch {
    // The terminal alone.
  }
}

async function drawn($: Host, e: RenderInput, next: (e: RenderInput) => Promise<RenderNode>, theme: unknown): Promise<RenderNode> {
  if (!isAsked) {
    isAsked = true;
    if (isDrawnHere() && isInStatus) {
      $.ui.status(undefined);
      isInStatus = false;
    }
  }
  const theirs = await next(e);
  if (line === undefined || !isDrawnHere()) return theirs;
  const { Box, Text } = $.ui.resolve(e);
  const color = isoplanBlue(theme);
  return Box({ flexDirection: "column", children: [theirs, Text({ color, children: [Text({ bold: true, children: [BAND_LABEL] }), ` · ${line}`] })] });
}

// The session came onto another surface, or left it.
async function surfacesChanged($: Host, e: object, next: (e: object) => Promise<unknown>): Promise<unknown> {
  const result = await next(e);
  void readSurfaces($);
  return result;
}

/** `theme`: the Claude Code theme's name, as it is when the line is drawn. */
export function registerStatusLine(on: On, theme: () => unknown): void {
  // A build without one of these refuses it, and the line stays in $.ui.status. Each event is written
  // out: Claude Code loads no hooks module that names one any other way.
  try {
    on("session.attach", surfacesChanged);
    on("session.detach", surfacesChanged);
    on("ui.render", { component: "StatusLine" }, ($, e, next) => drawn($, e, next, theme())).catch(($, e, next) => next(e));
  } catch {
    // $.ui.status alone.
  }
}

export const startStatusLine = ($: Host): void => void readSurfaces($);
