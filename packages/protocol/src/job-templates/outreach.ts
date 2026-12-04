import { FlowchartJobSchema, type FlowchartJob } from "../flowchart-job.js";
import outreach from "./outreach.json" with { type: "json" };

// The outreach job's flowchart, written in outreach.json: one human-editable file holding its steps,
// briefs, tools and numbers. Its places, who qualifies, how it writes and its tools are filled by the
// outreach job template's stages (#457). Made-up companies only.

/**
 * The outreach job's flowchart, parsed afresh on each call: what isoplan-app's outreach job template
 * (#457) starts from, and what the plugin's rigs run. Nothing runs at import, so a bundle that never
 * calls it drops the JSON.
 */
export function outreachFlowchartJob(): FlowchartJob {
  return FlowchartJobSchema.parse(structuredClone(outreach));
}
