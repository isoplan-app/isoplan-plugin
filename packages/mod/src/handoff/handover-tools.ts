// The handover commands as tools: prepare_handover, hand_over and take_handover (isoplan-app#490),
// each from its arguments to what the agent is told, for the session `call` names. The tools' names,
// descriptions and schemas are the server's that offers them; adding a repo to an office isn't one of
// them, as no tool changes a setting.

import fs from "node:fs/promises";
import path from "node:path";
import type { Told } from "../pipe/pipe.js";
import { handOver } from "./hand-over.js";
import type { HandoverCall } from "./handover-call.js";
import { prepareHandover } from "./prepare-handover.js";
import { preparedForText } from "./prepared-text.js";
import { stoppedText } from "./stop.js";
import { takeHere } from "./take-here.js";
import { takenText } from "./taken-text.js";
import { writtenAsText, type WrittenText } from "./written-as-text.js";

const told = (work: Promise<string>): Promise<Told> =>
  work.then(
    (text) => ({ text }),
    (err: unknown) => ({ text: stoppedText(err), failed: true as const }),
  );

/** With a `task`, a spin-off: the task goes with the hand-over even when it isn't given again there. */
export const prepareHandoverTool = (call: HandoverCall, { to, task, office }: { to?: string; task?: string | null; office?: string | null }): Promise<Told> =>
  told(
    (async () => {
      const howToWriteIt = (await fs.readFile(path.join(call.modDir, "prompts", "hand-over-tool.md"), "utf8")).trim();
      const prepared = await prepareHandover(call, { to, office: office || null, spinOff: !!task?.trim(), task: task?.trim() });
      return preparedForText(prepared, call.called, howToWriteIt);
    })(),
  );

export const handOverTool = (call: HandoverCall, { id, to, office, push_anyway: pushAnyway, ...written }: { id?: string; to?: string; office?: string | null; push_anyway?: readonly string[] | null } & WrittenText): Promise<Told> =>
  told(handOver(call, { id, to, office: office || null, pushAnyway: pushAnyway ?? [], written: writtenAsText(written) }).then((h) => h.text));

/** `beforeCodeIsUsed` may stop the take there (take-here.ts TakeAsked). */
export const takeHandoverTool = (call: HandoverCall, { code, office }: { code?: string; office?: string | null }, beforeCodeIsUsed?: () => void): Promise<Told> =>
  told(takeHere(call, { code: code ?? "", office: office || null, beforeCodeIsUsed }).then((taken) => takenText(call, taken)));
