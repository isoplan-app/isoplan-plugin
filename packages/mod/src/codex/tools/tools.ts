// The model's tools, in the order it is told of them. None changes a setting of an office's: only the
// person's own keys do (menus/).

import { agreeOnConflict } from "./agree-on-conflict.js";
import { askEarlierSession } from "./ask-earlier-session.js";
import { checkConflict } from "./check-conflict.js";
import { conflictResolved } from "./conflict-resolved.js";
import { connectOffice } from "./connect-office.js";
import { handOver } from "./hand-over.js";
import type { ModelTool } from "./model-tool.js";
import { multiplayerGiveOutcome } from "./multiplayer-give-outcome.js";
import { multiplayerInvite } from "./multiplayer-invite.js";
import { multiplayerSendPoint } from "./multiplayer-send-point.js";
import { multiplayerWriteBrief } from "./multiplayer-write-brief.js";
import { prepareHandover } from "./prepare-handover.js";
import { takeHandover } from "./take-handover.js";

export const MODEL_TOOLS: readonly ModelTool[] = [prepareHandover, handOver, takeHandover, checkConflict, conflictResolved, agreeOnConflict, askEarlierSession, multiplayerInvite, multiplayerWriteBrief, multiplayerGiveOutcome, multiplayerSendPoint, connectOffice];
