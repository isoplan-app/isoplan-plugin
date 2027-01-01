// How the handover commands' text names the way they are called again: from the agent's shell, by the
// script's name, flags and files (dist/handoff.js, main.ts), or as a tool, by its name and arguments
// (isoplan-app#490: Codex's sandbox keeps git and the network from what its agent runs in a shell, so
// there the same commands are tools). What is said the same either way isn't here, and neither is
// what depends on the coding agent (agent-words.ts).

export interface HowItIsCalled {
  /** The hand-over called once more, as in "Shorten it and <handOverAgain>." */
  handOverAgain: string;
  /** The same with the handoff's id. */
  handOverAgainWithId(id: string): string;
  /** Said when the hand-over is given no handoff id. */
  missingId: string;
  /** What to do with the office the person picked, after "Ask which one to hand over in, then". */
  withTheOffice: string;
  /** How it is called again to hand over in this office. */
  inOffice(label: string): string;
  /** How the office a prepare chose goes to the hand-over, when more than one takes the repo. */
  passOffice(label: string): string;
  /** The argument that pushes held commits all the same, and what it takes. */
  pushAnyway: string;
  pushAnywayTakes: string;
  /** After "Take the secrets out, or, if they aren't any,": how to push these held commits, each as the argument takes it. */
  pushTheseAnyway(commits: readonly string[], keepingEarlier: boolean): string;
}

export const AS_A_SCRIPT: HowItIsCalled = {
  handOverAgain: "run hand-over again",
  handOverAgainWithId: (id) => `run hand-over again with --id ${id}`,
  missingId: "Missing --id: run prepare first.",
  withTheOffice: 'run this again with --office "<label>"',
  inOffice: (label) => `use --office "${label}"`,
  passOffice: (label) => `pass --office "${label}" to hand-over`,
  pushAnyway: "--push-anyway",
  pushAnywayTakes: "--push-anyway takes the held commit's full hash, with its repo's path and = before it for a repo under the folder, as hand-over printed it.",
  pushTheseAnyway: (commits, keeping) => `run hand-over again with ${commits.map((c) => `--push-anyway ${c}`).join(" ")}${keeping ? ", keeping the --push-anyway you gave already" : ""}, to push those exact commits`,
};

export const AS_A_TOOL: HowItIsCalled = {
  handOverAgain: "call hand_over again",
  handOverAgainWithId: (id) => `call hand_over again with the id ${id}`,
  missingId: "Give the handoff id that prepare_handover answered with as id: call it first.",
  withTheOffice: "call this again with the one they pick as office",
  inOffice: (label) => `call this again with "${label}" as office`,
  passOffice: (label) => `give hand_over "${label}" as office`,
  pushAnyway: "push_anyway",
  pushAnywayTakes: "push_anyway takes the held commit's full hash, with its repo's path and = before it for a repo under the folder, as hand_over gave it.",
  // Nothing else tells the agent whose choice this is: a command file does for the script.
  pushTheseAnyway: (commits, keeping) => `ask your person, and only on their yes call hand_over again with ${JSON.stringify(commits)} as push_anyway${keeping ? ", keeping the ones you gave already" : ""}, to push those exact commits`,
};

/** The same words at the start of a sentence. */
export const starting = (words: string) => words[0]!.toUpperCase() + words.slice(1);
