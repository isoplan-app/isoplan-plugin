import { describe, expect, test } from "vitest";
import {
  arrivalEntryId,
  employeeDisplayName,
  expertDisplayName,
  JOB_BUILT_IN_TOOLS,
  MAX_AREA_PATH_LENGTH,
  MAX_AREA_PATHS,
  MAX_BRANCH_LENGTH,
  MAX_CORRECTION_LENGTH,
  MAX_DETAIL_LENGTH,
  MAX_DRAFT_LENGTH,
  MAX_DRAFT_RECIPIENT_NAME_LENGTH,
  MAX_DRAFT_SUBJECT_LENGTH,
  MAX_DRAFTS_PER_RUN,
  MAX_DRIVE_ID_LENGTH,
  MAX_EXPERT_ANSWER_LENGTH,
  MAX_EXPERT_RECORDS,
  MAX_EXPERT_SUBJECT_LENGTH,
  MAX_EXPERTS,
  MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON,
  MAX_FLOWCHART_JOB_LENGTH,
  MAX_FOLDER_LENGTH,
  MAX_FOLDER_REPOS,
  MAX_HOLDING,
  MAX_INSTRUCTION_LENGTH,
  MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS,
  MAX_EXPERT_CREATION_SUGGESTION_SESSIONS,
  MAX_OWNER_MESSAGE_LENGTH,
  MAX_OUTPUT_LENGTH,
  MAX_REJECT_REASON_LENGTH,
  MAX_PROMPT_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_REPLY_LENGTH,
  MAX_REPORT_LENGTH,
  MAX_REPO_BRANCHES,
  MAX_LIST_ITEM_LENGTH,
  MAX_LIST_ITEMS,
  MAX_REPO_FOLDERS,
  MAX_ROOM_SESSIONS,
  MAX_REVIEW_WAITS_FOR_HOURS,
  MAX_RUN_MESSAGE_LENGTH,
  MAX_RUN_RECORD_PIECE_LENGTH,
  MAX_RUN_RECORD_VALUE_LENGTH,
  MAX_STEP_BRIEF_LENGTH,
  MAX_STEP_TRIES,
  MAX_STORAGE_KEY_LENGTH,
  MAX_VARIABLE_TEXT_LENGTH,
  MAX_HANDOFF_SUMMARY_LENGTH,
  MAX_HANDOFF_TITLE_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_TASK_LENGTH,
  MAX_TOOL_NAME_LENGTH,
  MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE,
  MAX_WHAT_WAS_LEARNED_LENGTH,
  MAX_WORKFLOW_DESCRIPTION_LENGTH,
  MAX_WORKFLOW_LABEL_LENGTH,
  MAX_WORKFLOW_NAME_LENGTH,
  MAX_WORKFLOW_PHASE_DETAIL_LENGTH,
  MAX_WORKFLOW_PHASE_TITLE_LENGTH,
  MAX_WORKFLOW_PHASES,
  newFlowchartJob,
  newFlowchartStep,
  parseDataLayerMessage,
  parseOfficeServerMessage,
  PROTOCOL_VERSION,
  type AgentFact,
  type AttemptFact,
  type Facts,
  type FloorDriveRefusalReason,
  type Handoff,
  type ParseResult,
  type TaskFact,
  type WhatWasLearnedEntry,
  type WorkflowFact,
} from "./index.js";

const at = "2026-10-20T09:00:00.000Z";

const lead: AgentFact = {
  id: "claude-code:s1",
  source: "claude-code",
  session: "claude-code:s1",
  startedBy: null,
  agentType: null,
  task: null,
  status: "working",
  statusSince: at,
  lastActive: at,
  doing: { kind: "write", file: "src/a.ts", since: at },
  usage: {
    model: "claude-opus-5-5",
    context: 42000,
    input: 10,
    cacheWrite: 200,
    cacheWrite1h: 0,
    cacheRead: 41790,
    output: 300,
    over100k: { input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
    at,
  },
};

const worker: AgentFact = {
  ...lead,
  id: "claude-code:w1",
  startedBy: lead.id,
  agentType: "general-purpose",
  task: "Fix the tests",
  status: "done",
  doing: null,
  usage: null,
  checkout: "C:/w/repo-wt",
  branch: null,
  extra: { endState: "completed" },
};

const facts: Facts = {
  session: {
    id: "claude-code:s1",
    source: "claude-code",
    lead: lead.id,
    title: "main",
    titleFrom: "branch",
    branch: "main",
    checkout: "C:/w/repo",
    lastActive: at,
    status: "active",
    lights: "on",
  },
  agents: [lead, worker],
  edits: [{ agent: lead.id, file: "src/a.ts", at }],
  reads: [{ agent: worker.id, file: "src/b.ts", at }],
  waits: [{ waiter: lead.id, on: worker.id, since: at }],
  reports: [{ agent: worker.id, at, text: "Done." }],
  questions: [
    {
      id: "toolu_01",
      agent: lead.id,
      at,
      questions: [
        {
          question: "Which branch should the fix go on?",
          header: "Branch",
          options: [
            { label: "main", description: "Straight to main." },
            { label: "A new branch", description: "" },
          ],
          multiSelect: false,
        },
      ],
    },
  ],
};

const v = PROTOCOL_VERSION;
const adam = { id: "4f9c6a2e-0000-4000-8000-000000000000", name: "Adam" };
const sam = { id: "7d21b0c4-0000-4000-8000-000000000000", name: "Sam" };
const handoff: Handoff = {
  id: "h7k2",
  brief: "The tests in src/a.ts fail on Windows paths; the fix is half done.",
  repos: [
    { path: ".", remote: "github.com/isoplan-app/isoplan", branch: "isoplan/handoff/h7k2", commit: "0123456789abcdef0123456789abcdef01234567" },
    { path: "libs/core", remote: "github.com/adamlinscott/core", branch: "isoplan/handoff/h7k2", commit: "89abcdef0123456789abcdef0123456789abcdef" },
  ],
};
const room = "room:claude-code:s1";
const driving = "claude-code:0b5c4d3e-0000-4000-8000-000000000001";
const isoplan = { id: "github.com/isoplan-app/isoplan", name: "isoplan" };
const commit = "0123456789abcdef0123456789abcdef01234567";
const expertRecordId = "3f1c9a2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b";
const pairingRecordId = "9b8e7d6c-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const expertDefinition = {
  key: "adr-0004",
  project: isoplan,
  subject: "What session text may leave a machine (ADR 0004). Ask before you send data off one.",
  model: "sonnet",
  promoteAtTokens: 150000,
  areas: ["docs/adr", "CONTEXT.md"],
  proof: { question: "May a session's title leave the machine?", answer: "Yes: the title is a fact." },
};
const expertInstance = { key: "adr-0004", expertRecordId, state: "ready", senior: true, groundingTokens: 42000 };
const expertDirectoryEntry = { key: "adr-0004", expertRecordId, project: isoplan, owner: adam, yours: true, revision: 2, groundingTokens: 42000 };
const asking = { openPerPersonPerExpert: 3, perPersonPerDay: 30, maxAgeHours: 72 };
const learnedId = "6a1f0c2e-8b3d-4f5a-9c7e-2d4b6f8a0c1e";
const removedId = "b2c4d6e8-0a1b-4c3d-9e5f-7a8b9c0d1e2f";
const chain = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const thingLearned = {
  id: learnedId,
  text: "A session's title is a fact, so it may leave the computer; its messages never do.",
  files: [{ path: "docs/adr/0004-what-leaves-a-machine.md", commit }, { path: "CONTEXT.md" }],
  learnedAt: at,
};
const learnedEntries: WhatWasLearnedEntry[] = [
  { kind: "learned", arrivalNumber: 4, ...thingLearned },
  { kind: "learned-then-removed", arrivalNumber: 5, id: removedId },
  { kind: "removed", arrivalNumber: 6, id: removedId, at },
];
const expertCreationSuggestion = {
  type: "expert-creation-suggestion",
  v,
  id: "o-4f9c2a",
  session: "claude-code:s1",
  project: isoplan,
  folder: "packages/server/src/pairing",
  scope: "session",
  key: "pairing",
  subject: "How a machine pairs with an office, and its tokens. Ask before you change pairing.",
  area: ["packages/server/src/pairing"],
  proof: { question: "Where is a pairing token checked?", answer: "In pairing.ts, on every hello." },
  why: { share: 0.18, tokens: 36000, minutes: 12.5, corrections: 1 },
  at,
};
const createExpertFromSuggestion = { type: "create-expert-from-suggestion", v, request: "make-x-0123456789", expertCreationSuggestionId: "o-4f9c2a", key: "pairing-tokens", subject: expertCreationSuggestion.subject, model: "sonnet", project: isoplan, area: ["packages/server/src/pairing", "docs/adr/0004-*.md"], proof: expertCreationSuggestion.proof, by: sam };
const area = { folder: "packages/server/src/pairing", reads: 14, searches: 9, tokens: 36000, ms: 750000, corrections: 1 };
const docs = { id: "github.com/isoplan-app/isoplan-docs", name: "isoplan-docs" };
const outreachRecordId = "5d2e8f1a-3c4b-4a6d-9e7f-1b2c3d4e5f60";
const run = "8c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const stoppedRun = "d4e6f8a0-2b3c-4d5e-af60-7b8c9d0e1f2a";
const draftId = "2e4f6a8c-0b1d-4e3f-8a5b-7c9d1e3f5a7b";
const otherDraftId = "a1b3c5d7-e9f0-4a2b-8c4d-6e8f0a2b4c6d";
const suggestionId = "suggestion-7k2m9q";
const job = {
  brief: "Each run, find agencies that qualify and draft one email to one person at each, skipping anyone Attio says was contacted.",
  rules: ["One email per agency.", "Never guess what tools they use."],
  documents: ["outreach/who-qualifies.md"],
  examples: ["outreach/approved"],
  schedule: { every: "weekday", at: "09:00" },
  missedRunWindowMinutes: 720,
  tools: ["Read", "Grep", "Glob", "Agent", "WebSearch", "WebFetch", "mcp__attio__search-records"],
  experts: ["adams-writing", "lead-generation"],
  afterApproval: { brief: "Make a draft in Adam's Gmail with the approved text, then record in Attio that its recipient was contacted.", tools: ["mcp__claude_ai_Gmail__create_draft", "mcp__attio__upsert-record", "Skill(outreach-record)"] },
  draftsWaitHours: 48,
  limits: { runMinutes: 30, dayMinutes: 90, runTokens: 3000000, dayTokens: 8000000, draftsPerRun: 10 },
};
// The job a runner writes from its person's sessions leaves out the limits, so their defaults apply.
const { limits: _limits, ...jobWrittenFromSessions } = job;
const employeeDefinition = { key: "adams-outreach", project: docs, subject: "Drafts cold emails to agencies in Adam's voice.", model: "sonnet", promoteAtTokens: 80000, areas: [], job };
const employeeDirectoryEntry = { key: "adams-outreach", expertRecordId: outreachRecordId, project: docs, owner: adam, yours: true, revision: 1, employee: true };
const draft = {
  id: draftId,
  text: "Hi Ana, I'm Adam from Isoplan. ...",
  subject: "Handoffs at Brightside",
  to: { name: "Ana", address: "ana@brightside.example", organisation: "Brightside" },
  askedExperts: ["adams-writing"],
  expiresAt: "2026-10-22T09:00:00.000Z",
};
const endedRun = { run, scheduledFor: at, startedAt: at, endedAt: "2026-10-20T09:12:00.000Z", outcome: "ran", drafts: 8, heldBySecretCheck: 1 };
const employeeRuns = { key: "adams-outreach", expertRecordId: outreachRecordId, ended: [] };
const decided = { type: "employee-draft-decided", v, key: "adams-outreach", expertRecordId: outreachRecordId, draft: draftId, by: adam, at };
const decisionApplied = { type: "employee-draft-decision-applied", v, key: "adams-outreach", expertRecordId: outreachRecordId, draft: draftId };
const afterApproval = { type: "employee-draft-after-approval", v, key: "adams-outreach", expertRecordId: outreachRecordId, draft: draftId };
const suggestionJob = { type: "employee-creation-suggestion-job", v, request: "job-x-0123456789", id: suggestionId };
const builderEmployee = "0d3e5f7a-9b1c-4d2e-8f3a-5b7c9d1e3f5a";
const builderSave = "6e8f0a2b-4c6d-4e8f-9a1b-3c5d7e9f1a2b";
const builderJob = newFlowchartJob("Outreach");
const builderSessionProject = { id: `local:sevengill/employee-builder/${builderEmployee}`, name: "adams-outreach" };
const jobApplied = { type: "employee-job-applied", v, employee: builderEmployee, save: builderSave };
const connectedTools = [...JOB_BUILT_IN_TOOLS.map((name) => ({ name, onlyReads: true as const })), { name: "mcp__attio__search-records", from: "attio" }, { name: "Skill(outreach)" }];
const builderRun = "1f3a5c7e-9b0d-4e2f-8a4c-6e8a0c2e4f6b";
const builderAsk = "c3e5a7b9-1d2f-4a6b-8c0e-2a4c6e8f0b1d";
const later = "2026-10-20T09:04:00.000Z";
const trialJob = { ...newFlowchartJob("Outreach"), steps: [...newFlowchartJob("Outreach").steps, newFlowchartStep("ai", "write-the-email"), newFlowchartStep("tool", "find-agencies"), newFlowchartStep("review", "check-the-email")] };
const trialRun = { type: "employee-trial-run", v, id: builderRun, employee: builderEmployee, key: "adams-outreach", by: adam, job: trialJob, stepsInTrialRun: { "write-the-email": "do-it", "find-agencies": "only-show" }, firstOfEachList: 2 };
const recordLine = { step: "write-the-email", of: [{ forEach: "for-each-agency", n: 0 }], startedAt: at, endedAt: later, tookIn: [{ name: "Agency", variable: "agency", value: "Northgate Studio" }], gaveOut: [{ name: "Email", variable: "email", value: "Hi Ana, ..." }, { name: "Token", variable: "token", withheld: true }], wayOut: "next" };
const recordPiece = { type: "employee-run-record", v, employee: builderEmployee, run: builderRun, save: builderSave, n: 0, scheduledFor: at, started: { at, by: "schedule" }, steps: [recordLine] };
const reviewWaiting = {
  type: "employee-review-waiting",
  v,
  id: builderAsk,
  employee: builderEmployee,
  run: builderRun,
  save: builderSave,
  step: "check-the-email",
  title: "Check the email",
  of: [{ forEach: "for-each-agency", n: 0 }],
  as: "draft",
  shows: [
    { variable: "email", name: "Email", type: "text", value: "Hi Ana, ..." },
    { variable: "template", name: "Template", type: "one-of", options: ["Short", "Long"] },
  ],
  canChange: ["email"],
  waysOut: [{ id: "approve", label: "Approve" }, { id: "reject", label: "Reject", asksForACorrection: true }],
  expiresAt: "2026-10-22T09:00:00.000Z",
};
const storageRequest = { type: "employee-storage-request", v, id: builderAsk, employee: builderEmployee, run: builderRun };
const learned = { rules: ["Name the agency's own town."], examples: [] };
const builderStart = "builder-start-0123456789";
const builderRequest = { type: "employee-builder-request", v, id: builderAsk, session: driving, employee: builderEmployee };
const builderAnswer = { type: "employee-builder-answer", v, id: builderAsk };
const latestSave = { save: builderSave, by: sam, at };
const renameSection = { op: "rename-section", section: "new-companies", title: "New companies" };
const computerJobDefaults = { runMinutes: 30, dayMinutes: 90, runTokens: 3000000, dayTokens: 8000000, stepTries: 2, reviewWaitsForHours: 48 };
const jobProblem = { says: "\"Find agencies\" needs a tool.", step: "find-agencies", field: "tool" };

const taskFact: TaskFact = {
  id: "t-2",
  spec: "Add the task store.",
  deps: ["t-1"],
  lead: "claude-code:s1",
  createdBy: { id: "claude:adam", name: "Adam" },
  state: "working",
  attempt: "a-1",
  failures: 0,
  createdAt: at,
};
const attemptFact: AttemptFact = { id: "a-1", task: "t-2", session: "claude-code:s2", state: "working", outcome: null, startedAt: at };

const valid = {
  hello: {
    type: "hello",
    v,
    source: "claude-code",
    account: adam,
    machine: { name: "sevengill" },
    session: "claude-code:s1",
    project: { id: "github.com/isoplan-app/isoplan", name: "isoplan" },
  },
  runner: { type: "runner", v, account: adam, machine: { name: "sevengill" } },
  "hello with a token": { type: "hello", v, source: "claude-code", account: adam, machine: { name: "sevengill" }, session: "claude-code:s1", project: { id: "github.com/isoplan-app/isoplan", name: "isoplan" }, token: "a1b2" + ".c3d4" },
  "runner with a token": { type: "runner", v, account: adam, machine: { name: "sevengill" }, token: "a1b2" + ".c3d4" },
  "runner with Orca": { type: "runner", v, account: adam, machine: { name: "sevengill" }, orca: true },
  "runner with the Claude app": { type: "runner", v, account: adam, machine: { name: "sevengill" }, desktop: true },
  full: { type: "full", v, seq: 0, facts },
  changes: { type: "changes", v, seq: 1, upsert: {}, remove: {} },
  "reply answer-question": { type: "reply", v, id: "r1", kind: "answer-question", answer: "Because of the CRLF check." },
  "reply write-brief": { type: "reply", v, id: "r2", kind: "write-brief", handoff },
  "reply write-brief fallback": { type: "reply", v, id: "r2", kind: "write-brief", handoff, fallback: true },
  "reply write-brief fallback without claude": { type: "reply", v, id: "r2", kind: "write-brief", handoff, fallback: true, noClaude: true },
  "reply owner-answer": { type: "reply", v, id: "r3", kind: "owner-answer" },
  "reply focus": { type: "reply", v, id: "f1", kind: "focus" },
  "reply take-in-session": { type: "reply", v, id: "t1", kind: "take-in-session", queued: true },
  "reply owner-message": { type: "reply", v, id: "m1", kind: "owner-message", queued: true },
  "refusal over-cap": { type: "refusal", v, id: "r1", reason: "over-cap", cap: "owner-tokens" },
  "refusal withheld": { type: "refusal", v, id: "r1", reason: "withheld" },
  "refusal withheld commit": { type: "refusal", v, id: "r2", reason: "withheld", file: "config/dev.ts", unchecked: ["assets/logo.png"] },
  "refusal unavailable": { type: "refusal", v, id: "r2", reason: "unavailable", detail: "The session's folder is gone." },
  "refusal of an owner-message": { type: "refusal", v, id: "m1", reason: "unavailable", detail: "This session has ended.", code: "ended" },
  "hand-over": { type: "hand-over", v, to: "sam@example.com", handoff },
  "hand-over-check": { type: "hand-over-check", v, to: "Sam", handoff: "h7k2" },
  take: { type: "take", v, code: "K4P9-2QX" },
  taken: { type: "taken", v, handoff: "h7k2", failures: [{ step: "setup", output: "pnpm: command not found" }, { step: "checkout", repo: "libs/core", output: "" }] },
  "taken by a runner": { type: "taken", v, handoff: "h7k2", session: "claude-code:0b5c", failures: [] },
  repair: { type: "repair", v, reason: "missed seq 4" },
  welcome: { type: "welcome", v, projects: ["github.com/team/app", "github.com/team/api"] },
  conflict: { type: "conflict", v, agent: worker.id, file: "src/a.ts", text: "Another agent edited src/a.ts." },
  error: { type: "error", v, code: "not-paired", message: "Pair this machine first." },
  "request answer-question": {
    type: "request",
    v,
    id: "r1",
    kind: "answer-question",
    session: "claude-code:s1",
    room: "room:claude-code:s1",
    from: sam,
    question: "Why does the CRLF check exist?",
  },
  "request write-brief": { type: "request", v, id: "r2", kind: "write-brief", session: "claude-code:s1", room: "room:claude-code:s1", handoff: "h7k2", to: sam },
  "request focus": { type: "request", v, id: "f1", kind: "focus", handoff: "h7k2" },
  "request take-in-session": { type: "request", v, id: "t1", kind: "take-in-session", session: "0b9f3c1e-2d4a-4e8b-9c7d-5a6b7c8d9e0f", code: "K4P9-2QXA" },
  "request owner-answer": {
    type: "request",
    v,
    id: "r3",
    kind: "owner-answer",
    session: "claude-code:s1",
    question: "toolu_01",
    answers: { "Which branch should the fix go on?": "A new branch" },
  },
  "request owner-message": { type: "request", v, id: "m1", kind: "owner-message", session: "claude-code:s1", from: adam, text: "Now run the tests." },
  release: { type: "release", v, id: "r1" },
  handoff: { type: "handoff", v, handoff },
  "handed-over": { type: "handed-over", v, handoff: "h7k2", to: sam },
  "hand-over-ready": { type: "hand-over-ready", v, handoff: "h7k2", to: sam },
  drop: { type: "drop", v, id: "r2" },
  "handoff to a runner": { type: "handoff", v, handoff, mode: "headless", session: "0b5c4d3e-0000-4000-8000-000000000001" },
  "handoff into Orca": { type: "handoff", v, handoff, mode: "orca", session: "0b5c4d3e-0000-4000-8000-000000000001" },
  "handoff into the Claude app": { type: "handoff", v, handoff, mode: "desktop", session: "0b5c4d3e-0000-4000-8000-000000000001" },
  "ask-room": { type: "ask-room", v, question: "Why does the CRLF check exist?" },
  "ask-room with a key": { type: "ask-room", v, question: "Why does the CRLF check exist?", key: "toolu_01" },
  "asked-ack": { type: "asked-ack", v, question: "q-4f9c" },
  "ask-rights": { type: "ask-rights", v, room: "room:claude-code:s1", owner: adam, granted: true },
  handovers: {
    type: "handovers",
    v,
    waiting: [{ id: "h7k2", from: "Adam", code: "K4P9-2QXA", project: "github.com/acme/shop", linkSecret: "c2VjcmV0LWZvci1oN2sy", task: false }],
    given: [{ id: "h8m3", session: "claude-code:s1", open: false, takenAt: "2026-12-08T10:00:00.000Z" }],
    took: [{ id: "h9n4", session: "claude-code:s2", room: "room:claude-code:s3", owner: adam, granted: true }],
  },
  "session-sharing": { type: "session-sharing", v, default: false, required: false, set: true },
  "session-sharing in some offices": { type: "session-sharing", v, default: false, required: false, requiredRepos: ["github.com/acme/shop"] },
  "session-sharing-choice": { type: "session-sharing-choice", v, on: null },
  "handover-reject": { type: "handover-reject", v, id: "h7k2" },
  "handover-rejection-seen": { type: "handover-rejection-seen", v, id: "h7k2" },
  "session-sharing from a server that takes profile offers": { type: "session-sharing", v, default: true, required: true, profileOffers: true },
  "profile-offered": { type: "profile-offered", v },
  "profile-offer-ended": { type: "profile-offer-ended", v },
  "end-profile-offer": { type: "end-profile-offer", v },
  "handovers with a rejection": {
    type: "handovers",
    v,
    waiting: [],
    given: [],
    took: [],
    rejected: [{ id: "h8m3", by: "Sam", reason: "Not mine to do.", repo: "shop", session: "claude-code:s1", at: "2026-12-10T10:00:00.000Z" }],
  },
  "handed-over with an invite": { type: "handed-over", v, handoff: "h7k2", to: sam, code: "L36Y-8528", notice: "Send Sam the link to join the office, below.", invite: "https://office.acme.test/#join=t0k3n" },
  "ask-check": { type: "ask-check", v, question: "q-4f9c" },
  asked: { type: "asked", v, question: "q-4f9c", text: "Why does the CRLF check exist?", state: "answered", answer: "Windows checkouts.", owner: "Adam", key: "toolu_01" },
  "asked queued": { type: "asked", v, question: "q-4f9c", text: "Why does the CRLF check exist?", state: "queued", note: "Adam's machine isn't reachable." },
  "runner that drives sessions": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true },
  "runner without Claude Code": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true, claude: "missing" },
  "runner with places to start in": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true, orca: true, starts: ["terminal", "headless", "orca"] },
  "handoff as a driven session": { type: "handoff", v, handoff, mode: "driven", session: "0b5c4d3e-0000-4000-8000-000000000001", by: sam, room, permissions: "auto" },
  "drive start": { type: "drive", v, kind: "start", id: "d1", by: adam, room, project: isoplan, roomSessions: ["claude-code:s1"], instruction: "Fix the failing test in src/a.ts.", permissions: "auto" },
  // A Windows folder: its backslashes must survive parsing.
  "drive start in a folder": { type: "drive", v, kind: "start", id: "d8", by: adam, folder: "C:\\Users\\adam\\isoplan", project: isoplan, instruction: "Add a dark mode.", permissions: "auto" },
  "drive start on a branch": { type: "drive", v, kind: "start", id: "d9", by: adam, folder: "/Users/sam/code/isoplan", branch: "feat/dark-mode", project: isoplan, permissions: "auto" },
  "drive start in Orca": { type: "drive", v, kind: "start", id: "d10", by: adam, folder: "/Users/sam/code/isoplan", branch: "feat/dark-mode", project: isoplan, instruction: "Write the docs page.", permissions: "auto", mode: "orca" },
  "drive instruct": { type: "drive", v, kind: "instruct", id: "i2", by: adam, session: driving, text: "Now run the whole suite." },
  "drive stop": { type: "drive", v, kind: "stop", id: "d3", by: adam, session: driving },
  "drive hand-back": { type: "drive", v, kind: "hand-back", id: "d4", by: adam, session: driving },
  "drive stop and remove": { type: "drive", v, kind: "stop", id: "d11", by: adam, session: driving, remove: true },
  "drive interrupt": { type: "drive", v, kind: "interrupt", id: "d12", by: adam, session: driving },
  "drive output": { type: "drive", v, kind: "output", id: "d5", by: adam, session: driving, turn: "i2" },
  "drive answer": { type: "drive", v, kind: "answer", id: "d6", by: adam, session: driving, prompt: "p1", answer: "allow" },
  "drive release": { type: "drive", v, kind: "release", id: "d7", by: adam, session: driving, withheld: "w1" },
  "drive install-claude": { type: "drive", v, kind: "install-claude", id: "c1", by: adam },
  "drive sign-in-claude": { type: "drive", v, kind: "sign-in-claude", id: "c2", by: adam },
  "drive-policy": { type: "drive-policy", v, bypassAllowed: ["github.com/isoplan-app/isoplan"] },
  "driven started": { type: "driven", v, kind: "started", id: "d1", session: driving, room, permissions: "auto" },
  "driven turn-started": { type: "driven", v, kind: "turn-started", session: driving, turn: "i2" },
  "driven tool": { type: "driven", v, kind: "tool", session: driving, turn: "i2", tool: "Bash", summary: "pnpm test" },
  "driven reply": { type: "driven", v, kind: "reply", session: driving, turn: "i2", text: "All 252 tests pass." },
  "driven turn-ended": { type: "driven", v, kind: "turn-ended", session: driving, turn: "i2", outcome: "done" },
  "driven error": { type: "driven", v, kind: "error", session: driving, text: "Claude Code couldn't resume this session." },
  "driven output": { type: "driven", v, kind: "output", id: "d5", session: driving, turn: "i2", text: "> pnpm test\n\nAll 252 tests pass." },
  "driven prompt": { type: "driven", v, kind: "prompt", session: driving, turn: "i2", prompt: "p1", tool: "Bash", description: "Run git push origin main", expires: "2026-11-05T09:05:00.000Z" },
  "driven prompt-ended": { type: "driven", v, kind: "prompt-ended", session: driving, prompt: "p1", outcome: "allowed", id: "d6" },
  "driven held": { type: "driven", v, kind: "held", session: driving, room, why: "restored", permissions: "bypassPermissions" },
  "driven released": { type: "driven", v, kind: "released", session: driving, why: "handed-back", id: "d4" },
  "driven released removed": { type: "driven", v, kind: "released", session: driving, why: "removed", id: "d11" },
  "driven handed-back": { type: "driven", v, kind: "handed-back", id: "d4", session: driving, command: "claude --resume 0b5c4d3e-0000-4000-8000-000000000001", folder: "C:/w/repo" },
  "driven refused": { type: "driven", v, kind: "refused", id: "d1", reason: "no-folder" },
  "driven refused at the cap": { type: "driven", v, kind: "refused", id: "d1", reason: "cap-reached", limit: 4 },
  "driven refused unavailable": { type: "driven", v, kind: "refused", id: "d1", reason: "unavailable", detail: "Claude Code isn't signed in on this machine." },
  "driven opened": { type: "driven", v, kind: "opened", id: "d10", session: driving, room: `room:${driving}`, mode: "desktop", note: "The Claude app didn't open on the session." },
  "driven folders": { type: "driven", v, kind: "folders", repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan", "/Users/sam/code/isoplan-wt"] }] },
  "driven folders with branches": { type: "driven", v, kind: "folders", repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan"], branches: ["main", "feat/dark-mode"] }] },
  "driven holding": { type: "driven", v, kind: "holding", sessions: [{ session: driving, room, held: true, permissions: "auto", turn: "i2" }] },
  "driven claude installing": { type: "driven", v, kind: "claude", claude: "missing", doing: "installing", progress: "Downloading Claude Code...", id: "c1" },
  "driven claude signing in": { type: "driven", v, kind: "claude", claude: "signed-out", doing: "signing-in", url: "https://claude.ai/oauth/authorize?code=true", id: "c2" },
  "driven claude failed": { type: "driven", v, kind: "claude", claude: "missing", failed: "The installer stopped with code 1.", id: "c1" },
  "runner that keeps expert instances": { type: "runner", v, account: adam, machine: { name: "sevengill" }, expertInstances: true },
  "expert-rights": { type: "expert-rights", v, experts: [{ name: "adr-0004", subject: expertDefinition.subject, repo: "isoplan", host: "Adam" }] },
  "ask-expert": { type: "ask-expert", v, expert: "adr-0004", question: "May a session's title leave the machine?", blocking: true, key: "toolu_02" },
  "asked of an expert": { type: "asked", v, question: "x-0123456789", text: "May a session's title leave the machine?", state: "answered", answer: "Yes.", owner: "Adam", key: "toolu_02", expert: "adr-0004", commit, branch: "main" },
  "expert-definition": { type: "expert-definition", v, definition: expertDefinition },
  "expert-definition based on a revision": { type: "expert-definition", v, definition: expertDefinition, basedOn: { expertRecordId, revision: 2 } },
  "expert-record-wanted": { type: "expert-record-wanted", v, key: "adr-0004", expertRecordId },
  "expert-instance-states": { type: "expert-instance-states", v, instances: [expertInstance, { key: "pairing", expertRecordId: pairingRecordId, state: "setting-up", step: "grounding" }] },
  "expert-instance-states failed": { type: "expert-instance-states", v, instances: [{ key: "adr-0004", expertRecordId, state: "failed", failure: { why: "clone", detail: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" } }] },
  "expert-question": { type: "expert-question", v, id: "toolu_02", key: "adr-0004", expertRecordId, session: "claude-code:s2", blocking: true, state: "asking", askedAt: at },
  "expert-question answered": { type: "expert-question", v, id: "toolu_02", key: "adr-0004", expertRecordId, session: "claude-code:s2", blocking: true, state: "answered", senior: true, askedAt: at, endedAt: "2026-10-20T09:00:12.000Z" },
  "expert-question not set up": { type: "expert-question", v, id: "toolu_03", key: "adr-0004", expertRecordId, session: "claude-code:s2", blocking: false, state: "dropped", code: "EXPERT_NOT_SET_UP", askedAt: at, endedAt: at },
  "expert-set-up-offered": { type: "expert-set-up-offered", v, key: "adr-0004", expertRecordId },
  "expert-proof-failed": { type: "expert-proof-failed", v, key: "adr-0004", expertRecordId, revision: 2, answer: "No: a title is session text." },
  "expert-proof-failed held": { type: "expert-proof-failed", v, key: "adr-0004", expertRecordId, revision: 2, answerHeld: true },
  "expert-directory": { type: "expert-directory", v, experts: [expertDirectoryEntry, { key: "pairing", expertRecordId: pairingRecordId, project: isoplan, owner: sam, revision: 1 }], asking },
  "expert-record": { type: "expert-record", v, expertRecordId, revision: 2, owner: adam, yours: true, definition: expertDefinition },
  "expert-definition-result published": { type: "expert-definition-result", v, key: "adr-0004", outcome: "published", expertRecordId, revision: 2 },
  "expert-definition-result edited-elsewhere": { type: "expert-definition-result", v, key: "adr-0004", outcome: "refused", reason: "edited-elsewhere", expertRecordId, revision: 3, definition: { ...expertDefinition, model: "opus" } },
  "expert-definition-result key-taken": { type: "expert-definition-result", v, key: "adr-0004", outcome: "refused", reason: "key-taken" },
  "expert-deleted": { type: "expert-deleted", v, key: "adr-0004", expertRecordId, by: sam },
  "set-up-expert-instance": { type: "set-up-expert-instance", v, request: "set-up-x-0123456789", key: "adr-0004", expertRecordId, by: sam },
  "set-up-expert-instance again": { type: "set-up-expert-instance", v, request: "set-up-x-0123456790", key: "adr-0004", expertRecordId, by: sam, again: true },
  "expert-set-up-offer-ended": { type: "expert-set-up-offer-ended", v, key: "adr-0004", expertRecordId, why: "dismissed" },
  "expert-questions-asked-on-your-other-computers": { type: "expert-questions-asked-on-your-other-computers", v, open: [{ key: "adr-0004", count: 2 }], askedAtInTheLastDay: [at, "2026-10-20T08:00:00.000Z"] },
  "runner that shares what expert instances learn": { type: "runner", v, account: adam, machine: { name: "sevengill" }, expertInstances: true, sharesWhatExpertInstancesLearn: true },
  "expert-directory that shares what expert instances learn": { type: "expert-directory", v, experts: [expertDirectoryEntry], asking, sharesWhatExpertInstancesLearn: true },
  "expert-definition with how much learned elsewhere a question carries": { type: "expert-definition", v, definition: { ...expertDefinition, learnedElsewhereTokensPerQuestion: 300 } },
  "expert-instance-learned": { type: "expert-instance-learned", v, key: "adr-0004", expertRecordId, ...thingLearned },
  "expert-learned-wanted-after": { type: "expert-learned-wanted-after", v, key: "adr-0004", expertRecordId, afterArrivalNumber: 3, chain },
  "expert-learned-wanted-after with none yet": { type: "expert-learned-wanted-after", v, key: "adr-0004", expertRecordId, afterArrivalNumber: 0, chain: "" },
  "expert-instance-learned-received kept": { type: "expert-instance-learned-received", v, key: "adr-0004", expertRecordId, id: learnedId, outcome: "kept", arrivalNumber: 4 },
  "expert-instance-learned-received removed": { type: "expert-instance-learned-received", v, key: "adr-0004", expertRecordId, id: removedId, outcome: "removed" },
  "expert-instance-learned-received refused": { type: "expert-instance-learned-received", v, key: "adr-0004", expertRecordId, id: learnedId, outcome: "refused", reason: "not-an-instance-here" },
  "expert-learned-since": { type: "expert-learned-since", v, key: "adr-0004", expertRecordId, afterArrivalNumber: 3, entries: learnedEntries, chain, lastArrivalNumber: 6 },
  "expert-learned-since started again": { type: "expert-learned-since", v, key: "adr-0004", expertRecordId, afterArrivalNumber: 0, entries: [{ ...thingLearned, kind: "learned", arrivalNumber: 1 }], chain, lastArrivalNumber: 2, startedAgain: true, more: true },
  "expert-learned-wanted-after-refused": { type: "expert-learned-wanted-after-refused", v, key: "adr-0004", expertRecordId, reason: "record-gone" },
  "runner that starts hidden sessions": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true, hiddenStarts: true },
  "drive start hidden": { type: "drive", v, kind: "start", id: "d13", by: adam, folder: "/Users/sam/code/isoplan", branch: "feat/dark-mode", project: isoplan, instruction: "Add a dark mode.", permissions: "auto", hidden: true },
  "runner that can create experts from suggestions": { type: "runner", v, account: adam, machine: { name: "sevengill" }, canCreateExpertsFromSuggestions: true, expertInstances: true },
  "expert-creation-suggestion": expertCreationSuggestion,
  "expert-creation-suggestion office-wide": { ...expertCreationSuggestion, id: "draft-x-0123456789", scope: "office" },
  "expert-creation-suggestion-ended from the runner": { type: "expert-creation-suggestion-ended", v, id: "o-4f9c2a", why: "withdrawn" },
  "expert-creation-progress": { type: "expert-creation-progress", v, request: "make-x-0123456789", expertCreationSuggestionId: "o-4f9c2a", state: "grounding" },
  "expert-creation-progress failed": { type: "expert-creation-progress", v, request: "make-x-0123456789", expertCreationSuggestionId: "o-4f9c2a", state: "failed", detail: "This computer has no checkout of isoplan." },
  "create-expert-from-suggestion": createExpertFromSuggestion,
  "draft-office-wide-expert-creation-suggestion": { type: "draft-office-wide-expert-creation-suggestion", v, request: "draft-x-0123456789", project: isoplan, folder: "packages/client/src/view", sessions: ["claude-code:s3", "claude-code:s1"], searchedBySessions: 3, searchWindowDays: 14 },
  "expert-creation-suggestion-dismissals": { type: "expert-creation-suggestion-dismissals", v, dismissals: [{ project: isoplan.id, folder: "packages/server/src/pairing", until: "2026-12-19T09:00:00.000Z" }, { project: isoplan.id, folder: "docs", forever: true }] },
  "expert-creation-suggestion-ended made": { type: "expert-creation-suggestion-ended", v, id: "o-4f9c2a", why: "made", key: "pairing-tokens" },
  "expert-creation-suggestion-ended expired": { type: "expert-creation-suggestion-ended", v, id: "o-4f9c2a", why: "expired" },
  "expert-creation-suggestion-ended refused": { type: "expert-creation-suggestion-ended", v, id: "o-4f9c2a", why: "refused" },
  "task-create": { type: "task-create", v, key: "toolu_10", spec: "Add the task store.", deps: ["t-1"] },
  "attempt-start": { type: "attempt-start", v, key: "toolu_11", task: "t-2", session: "claude-code:s2" },
  "task-message report": { type: "task-message", v, key: "toolu_12", task: "t-2", attempt: "a-1", kind: "report", outcome: "failed", text: "I added the store. Its tests fail on Windows. The paths are left." },
  "task-message escalation": { type: "task-message", v, key: "toolu_13", task: "t-2", attempt: "a-1", kind: "escalation", text: "The migration needs a decision." },
  "task-cancel attempt": { type: "task-cancel", v, key: "toolu_14", task: "t-2", attempt: "a-1" },
  "task-cancel task": { type: "task-cancel", v, key: "toolu_15", task: "t-2" },
  "task-report-ack": { type: "task-report-ack", v, attempt: "a-1" },
  task: { type: "task", v, key: "toolu_11", task: taskFact, attempts: [attemptFact] },
  "task settled": { type: "task", v, key: "toolu_12", task: { ...taskFact, spec: null, state: "done", settledAt: at }, attempts: [{ ...attemptFact, state: "done", outcome: "succeeded", endedAt: at }] },
  "task-refused": { type: "task-refused", v, key: "toolu_12", code: "not-owner", instead: "Only the session of the task's latest attempt can message for it, so send it from that session." },
  "task-start": { type: "task-start", v, key: "toolu_16", task: "t-2" },
  "task started": { type: "task", v, key: "toolu_16", task: taskFact, attempts: [attemptFact], start: { state: "started", session: "claude-code:s2" } },
  "task start waiting": { type: "task", v, key: "toolu_17", task: { ...taskFact, state: "ready", attempt: null }, attempts: [], start: { state: "waiting", running: 4, cap: 4 } },
  "lead-rights": { type: "lead-rights", v, allowed: false, offer: { open: 3 }, cap: 4 },
  "runner that starts sessions for tasks": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true, taskStarts: true },
  "drive start for a task": { type: "drive", v, kind: "start", id: "d14", by: adam, project: isoplan, permissions: "auto", task: { id: "t-2", attempt: "a-1", spec: "Add the task store.", lead: "claude-code:s1", session: "6f1c2b9e-8d4a-4c3b-9a7e-2f5d1c0b3a49" } },
  "task-message report with files and a pull request": { type: "task-message", v, key: "toolu_18", task: "t-2", attempt: "a-1", kind: "report", outcome: "succeeded", text: "I added the store. Its tests pass. Nothing is left.", files: ["packages/server/src/task-store.ts"], pr: "https://github.com/isoplan-app/isoplan-app/pull/1" },
  "attempt-rights": { type: "attempt-rights", v, task: "t-2", attempt: "a-1", lead: "claude-code:s1" },
  "task-report": { type: "task-report", v, task: { ...taskFact, state: "ready", attempt: "a-1", failures: 1 }, attempt: { ...attemptFact, state: "failed", outcome: "failed", endedAt: at }, text: "I added the store. Its tests fail on Windows. The paths are left.", files: ["packages/server/src/task-store.ts"] },
  "ask-lead": { type: "ask-lead", v, key: "toolu_19", task: "t-2", attempt: "a-1", question: "Should the store keep files in the attempt's record?" },
  "lead-question": { type: "lead-question", v, question: "q-1", task: "t-2", attempt: "a-1", session: "claude-code:s2", text: "Should the store keep files in the attempt's record?" },
  "lead-question-ack": { type: "lead-question-ack", v, question: "q-1" },
  "lead-reply": { type: "lead-reply", v, key: "toolu_20", question: "q-1", answer: "Yes, and delete them with its text." },
  "message-session": { type: "message-session", v, key: "toolu_21", attempt: "a-1", text: "Keep the files in the attempt's record too." },
  "task message sent": { type: "task", v, key: "toolu_21", task: taskFact, attempts: [attemptFact], message: { id: "m-1", delivery: "turn-end", attempt: "a-1", session: "claude-code:s2" } },
  "lead-message": { type: "lead-message", v, message: "m-1", task: "t-2", attempt: "a-2", lead: "claude-code:s1", from: "lead", followUp: true, text: "Now add the migration." },
  "lead-message-ack": { type: "lead-message-ack", v, message: "m-1" },
  "asked of the lead": { type: "asked", v, question: "q-1", text: "Should the store keep files in the attempt's record?", state: "answered", answer: "Yes, and delete them with its text.", owner: "Adam", key: "toolu_19", lead: "claude-code:s1" },
  "task-message escalation with details": { type: "task-message", v, key: "toolu_22", task: "t-2", attempt: "a-1", kind: "escalation", text: "I can't reach the staging database.", details: "The tunnel refuses this worktree's key." },
  "task-escalation": { type: "task-escalation", v, escalation: "e-1", task: { ...taskFact, state: "waiting" }, attempt: { ...attemptFact, state: "waiting" }, reason: "The session's process ended before it reported.", stop: "exited" },
  "task-escalation-ack": { type: "task-escalation-ack", v, escalation: "e-1" },
  "task-gate": { type: "task-gate", v, key: "toolu_23", task: "t-2", attempt: "a-1", question: "Drop the old column now, or keep it a release?", options: [{ label: "Drop it now" }, { label: "Keep it", description: "Drop it in the next release." }] },
  "task-gate for sessions": { type: "task-gate", v, key: "toolu_24", question: "The eight packages build apart, so eight at once halves the wait.", sessions: 8 },
  gate: { type: "gate", v, key: "toolu_23", gate: "g-1", state: "opened", task: "t-2", attempt: "a-1", choice: "Keep it", by: "Adam" },
  "gate-ack": { type: "gate-ack", v, gate: "g-1" },
  "runner that runs employees": { type: "runner", v, account: adam, machine: { name: "sevengill" }, expertInstances: true, sharesWhatExpertInstancesLearn: true, employees: true },
  "expert-directory that takes employees": { type: "expert-directory", v, experts: [expertDirectoryEntry, employeeDirectoryEntry], asking, sharesWhatExpertInstancesLearn: true, employees: true },
  "expert-definition of an employee": { type: "expert-definition", v, definition: employeeDefinition },
  "expert-record of an employee": { type: "expert-record", v, expertRecordId: outreachRecordId, revision: 1, owner: adam, yours: true, definition: employeeDefinition },
  "expert-definition-result runs-elsewhere": { type: "expert-definition-result", v, key: "adams-outreach", outcome: "refused", reason: "runs-elsewhere", machineName: "sevengill" },
  "expert-question asked by an employee's run": { type: "expert-question", v, id: "toolu_05", key: "adr-0004", expertRecordId, session: "employee:adams-outreach", employee: "adams-outreach", blocking: true, state: "answered", askedAt: at, endedAt: "2026-10-20T09:00:20.000Z" },
  "expert-instance-learned by an employee": { type: "expert-instance-learned", v, key: "adams-outreach", expertRecordId: outreachRecordId, id: "c3d5e7f9-1a2b-4c3d-9e4f-5a6b7c8d9e0f", text: "Say why we write in the first line, then ask one question.", files: [], learnedAt: at },
  "employee-runs": { type: "employee-runs", v, employees: [{ ...employeeRuns, running: { run: stoppedRun, scheduledFor: "2026-10-21T09:00:00.000Z", since: "2026-10-21T09:00:30.000Z" }, ended: [endedRun], nextRunAt: "2026-10-22T09:00:00.000Z" }] },
  "employee-runs held back": { type: "employee-runs", v, employees: [{ ...employeeRuns, heldBack: { scheduledFor: "2026-10-21T09:00:00.000Z", draftsWaiting: 14 }, ended: [{ ...endedRun, run: stoppedRun, outcome: "stopped", limit: "context", drafts: 3 }, { ...endedRun, outcome: "failed", why: "Claude Code exited with code 1.", tryingAgainAt: "2026-10-20T09:22:00.000Z" }] }] },
  "employee-runs of an employee whose job file is gone": { type: "employee-runs", v, employees: [{ ...employeeRuns, ended: [{ run, scheduledFor: at, endedAt: "2026-10-20T21:00:00.000Z", outcome: "missed", drafts: 0, heldBySecretCheck: 0 }], jobFileGone: true }] },
  "employee-drafts": { type: "employee-drafts", v, key: "adams-outreach", expertRecordId: outreachRecordId, run, drafts: [draft, { id: otherDraftId, text: "Hi Ben, ...", askedExperts: [], afterACorrection: true, expiresAt: draft.expiresAt }] },
  "employee-draft-decision-applied": decisionApplied,
  "employee-draft-decision-applied refused": { ...decisionApplied, refused: "unknown-draft" },
  "employee-draft-after-approval running": { ...afterApproval, state: "running" },
  "employee-draft-after-approval finished": { ...afterApproval, state: "finished" },
  "employee-draft-after-approval failed": { ...afterApproval, state: "failed", why: "mcp__claude_ai_Gmail__create_draft: the Gmail connection needs signing in again." },
  "employee-creation-suggestion": { type: "employee-creation-suggestion", v, id: suggestionId, rhythm: { kind: "days", days: 5 }, skill: "outreach", at },
  "employee-creation-suggestion on a weekly rhythm": { type: "employee-creation-suggestion", v, id: suggestionId, rhythm: { kind: "weeks", weeks: 3 }, at },
  "employee-creation-suggestion-job": { ...suggestionJob, key: "adams-outreach", subject: employeeDefinition.subject, project: docs, model: "sonnet", job: jobWrittenFromSessions },
  "employee-creation-suggestion-job gone": { ...suggestionJob, gone: true },
  "making-an-employee": { type: "making-an-employee", v, request: "make-x-0123456790", key: "adams-outreach", state: "setting-up-experts" },
  "making-an-employee failed": { type: "making-an-employee", v, request: "make-x-0123456790", key: "adams-outreach", state: "failed", detail: "job.brief: it has an email address" },
  "employee-drafts-received": { type: "employee-drafts-received", v, key: "adams-outreach", expertRecordId: outreachRecordId, run, kept: [draftId], refused: [{ id: otherDraftId, reason: "not-this-computer" }] },
  "employee-draft-decided approved": { ...decided, decision: "approved" },
  "employee-draft-decided approved after an edit": { ...decided, decision: "approved", edited: { text: "Hi Ana, I'm Adam, and I'm building Isoplan. ...", subject: "A question about handoffs at Brightside" } },
  "employee-draft-decided rejected": { ...decided, decision: "rejected", correction: "Don't say we help agencies scale: say what Isoplan does.", repeat: true, teach: ["adams-writing"] },
  "employee-draft-decided skipped": { ...decided, decision: "skipped" },
  "employee-creation-suggestion-ended made": { type: "employee-creation-suggestion-ended", v, id: suggestionId, why: "made" },
  "employee-creation-suggestion-ended dismissed for now": { type: "employee-creation-suggestion-ended", v, id: suggestionId, why: "dismissed", until: "2026-10-27T09:00:00.000Z" },
  "employee-creation-suggestion-ended dismissed for good": { type: "employee-creation-suggestion-ended", v, id: suggestionId, why: "dismissed", forever: true },
  "employee-creation-suggestion-job-wanted": { type: "employee-creation-suggestion-job-wanted", v, request: "job-x-0123456789", id: suggestionId, by: adam },
  "make-an-employee": { type: "make-an-employee", v, request: "make-x-0123456790", by: adam, employeeCreationSuggestionId: suggestionId, definition: employeeDefinition },
  "hello of an employee builder's session": { type: "hello", v, source: "claude-code", account: adam, machine: { name: "sevengill" }, session: "claude-code:s7", project: builderSessionProject, employee: builderEmployee },
  "runner that runs builder-made employees": { type: "runner", v, account: adam, machine: { name: "sevengill" }, drive: true, expertInstances: true, employees: true, employeeBuilder: true },
  "expert-directory that takes builder-made employees": { type: "expert-directory", v, experts: [], asking, employees: true, employeeBuilder: true },
  "employees-on-this-computer": { type: "employees-on-this-computer", v, employees: [builderEmployee] },
  "employee-job": { type: "employee-job", v, employee: builderEmployee, key: "adams-outreach", save: builderSave, on: true, job: builderJob },
  "employee-job-applied": { ...jobApplied, on: true, nextRunAt: "2026-10-21T09:00:00.000Z" },
  "employee-job-applied refused": { ...jobApplied, refused: "\"Find agencies\" can't use Bash." },
  "connected-tools": { type: "connected-tools", v, tools: connectedTools },
  "computer-job-defaults": { type: "computer-job-defaults", v, runMinutes: 30, dayMinutes: 90, runTokens: 3000000, dayTokens: 8000000, stepTries: 2, reviewWaitsForHours: 48 },
  "employee-run-now": { type: "employee-run-now", v, id: builderAsk, employee: builderEmployee, by: adam },
  "employee-trial-run": trialRun,
  "employee-run-started": { type: "employee-run-started", v, id: builderAsk, employee: builderEmployee, run: builderRun },
  "employee-run-started refused": { type: "employee-run-started", v, id: builderAsk, employee: builderEmployee, refused: "cannot-run", says: "\"Find agencies\" uses Attio, which isn't connected on this computer." },
  "employee-run-record": recordPiece,
  "employee-run-record of a missed run": { type: "employee-run-record", v, employee: builderEmployee, run: builderRun, save: builderSave, n: 0, scheduledFor: at, steps: [], ended: { at: later, how: "missed", nextRunAt: "2026-10-21T09:00:00.000Z" } },
  "employee-run-record-received": { type: "employee-run-record-received", v, employee: builderEmployee, run: builderRun, n: 0 },
  "employee-review-waiting": reviewWaiting,
  "employee-review-waiting-received": { type: "employee-review-waiting-received", v, id: builderAsk },
  "employee-reviews-still-waiting": { type: "employee-reviews-still-waiting", v, ids: [builderAsk] },
  "employee-review-answered": { type: "employee-review-answered", v, id: builderAsk, employee: builderEmployee, wayOut: "reject", changed: { email: "Hi Ana, I'm Adam." }, correction: "Name the agency's town.", by: adam, at },
  "employee-review-answer-applied": { type: "employee-review-answer-applied", v, id: builderAsk, employee: builderEmployee, refused: "does-not-fit", says: "\"Template\" holds one of: Short, Long." },
  "employee-storage-request set": { ...storageRequest, op: "set", key: "contacted/northgate-studio", value: true, keptForDays: 90 },
  "employee-storage-request set what a step learned": { ...storageRequest, trial: true, op: "set", learnedBy: "write-the-email", learned, ifRevision: 3 },
  "employee-storage-answer": { type: "employee-storage-answer", v, id: builderAsk, found: true, value: 4 },
  "employee-storage-answer refused": { type: "employee-storage-answer", v, id: builderAsk, refused: "changed-meanwhile" },
  "employee-builder-session-start": { type: "employee-builder-session-start", v, id: builderStart, employee: builderEmployee, by: adam, instruction: "Make me an employee that drafts outreach emails to agencies.", employeeCreationSuggestion: suggestionId },
  "employee-builder-session-started": { type: "employee-builder-session-started", v, id: builderStart, employee: builderEmployee, session: driving },
  "employee-creation-suggestion-build-ended": { type: "employee-creation-suggestion-build-ended", v, id: builderStart, employee: builderEmployee, how: "failed", why: "The computer went offline." },
  "employee-builder-request": { ...builderRequest, ask: { tool: "change-job", rev: 3, operation: renameSection } },
  "employee-builder-request make-employee": { type: "employee-builder-request", v, id: builderAsk, session: driving, ask: { tool: "make-employee", name: "Outreach", office: "studio" } },
  "employee-builder-answer": { ...builderAnswer, answer: { tool: "read-job", rev: 3, job: builderJob, on: false, basedOn: builderSave, latest: latestSave, problems: [jobProblem], defaults: computerJobDefaults } },
  "employee-builder-answer refused": { ...builderAnswer, refused: { reason: "saved-since", says: "Sam saved this job since you started changing it.", latest: latestSave } },
};

const parsers = {
  hello: parseDataLayerMessage,
  runner: parseDataLayerMessage,
  "hello with a token": parseDataLayerMessage,
  "runner with a token": parseDataLayerMessage,
  "runner with Orca": parseDataLayerMessage,
  "runner with the Claude app": parseDataLayerMessage,
  full: parseDataLayerMessage,
  changes: parseDataLayerMessage,
  "reply answer-question": parseDataLayerMessage,
  "reply write-brief": parseDataLayerMessage,
  "reply write-brief fallback": parseDataLayerMessage,
  "reply write-brief fallback without claude": parseDataLayerMessage,
  "reply owner-answer": parseDataLayerMessage,
  "reply focus": parseDataLayerMessage,
  "reply take-in-session": parseDataLayerMessage,
  "reply owner-message": parseDataLayerMessage,
  "refusal of an owner-message": parseDataLayerMessage,
  "refusal over-cap": parseDataLayerMessage,
  "refusal withheld": parseDataLayerMessage,
  "refusal withheld commit": parseDataLayerMessage,
  "refusal unavailable": parseDataLayerMessage,
  "hand-over": parseDataLayerMessage,
  "hand-over-check": parseDataLayerMessage,
  take: parseDataLayerMessage,
  taken: parseDataLayerMessage,
  "taken by a runner": parseDataLayerMessage,
  repair: parseOfficeServerMessage,
  welcome: parseOfficeServerMessage,
  conflict: parseOfficeServerMessage,
  error: parseOfficeServerMessage,
  "request answer-question": parseOfficeServerMessage,
  "request write-brief": parseOfficeServerMessage,
  "request owner-answer": parseOfficeServerMessage,
  "request focus": parseOfficeServerMessage,
  "request take-in-session": parseOfficeServerMessage,
  "request owner-message": parseOfficeServerMessage,
  release: parseOfficeServerMessage,
  handoff: parseOfficeServerMessage,
  "handed-over": parseOfficeServerMessage,
  "hand-over-ready": parseOfficeServerMessage,
  drop: parseOfficeServerMessage,
  "handoff to a runner": parseOfficeServerMessage,
  "handoff into Orca": parseOfficeServerMessage,
  "handoff into the Claude app": parseOfficeServerMessage,
  "ask-room": parseDataLayerMessage,
  "ask-room with a key": parseDataLayerMessage,
  "asked-ack": parseDataLayerMessage,
  "ask-rights": parseOfficeServerMessage,
  handovers: parseOfficeServerMessage,
  "session-sharing": parseOfficeServerMessage,
  "session-sharing in some offices": parseOfficeServerMessage,
  "session-sharing-choice": parseDataLayerMessage,
  "handover-reject": parseDataLayerMessage,
  "handover-rejection-seen": parseDataLayerMessage,
  "session-sharing from a server that takes profile offers": parseOfficeServerMessage,
  "profile-offered": parseDataLayerMessage,
  "profile-offer-ended": parseDataLayerMessage,
  "end-profile-offer": parseOfficeServerMessage,
  "handovers with a rejection": parseOfficeServerMessage,
  "handed-over with an invite": parseOfficeServerMessage,
  "ask-check": parseDataLayerMessage,
  asked: parseOfficeServerMessage,
  "asked queued": parseOfficeServerMessage,
  "runner that drives sessions": parseDataLayerMessage,
  "runner without Claude Code": parseDataLayerMessage,
  "runner with places to start in": parseDataLayerMessage,
  "handoff as a driven session": parseOfficeServerMessage,
  "drive start": parseOfficeServerMessage,
  "drive start in a folder": parseOfficeServerMessage,
  "drive start on a branch": parseOfficeServerMessage,
  "drive start in Orca": parseOfficeServerMessage,
  "drive instruct": parseOfficeServerMessage,
  "drive stop": parseOfficeServerMessage,
  "drive hand-back": parseOfficeServerMessage,
  "drive stop and remove": parseOfficeServerMessage,
  "drive interrupt": parseOfficeServerMessage,
  "drive output": parseOfficeServerMessage,
  "drive answer": parseOfficeServerMessage,
  "drive release": parseOfficeServerMessage,
  "drive install-claude": parseOfficeServerMessage,
  "drive sign-in-claude": parseOfficeServerMessage,
  "drive-policy": parseOfficeServerMessage,
  "driven started": parseDataLayerMessage,
  "driven turn-started": parseDataLayerMessage,
  "driven tool": parseDataLayerMessage,
  "driven reply": parseDataLayerMessage,
  "driven turn-ended": parseDataLayerMessage,
  "driven error": parseDataLayerMessage,
  "driven output": parseDataLayerMessage,
  "driven prompt": parseDataLayerMessage,
  "driven prompt-ended": parseDataLayerMessage,
  "driven held": parseDataLayerMessage,
  "driven released": parseDataLayerMessage,
  "driven released removed": parseDataLayerMessage,
  "driven handed-back": parseDataLayerMessage,
  "driven refused": parseDataLayerMessage,
  "driven refused at the cap": parseDataLayerMessage,
  "driven refused unavailable": parseDataLayerMessage,
  "driven opened": parseDataLayerMessage,
  "driven holding": parseDataLayerMessage,
  "driven folders": parseDataLayerMessage,
  "driven folders with branches": parseDataLayerMessage,
  "driven claude installing": parseDataLayerMessage,
  "driven claude signing in": parseDataLayerMessage,
  "driven claude failed": parseDataLayerMessage,
  "runner that keeps expert instances": parseDataLayerMessage,
  "expert-rights": parseOfficeServerMessage,
  "ask-expert": parseDataLayerMessage,
  "asked of an expert": parseOfficeServerMessage,
  "expert-definition": parseDataLayerMessage,
  "expert-definition based on a revision": parseDataLayerMessage,
  "expert-record-wanted": parseDataLayerMessage,
  "expert-instance-states": parseDataLayerMessage,
  "expert-instance-states failed": parseDataLayerMessage,
  "expert-question": parseDataLayerMessage,
  "expert-question answered": parseDataLayerMessage,
  "expert-question not set up": parseDataLayerMessage,
  "expert-set-up-offered": parseDataLayerMessage,
  "expert-proof-failed": parseDataLayerMessage,
  "expert-proof-failed held": parseDataLayerMessage,
  "expert-directory": parseOfficeServerMessage,
  "expert-record": parseOfficeServerMessage,
  "expert-definition-result published": parseOfficeServerMessage,
  "expert-definition-result edited-elsewhere": parseOfficeServerMessage,
  "expert-definition-result key-taken": parseOfficeServerMessage,
  "expert-deleted": parseOfficeServerMessage,
  "set-up-expert-instance": parseOfficeServerMessage,
  "set-up-expert-instance again": parseOfficeServerMessage,
  "expert-set-up-offer-ended": parseOfficeServerMessage,
  "expert-questions-asked-on-your-other-computers": parseOfficeServerMessage,
  "runner that shares what expert instances learn": parseDataLayerMessage,
  "expert-directory that shares what expert instances learn": parseOfficeServerMessage,
  "expert-definition with how much learned elsewhere a question carries": parseDataLayerMessage,
  "expert-instance-learned": parseDataLayerMessage,
  "expert-learned-wanted-after": parseDataLayerMessage,
  "expert-learned-wanted-after with none yet": parseDataLayerMessage,
  "expert-instance-learned-received kept": parseOfficeServerMessage,
  "expert-instance-learned-received removed": parseOfficeServerMessage,
  "expert-instance-learned-received refused": parseOfficeServerMessage,
  "expert-learned-since": parseOfficeServerMessage,
  "expert-learned-since started again": parseOfficeServerMessage,
  "expert-learned-wanted-after-refused": parseOfficeServerMessage,
  "runner that starts hidden sessions": parseDataLayerMessage,
  "drive start hidden": parseOfficeServerMessage,
  "runner that can create experts from suggestions": parseDataLayerMessage,
  "expert-creation-suggestion": parseDataLayerMessage,
  "expert-creation-suggestion office-wide": parseDataLayerMessage,
  "expert-creation-suggestion-ended from the runner": parseDataLayerMessage,
  "expert-creation-progress": parseDataLayerMessage,
  "expert-creation-progress failed": parseDataLayerMessage,
  "create-expert-from-suggestion": parseOfficeServerMessage,
  "draft-office-wide-expert-creation-suggestion": parseOfficeServerMessage,
  "expert-creation-suggestion-dismissals": parseOfficeServerMessage,
  "expert-creation-suggestion-ended made": parseOfficeServerMessage,
  "expert-creation-suggestion-ended expired": parseOfficeServerMessage,
  "expert-creation-suggestion-ended refused": parseOfficeServerMessage,
  "task-create": parseDataLayerMessage,
  "attempt-start": parseDataLayerMessage,
  "task-message report": parseDataLayerMessage,
  "task-message escalation": parseDataLayerMessage,
  "task-cancel attempt": parseDataLayerMessage,
  "task-cancel task": parseDataLayerMessage,
  "task-report-ack": parseDataLayerMessage,
  task: parseOfficeServerMessage,
  "task settled": parseOfficeServerMessage,
  "task-refused": parseOfficeServerMessage,
  "task-start": parseDataLayerMessage,
  "task started": parseOfficeServerMessage,
  "task start waiting": parseOfficeServerMessage,
  "lead-rights": parseOfficeServerMessage,
  "runner that starts sessions for tasks": parseDataLayerMessage,
  "drive start for a task": parseOfficeServerMessage,
  "task-message report with files and a pull request": parseDataLayerMessage,
  "attempt-rights": parseOfficeServerMessage,
  "task-report": parseOfficeServerMessage,
  "ask-lead": parseDataLayerMessage,
  "lead-question": parseOfficeServerMessage,
  "lead-question-ack": parseDataLayerMessage,
  "lead-reply": parseDataLayerMessage,
  "message-session": parseDataLayerMessage,
  "task message sent": parseOfficeServerMessage,
  "lead-message": parseOfficeServerMessage,
  "lead-message-ack": parseDataLayerMessage,
  "asked of the lead": parseOfficeServerMessage,
  "task-message escalation with details": parseDataLayerMessage,
  "task-escalation": parseOfficeServerMessage,
  "task-escalation-ack": parseDataLayerMessage,
  "task-gate": parseDataLayerMessage,
  "task-gate for sessions": parseDataLayerMessage,
  gate: parseOfficeServerMessage,
  "gate-ack": parseDataLayerMessage,
  "runner that runs employees": parseDataLayerMessage,
  "expert-directory that takes employees": parseOfficeServerMessage,
  "expert-definition of an employee": parseDataLayerMessage,
  "expert-record of an employee": parseOfficeServerMessage,
  "expert-definition-result runs-elsewhere": parseOfficeServerMessage,
  "expert-question asked by an employee's run": parseDataLayerMessage,
  "expert-instance-learned by an employee": parseDataLayerMessage,
  "employee-runs": parseDataLayerMessage,
  "employee-runs held back": parseDataLayerMessage,
  "employee-runs of an employee whose job file is gone": parseDataLayerMessage,
  "employee-drafts": parseDataLayerMessage,
  "employee-draft-decision-applied": parseDataLayerMessage,
  "employee-draft-decision-applied refused": parseDataLayerMessage,
  "employee-draft-after-approval running": parseDataLayerMessage,
  "employee-draft-after-approval finished": parseDataLayerMessage,
  "employee-draft-after-approval failed": parseDataLayerMessage,
  "employee-creation-suggestion": parseDataLayerMessage,
  "employee-creation-suggestion on a weekly rhythm": parseDataLayerMessage,
  "employee-creation-suggestion-job": parseDataLayerMessage,
  "employee-creation-suggestion-job gone": parseDataLayerMessage,
  "making-an-employee": parseDataLayerMessage,
  "making-an-employee failed": parseDataLayerMessage,
  "employee-drafts-received": parseOfficeServerMessage,
  "employee-draft-decided approved": parseOfficeServerMessage,
  "employee-draft-decided approved after an edit": parseOfficeServerMessage,
  "employee-draft-decided rejected": parseOfficeServerMessage,
  "employee-draft-decided skipped": parseOfficeServerMessage,
  "employee-creation-suggestion-ended made": parseOfficeServerMessage,
  "employee-creation-suggestion-ended dismissed for now": parseOfficeServerMessage,
  "employee-creation-suggestion-ended dismissed for good": parseOfficeServerMessage,
  "employee-creation-suggestion-job-wanted": parseOfficeServerMessage,
  "make-an-employee": parseOfficeServerMessage,
  "hello of an employee builder's session": parseDataLayerMessage,
  "runner that runs builder-made employees": parseDataLayerMessage,
  "expert-directory that takes builder-made employees": parseOfficeServerMessage,
  "employees-on-this-computer": parseOfficeServerMessage,
  "employee-job": parseOfficeServerMessage,
  "employee-job-applied": parseDataLayerMessage,
  "employee-job-applied refused": parseDataLayerMessage,
  "connected-tools": parseDataLayerMessage,
  "computer-job-defaults": parseDataLayerMessage,
  "employee-run-now": parseOfficeServerMessage,
  "employee-trial-run": parseOfficeServerMessage,
  "employee-run-started": parseDataLayerMessage,
  "employee-run-started refused": parseDataLayerMessage,
  "employee-run-record": parseDataLayerMessage,
  "employee-run-record of a missed run": parseDataLayerMessage,
  "employee-run-record-received": parseOfficeServerMessage,
  "employee-review-waiting": parseDataLayerMessage,
  "employee-review-waiting-received": parseOfficeServerMessage,
  "employee-reviews-still-waiting": parseDataLayerMessage,
  "employee-review-answered": parseOfficeServerMessage,
  "employee-review-answer-applied": parseDataLayerMessage,
  "employee-storage-request set": parseDataLayerMessage,
  "employee-storage-request set what a step learned": parseDataLayerMessage,
  "employee-storage-answer": parseOfficeServerMessage,
  "employee-storage-answer refused": parseOfficeServerMessage,
  "employee-builder-session-start": parseOfficeServerMessage,
  "employee-builder-session-started": parseDataLayerMessage,
  "employee-creation-suggestion-build-ended": parseDataLayerMessage,
  "employee-builder-request": parseDataLayerMessage,
  "employee-builder-request make-employee": parseDataLayerMessage,
  "employee-builder-answer": parseOfficeServerMessage,
  "employee-builder-answer refused": parseOfficeServerMessage,
} satisfies Record<keyof typeof valid, (value: unknown) => ParseResult<unknown>>;

// Each message with one field made wrong, and the path the error should name.
const broken: Record<keyof typeof valid, [unknown, string]> = {
  hello: [{ ...valid.hello, project: { id: "github.com/a/b" } }, "project.name"],
  runner: [{ ...valid.runner, machine: {} }, "machine.name"],
  "hello with a token": [{ ...valid["hello with a token"], token: "" }, "token"],
  "runner with a token": [{ ...valid["runner with a token"], token: 7 }, "token"],
  "runner with Orca": [{ ...valid["runner with Orca"], orca: "yes" }, "orca"],
  "runner with the Claude app": [{ ...valid["runner with the Claude app"], desktop: "yes" }, "desktop"],
  full: [{ ...valid.full, facts: { ...facts, agents: [{ ...lead, status: "busy" }] } }, "facts.agents[0].status"],
  changes: [{ ...valid.changes, seq: -1 }, "seq"],
  "reply answer-question": [{ ...valid["reply answer-question"], answer: "" }, "answer"],
  "reply write-brief": [{ ...valid["reply write-brief"], handoff: { ...handoff, repos: [] } }, "handoff.repos"],
  "reply write-brief fallback": [{ ...valid["reply write-brief fallback"], fallback: false }, "fallback"],
  "reply write-brief fallback without claude": [{ ...valid["reply write-brief fallback without claude"], noClaude: false }, "noClaude"],
  "reply owner-answer": [{ ...valid["reply owner-answer"], id: "" }, "id"],
  "reply focus": [{ ...valid["reply focus"], id: "" }, "id"],
  "reply take-in-session": [{ ...valid["reply take-in-session"], notHere: false }, "notHere"],
  "reply owner-message": [{ ...valid["reply owner-message"], queued: "yes" }, "queued"],
  "refusal over-cap": [{ ...valid["refusal over-cap"], cap: "per-week" }, "cap"],
  "refusal withheld": [{ ...valid["refusal withheld"], reason: "secret" }, "reason"],
  "refusal withheld commit": [{ ...valid["refusal withheld commit"], file: "" }, "file"],
  "refusal unavailable": [{ ...valid["refusal unavailable"], detail: undefined }, "detail"],
  "refusal of an owner-message": [{ ...valid["refusal of an owner-message"], code: "gone" }, "code"],
  "hand-over": [{ ...valid["hand-over"], handoff: { ...handoff, id: "H 7" } }, "handoff.id"],
  "hand-over-check": [{ ...valid["hand-over-check"], handoff: "H 7" }, "handoff"],
  take: [{ ...valid.take, code: "" }, "code"],
  taken: [{ ...valid.taken, failures: [{ step: "push", output: "" }] }, "failures[0].step"],
  "taken by a runner": [{ ...valid["taken by a runner"], session: "" }, "session"],
  repair: [{ ...valid.repair, reason: 4 }, "reason"],
  welcome: [{ ...valid.welcome, projects: [""] }, "projects[0]"],
  conflict: [{ ...valid.conflict, file: undefined }, "file"],
  error: [{ ...valid.error, code: "" }, "code"],
  "request answer-question": [{ ...valid["request answer-question"], room: undefined }, "room"],
  "request write-brief": [{ ...valid["request write-brief"], to: { name: "Sam" } }, "to.id"],
  "request owner-answer": [{ ...valid["request owner-answer"], answers: { q: 1 } }, "answers.q"],
  "request focus": [{ ...valid["request focus"], handoff: "H7K2" }, "handoff"],
  "request take-in-session": [{ ...valid["request take-in-session"], session: "../s1" }, "session"],
  "request owner-message": [{ ...valid["request owner-message"], from: { name: "Adam" } }, "from.id"],
  release: [{ ...valid.release, id: 3 }, "id"],
  handoff: [{ ...valid.handoff, handoff: { ...handoff, repos: [{ ...handoff.repos[0], commit: "0123abc" }] } }, "handoff.repos[0].commit"],
  "handed-over": [{ ...valid["handed-over"], to: { id: "", name: "Sam" } }, "to.id"],
  "hand-over-ready": [{ ...valid["hand-over-ready"], to: { name: "Sam" } }, "to.id"],
  drop: [{ ...valid.drop, id: "" }, "id"],
  "handoff to a runner": [{ ...valid["handoff to a runner"], mode: "window" }, "mode"],
  "handoff into Orca": [{ ...valid["handoff into Orca"], session: "s1" }, "session"],
  "handoff into the Claude app": [{ ...valid["handoff into the Claude app"], mode: "app" }, "mode"],
  "ask-room": [{ ...valid["ask-room"], question: "x".repeat(4001) }, "question"],
  "ask-room with a key": [{ ...valid["ask-room with a key"], key: "" }, "key"],
  "asked-ack": [{ ...valid["asked-ack"], question: "" }, "question"],
  "ask-rights": [{ ...valid["ask-rights"], granted: "yes" }, "granted"],
  handovers: [{ ...valid.handovers, waiting: [{ ...valid.handovers.waiting[0], task: "no" }] }, "waiting[0].task"],
  "session-sharing": [{ ...valid["session-sharing"], required: "yes" }, "required"],
  "session-sharing in some offices": [{ ...valid["session-sharing in some offices"], requiredRepos: [""] }, "requiredRepos"],
  "session-sharing-choice": [{ ...valid["session-sharing-choice"], on: "off" }, "on"],
  "handover-reject": [{ ...valid["handover-reject"], id: "../h7k2" }, "id"],
  "handover-rejection-seen": [{ ...valid["handover-rejection-seen"], id: "" }, "id"],
  "session-sharing from a server that takes profile offers": [{ ...valid["session-sharing from a server that takes profile offers"], profileOffers: "yes" }, "profileOffers"],
  "profile-offered": [{ type: "profile-offered" }, "v"],
  "profile-offer-ended": [{ type: "profile-offer-ended" }, "v"],
  "end-profile-offer": [{ type: "end-profile-offer" }, "v"],
  "handovers with a rejection": [{ ...valid["handovers with a rejection"], rejected: [{ ...valid["handovers with a rejection"].rejected[0], reason: "x".repeat(MAX_REJECT_REASON_LENGTH + 1) }] }, "rejected[0].reason"],
  "handed-over with an invite": [{ ...valid["handed-over with an invite"], invite: "" }, "invite"],
  "ask-check": [{ ...valid["ask-check"], question: "" }, "question"],
  asked: [{ ...valid.asked, state: "lost" }, "state"],
  "asked queued": [{ ...valid["asked queued"], note: "" }, "note"],
  "runner that drives sessions": [{ ...valid["runner that drives sessions"], drive: "yes" }, "drive"],
  "runner without Claude Code": [{ ...valid["runner without Claude Code"], claude: "none" }, "claude"],
  "runner with places to start in": [{ ...valid["runner with places to start in"], starts: ["driven"] }, "starts[0]"],
  "handoff as a driven session": [{ ...valid["handoff as a driven session"], room: undefined }, "room"],
  "drive start": [{ ...valid["drive start"], permissions: "default" }, "permissions"],
  "drive start in a folder": [{ ...valid["drive start in a folder"], folder: "" }, "folder"],
  "drive start on a branch": [{ ...valid["drive start on a branch"], branch: "" }, "branch"],
  "drive start in Orca": [{ ...valid["drive start in Orca"], instruction: undefined }, "instruction"],
  "drive instruct": [{ ...valid["drive instruct"], text: "x".repeat(MAX_INSTRUCTION_LENGTH + 1) }, "text"],
  "drive stop": [{ ...valid["drive stop"], by: undefined }, "by"],
  "drive hand-back": [{ ...valid["drive hand-back"], session: "" }, "session"],
  "drive stop and remove": [{ ...valid["drive stop and remove"], remove: false }, "remove"],
  "drive interrupt": [{ ...valid["drive interrupt"], session: undefined }, "session"],
  "drive output": [{ ...valid["drive output"], turn: "" }, "turn"],
  "drive answer": [{ ...valid["drive answer"], answer: "always" }, "answer"],
  "drive release": [{ ...valid["drive release"], withheld: "" }, "withheld"],
  "drive install-claude": [{ ...valid["drive install-claude"], by: undefined }, "by"],
  "drive sign-in-claude": [{ ...valid["drive sign-in-claude"], id: "" }, "id"],
  "drive-policy": [{ ...valid["drive-policy"], bypassAllowed: [""] }, "bypassAllowed[0]"],
  "driven started": [{ ...valid["driven started"], room: undefined }, "room"],
  "driven turn-started": [{ ...valid["driven turn-started"], turn: "x".repeat(MAX_DRIVE_ID_LENGTH + 1) }, "turn"],
  "driven tool": [{ ...valid["driven tool"], summary: "x".repeat(MAX_SUMMARY_LENGTH + 1) }, "summary"],
  "driven reply": [{ ...valid["driven reply"], text: "x".repeat(MAX_REPLY_LENGTH + 1) }, "text"],
  "driven turn-ended": [{ ...valid["driven turn-ended"], outcome: "cancelled" }, "outcome"],
  "driven error": [{ ...valid["driven error"], text: "" }, "text"],
  "driven output": [{ ...valid["driven output"], cut: false }, "cut"],
  "driven prompt": [{ ...valid["driven prompt"], expires: "in a minute" }, "expires"],
  "driven prompt-ended": [{ ...valid["driven prompt-ended"], outcome: "expired" }, "outcome"],
  "driven held": [{ ...valid["driven held"], why: "stopped" }, "why"],
  "driven released": [{ ...valid["driven released"], why: "restored" }, "why"],
  "driven released removed": [{ ...valid["driven released removed"], why: "deleted" }, "why"],
  "driven handed-back": [{ ...valid["driven handed-back"], command: undefined }, "command"],
  "driven refused": [{ ...valid["driven refused"], reason: "nope" }, "reason"],
  "driven refused at the cap": [{ ...valid["driven refused at the cap"], limit: 0 }, "limit"],
  "driven refused unavailable": [{ ...valid["driven refused unavailable"], detail: undefined }, "detail"],
  "driven opened": [{ ...valid["driven opened"], mode: "driven" }, "mode"],
  "driven holding": [{ ...valid["driven holding"], sessions: [{ ...valid["driven holding"].sessions[0], held: "yes" }] }, "sessions[0].held"],
  "driven folders": [{ ...valid["driven folders"], repos: [{ project: isoplan.id, folders: [] }] }, "repos[0].folders"],
  "driven folders with branches": [{ ...valid["driven folders with branches"], repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan"], branches: [""] }] }, "repos[0].branches"],
  "driven claude installing": [{ ...valid["driven claude installing"], doing: "updating" }, "doing"],
  "driven claude signing in": [{ ...valid["driven claude signing in"], url: "http://claude.ai/oauth/authorize" }, "url"],
  "driven claude failed": [{ ...valid["driven claude failed"], claude: "gone" }, "claude"],
  "runner that keeps expert instances": [{ ...valid["runner that keeps expert instances"], expertInstances: false }, "expertInstances"],
  "expert-rights": [{ ...valid["expert-rights"], experts: [{ ...valid["expert-rights"].experts[0], repo: "" }] }, "experts[0].repo"],
  "ask-expert": [{ ...valid["ask-expert"], blocking: "yes" }, "blocking"],
  "asked of an expert": [{ ...valid["asked of an expert"], code: "EXPERT_LOST" }, "code"],
  "expert-definition": [{ ...valid["expert-definition"], definition: { ...expertDefinition, promoteAtTokens: 0 } }, "definition.promoteAtTokens"],
  "expert-definition based on a revision": [{ ...valid["expert-definition based on a revision"], basedOn: { expertRecordId, revision: 0 } }, "basedOn.revision"],
  "expert-record-wanted": [{ ...valid["expert-record-wanted"], expertRecordId: "adr-0004" }, "expertRecordId"],
  "expert-instance-states": [{ ...valid["expert-instance-states"], instances: [{ ...expertInstance, state: "starting" }] }, "instances[0].state"],
  "expert-instance-states failed": [{ ...valid["expert-instance-states failed"], instances: [{ ...valid["expert-instance-states failed"].instances[0], failure: { why: "network" } }] }, "instances[0].failure.why"],
  "expert-question": [{ ...valid["expert-question"], state: "queued" }, "state"],
  "expert-question answered": [{ ...valid["expert-question answered"], endedAt: "in a minute" }, "endedAt"],
  "expert-question not set up": [{ ...valid["expert-question not set up"], code: "EXPERT_QUESTION_HELD" }, "code"],
  "expert-set-up-offered": [{ ...valid["expert-set-up-offered"], key: "ADR 0004" }, "key"],
  "expert-proof-failed": [{ ...valid["expert-proof-failed"], revision: 1.5 }, "revision"],
  "expert-proof-failed held": [{ ...valid["expert-proof-failed held"], answerHeld: false }, "answerHeld"],
  "expert-directory": [{ ...valid["expert-directory"], asking: { ...asking, maxAgeHours: 0 } }, "asking.maxAgeHours"],
  "expert-record": [{ ...valid["expert-record"], owner: { name: "Adam" } }, "owner.id"],
  "expert-definition-result published": [{ ...valid["expert-definition-result published"], revision: 0 }, "revision"],
  "expert-definition-result edited-elsewhere": [{ ...valid["expert-definition-result edited-elsewhere"], expertRecordId: "x" }, "expertRecordId"],
  "expert-definition-result key-taken": [{ ...valid["expert-definition-result key-taken"], reason: "taken" }, "reason"],
  "expert-deleted": [{ ...valid["expert-deleted"], by: { name: "Sam" } }, "by.id"],
  "set-up-expert-instance": [{ ...valid["set-up-expert-instance"], request: "" }, "request"],
  "set-up-expert-instance again": [{ ...valid["set-up-expert-instance again"], again: false }, "again"],
  "expert-set-up-offer-ended": [{ ...valid["expert-set-up-offer-ended"], why: "ignored" }, "why"],
  "expert-questions-asked-on-your-other-computers": [{ ...valid["expert-questions-asked-on-your-other-computers"], open: [{ key: "adr-0004", count: 0 }] }, "open[0].count"],
  "runner that shares what expert instances learn": [{ ...valid["runner that shares what expert instances learn"], sharesWhatExpertInstancesLearn: false }, "sharesWhatExpertInstancesLearn"],
  "expert-directory that shares what expert instances learn": [{ ...valid["expert-directory that shares what expert instances learn"], sharesWhatExpertInstancesLearn: false }, "sharesWhatExpertInstancesLearn"],
  "expert-definition with how much learned elsewhere a question carries": [{ ...valid["expert-definition"], definition: { ...expertDefinition, learnedElsewhereTokensPerQuestion: 0 } }, "definition.learnedElsewhereTokensPerQuestion"],
  "expert-instance-learned": [{ ...valid["expert-instance-learned"], id: "learned-1" }, "id"],
  "expert-learned-wanted-after": [{ ...valid["expert-learned-wanted-after"], chain: chain.toUpperCase() }, "chain"],
  "expert-learned-wanted-after with none yet": [{ ...valid["expert-learned-wanted-after with none yet"], afterArrivalNumber: -1 }, "afterArrivalNumber"],
  "expert-instance-learned-received kept": [{ ...valid["expert-instance-learned-received kept"], arrivalNumber: 0 }, "arrivalNumber"],
  "expert-instance-learned-received removed": [{ ...valid["expert-instance-learned-received removed"], outcome: "deleted" }, "outcome"],
  "expert-instance-learned-received refused": [{ ...valid["expert-instance-learned-received refused"], reason: "gone" }, "reason"],
  "expert-learned-since": [{ ...valid["expert-learned-since"], entries: [{ ...learnedEntries[0], kind: "forgotten" }] }, "entries[0].kind"],
  "expert-learned-since started again": [{ ...valid["expert-learned-since started again"], lastArrivalNumber: 1.5 }, "lastArrivalNumber"],
  "expert-learned-wanted-after-refused": [{ ...valid["expert-learned-wanted-after-refused"], reason: "removed" }, "reason"],
  "runner that starts hidden sessions": [{ ...valid["runner that starts hidden sessions"], hiddenStarts: false }, "hiddenStarts"],
  "drive start hidden": [{ ...valid["drive start hidden"], hidden: "yes" }, "hidden"],
  "runner that can create experts from suggestions": [{ ...valid["runner that can create experts from suggestions"], canCreateExpertsFromSuggestions: false }, "canCreateExpertsFromSuggestions"],
  "expert-creation-suggestion": [{ ...expertCreationSuggestion, why: { ...expertCreationSuggestion.why, share: 1.5 } }, "why.share"],
  "expert-creation-suggestion office-wide": [{ ...valid["expert-creation-suggestion office-wide"], scope: "team" }, "scope"],
  "expert-creation-suggestion-ended from the runner": [{ ...valid["expert-creation-suggestion-ended from the runner"], why: "made" }, "why"],
  "expert-creation-progress": [{ ...valid["expert-creation-progress"], state: "cooking" }, "state"],
  "expert-creation-progress failed": [{ ...valid["expert-creation-progress failed"], detail: "x".repeat(MAX_DETAIL_LENGTH + 1) }, "detail"],
  "create-expert-from-suggestion": [{ ...createExpertFromSuggestion, by: { name: "Sam" } }, "by.id"],
  "draft-office-wide-expert-creation-suggestion": [{ ...valid["draft-office-wide-expert-creation-suggestion"], sessions: [] }, "sessions"],
  "expert-creation-suggestion-dismissals": [{ ...valid["expert-creation-suggestion-dismissals"], dismissals: [{ ...valid["expert-creation-suggestion-dismissals"].dismissals[0], forever: true }] }, "dismissals[0].until"],
  "expert-creation-suggestion-ended made": [{ ...valid["expert-creation-suggestion-ended made"], key: undefined }, "key"],
  "expert-creation-suggestion-ended expired": [{ ...valid["expert-creation-suggestion-ended expired"], why: "withdrawn" }, "why"],
  "expert-creation-suggestion-ended refused": [{ ...valid["expert-creation-suggestion-ended refused"], why: "no-draft" }, "why"],
  "task-create": [{ ...valid["task-create"], deps: ["t 1"] }, "deps[0]"],
  "attempt-start": [{ ...valid["attempt-start"], key: "" }, "key"],
  "task-message report": [{ ...valid["task-message report"], outcome: undefined }, "outcome"],
  "task-message escalation": [{ ...valid["task-message escalation"], outcome: "succeeded" }, "outcome"],
  "task-cancel attempt": [{ ...valid["task-cancel attempt"], attempt: "a 1" }, "attempt"],
  "task-cancel task": [{ ...valid["task-cancel task"], task: undefined }, "task"],
  "task-report-ack": [{ ...valid["task-report-ack"], attempt: "a 1" }, "attempt"],
  task: [{ ...valid.task, task: { ...taskFact, state: "blocked" } }, "task.state"],
  "task settled": [{ ...valid["task settled"], attempts: [{ ...attemptFact, outcome: "partly" }] }, "attempts[0].outcome"],
  "task-refused": [{ ...valid["task-refused"], instead: "" }, "instead"],
  "task-start": [{ ...valid["task-start"], task: "t 2" }, "task"],
  "task started": [{ ...valid["task started"], start: { state: "started" } }, "start.session"],
  "task start waiting": [{ ...valid["task start waiting"], start: { state: "waiting", running: 4, cap: 0 } }, "start.cap"],
  "lead-rights": [{ ...valid["lead-rights"], offer: { open: 0 } }, "offer.open"],
  "runner that starts sessions for tasks": [{ ...valid["runner that starts sessions for tasks"], taskStarts: false }, "taskStarts"],
  "drive start for a task": [{ ...valid["drive start for a task"], instruction: "Do this instead." }, "instruction"],
  "task-message report with files and a pull request": [{ ...valid["task-message report with files and a pull request"], pr: "javascript:alert(1)" }, "pr"],
  "attempt-rights": [{ ...valid["attempt-rights"], attempt: "a 1" }, "attempt"],
  "task-report": [{ ...valid["task-report"], attempt: { ...attemptFact, outcome: null } }, "attempt.outcome"],
  "ask-lead": [{ ...valid["ask-lead"], question: "x".repeat(4001) }, "question"],
  "lead-question": [{ ...valid["lead-question"], attempt: "a 1" }, "attempt"],
  "lead-question-ack": [{ ...valid["lead-question-ack"], question: "" }, "question"],
  "lead-reply": [{ ...valid["lead-reply"], answer: " " }, "answer"],
  "message-session": [{ ...valid["message-session"], text: "x".repeat(8001) }, "text"],
  "task message sent": [{ ...valid["task message sent"], message: { id: "m-1", delivery: "now", attempt: "a-1", session: "claude-code:s2" } }, "message.delivery"],
  "lead-message": [{ ...valid["lead-message"], from: "room" }, "from"],
  "lead-message-ack": [{ ...valid["lead-message-ack"], message: "" }, "message"],
  "asked of the lead": [{ ...valid["asked of the lead"], lead: "" }, "lead"],
  "task-message escalation with details": [{ ...valid["task-message report"], details: "More." }, "details"],
  "task-escalation": [{ ...valid["task-escalation"], stop: "quiet" }, "stop"],
  "task-escalation-ack": [{ ...valid["task-escalation-ack"], escalation: "" }, "escalation"],
  "task-gate": [{ ...valid["task-gate"], options: [{ label: "Drop it now" }, { label: "Drop it now" }] }, "options"],
  "task-gate for sessions": [{ ...valid["task-gate for sessions"], task: "t-2" }, "sessions"],
  gate: [{ ...valid.gate, state: "closed" }, "state"],
  "gate-ack": [{ ...valid["gate-ack"], gate: "" }, "gate"],
  "runner that runs employees": [{ ...valid["runner that runs employees"], employees: false }, "employees"],
  "expert-directory that takes employees": [{ ...valid["expert-directory that takes employees"], experts: [expertDirectoryEntry, { ...employeeDirectoryEntry, employee: false }] }, "experts[1].employee"],
  "expert-definition of an employee": [{ ...valid["expert-definition of an employee"], definition: { ...employeeDefinition, job: { ...job, tools: ["Read", "Bash"] } } }, "definition.job.tools[1]"],
  "expert-record of an employee": [{ ...valid["expert-record of an employee"], definition: { ...employeeDefinition, proof: expertDefinition.proof } }, "definition.proof"],
  "expert-definition-result runs-elsewhere": [{ ...valid["expert-definition-result runs-elsewhere"], machineName: undefined }, "machineName"],
  "expert-question asked by an employee's run": [{ ...valid["expert-question asked by an employee's run"], session: "claude-code:s2" }, "session"],
  "expert-instance-learned by an employee": [{ ...valid["expert-instance-learned by an employee"], files: [{ path: "/etc/passwd" }] }, "files[0].path"],
  "employee-runs": [{ ...valid["employee-runs"], employees: [{ ...employeeRuns, ended: [{ ...endedRun, outcome: "skipped" }] }] }, "employees[0].ended[0].outcome"],
  "employee-runs held back": [{ ...valid["employee-runs held back"], employees: [{ ...employeeRuns, heldBack: { scheduledFor: at, draftsWaiting: 0 } }] }, "employees[0].heldBack.draftsWaiting"],
  "employee-runs of an employee whose job file is gone": [{ ...valid["employee-runs of an employee whose job file is gone"], employees: [{ ...employeeRuns, jobFileGone: false }] }, "employees[0].jobFileGone"],
  "employee-drafts": [{ ...valid["employee-drafts"], drafts: [] }, "drafts"],
  "employee-draft-decision-applied": [{ ...decisionApplied, draft: "draft-1" }, "draft"],
  "employee-draft-decision-applied refused": [{ ...valid["employee-draft-decision-applied refused"], refused: "gone" }, "refused"],
  "employee-draft-after-approval running": [{ ...valid["employee-draft-after-approval running"], state: "waiting" }, "state"],
  "employee-draft-after-approval finished": [{ ...valid["employee-draft-after-approval finished"], draft: "draft-1" }, "draft"],
  "employee-draft-after-approval failed": [{ ...valid["employee-draft-after-approval failed"], why: undefined }, "why"],
  "employee-creation-suggestion": [{ ...valid["employee-creation-suggestion"], skill: "/outreach" }, "skill"],
  "employee-creation-suggestion on a weekly rhythm": [{ ...valid["employee-creation-suggestion on a weekly rhythm"], rhythm: { kind: "weeks", weeks: 1 } }, "rhythm.weeks"],
  "employee-creation-suggestion-job": [{ ...valid["employee-creation-suggestion-job"], key: "Adams Outreach" }, "key"],
  "employee-creation-suggestion-job gone": [{ ...valid["employee-creation-suggestion-job gone"], gone: false }, "gone"],
  "making-an-employee": [{ ...valid["making-an-employee"], state: "drafting" }, "state"],
  "making-an-employee failed": [{ ...valid["making-an-employee failed"], detail: "" }, "detail"],
  "employee-drafts-received": [{ ...valid["employee-drafts-received"], refused: [{ id: otherDraftId, reason: "late" }] }, "refused[0].reason"],
  "employee-draft-decided approved": [{ ...valid["employee-draft-decided approved"], by: { name: "Adam" } }, "by.id"],
  "employee-draft-decided approved after an edit": [{ ...valid["employee-draft-decided approved after an edit"], edited: { subject: "A question about handoffs" } }, "edited.text"],
  "employee-draft-decided rejected": [{ ...valid["employee-draft-decided rejected"], correction: "   " }, "correction"],
  "employee-draft-decided skipped": [{ ...valid["employee-draft-decided skipped"], at: "today" }, "at"],
  "employee-creation-suggestion-ended made": [{ ...valid["employee-creation-suggestion-ended made"], why: "withdrawn" }, "why"],
  "employee-creation-suggestion-ended dismissed for now": [{ ...valid["employee-creation-suggestion-ended dismissed for now"], until: "next week" }, "until"],
  "employee-creation-suggestion-ended dismissed for good": [{ ...valid["employee-creation-suggestion-ended dismissed for good"], forever: false }, "forever"],
  "employee-creation-suggestion-job-wanted": [{ ...valid["employee-creation-suggestion-job-wanted"], id: "suggestion 7" }, "id"],
  "make-an-employee": [{ ...valid["make-an-employee"], definition: expertDefinition }, "definition.job"],
  "hello of an employee builder's session": [{ ...valid["hello of an employee builder's session"], project: { id: "local:sevengill/C:/Users/adam/builder", name: "builder" } }, "project.id"],
  "runner that runs builder-made employees": [{ ...valid["runner that runs builder-made employees"], employeeBuilder: false }, "employeeBuilder"],
  "expert-directory that takes builder-made employees": [{ ...valid["expert-directory that takes builder-made employees"], employeeBuilder: false }, "employeeBuilder"],
  "employees-on-this-computer": [{ ...valid["employees-on-this-computer"], employees: ["adams-outreach"] }, "employees[0]"],
  "employee-job": [{ ...valid["employee-job"], key: "Adams Outreach" }, "key"],
  "employee-job-applied": [{ ...valid["employee-job-applied"], save: "save-1" }, "save"],
  "employee-job-applied refused": [{ ...valid["employee-job-applied refused"], refused: "" }, "refused"],
  "connected-tools": [{ ...valid["connected-tools"], tools: [{ name: "mcp__attio__list-records", from: "  " }, ...connectedTools] }, "tools[0].from"],
  "computer-job-defaults": [{ ...valid["computer-job-defaults"], stepTries: 0 }, "stepTries"],
  "employee-run-now": [{ ...valid["employee-run-now"], by: { id: "" } }, "by.id"],
  "employee-trial-run": [{ ...trialRun, firstOfEachList: 51 }, "firstOfEachList"],
  "employee-run-started": [{ ...valid["employee-run-started"], run: "run-1" }, "run"],
  "employee-run-started refused": [{ ...valid["employee-run-started refused"], refused: "busy" }, "refused"],
  "employee-run-record": [{ ...recordPiece, steps: [{ ...recordLine, tries: 6 }] }, "steps[0].tries"],
  "employee-run-record of a missed run": [{ ...valid["employee-run-record of a missed run"], ended: { at: later, how: "skipped" } }, "ended.how"],
  "employee-run-record-received": [{ ...valid["employee-run-record-received"], n: -1 }, "n"],
  "employee-review-waiting": [{ ...reviewWaiting, as: "email" }, "as"],
  "employee-review-waiting-received": [{ ...valid["employee-review-waiting-received"], refused: "gone" }, "refused"],
  "employee-reviews-still-waiting": [{ ...valid["employee-reviews-still-waiting"], ids: [builderAsk, builderAsk] }, "ids[1]"],
  "employee-review-answered": [{ ...valid["employee-review-answered"], correction: "  " }, "correction"],
  "employee-review-answer-applied": [{ ...valid["employee-review-answer-applied"], tooLate: false }, "tooLate"],
  "employee-storage-request set": [{ ...valid["employee-storage-request set"], keptForDays: 0 }, "keptForDays"],
  "employee-storage-request set what a step learned": [{ ...valid["employee-storage-request set what a step learned"], learned: { rules: [""], examples: [] } }, "learned.rules[0]"],
  "employee-storage-answer": [{ ...valid["employee-storage-answer"], revision: -1 }, "revision"],
  "employee-storage-answer refused": [{ ...valid["employee-storage-answer refused"], refused: "locked" }, "refused"],
  "employee-builder-session-start": [{ ...valid["employee-builder-session-start"], instruction: "  " }, "instruction"],
  "employee-builder-session-started": [{ ...valid["employee-builder-session-started"], session: "" }, "session"],
  "employee-creation-suggestion-build-ended": [{ ...valid["employee-creation-suggestion-build-ended"], how: "abandoned" }, "how"],
  "employee-builder-request": [{ ...builderRequest, ask: { tool: "change-job", rev: -1, operation: renameSection } }, "ask.rev"],
  "employee-builder-request make-employee": [{ ...valid["employee-builder-request make-employee"], ask: { tool: "make-employee", name: "  ", office: "studio" } }, "ask.name"],
  "employee-builder-answer": [{ ...builderAnswer, answer: { ...valid["employee-builder-answer"].answer, rev: 1.5 } }, "answer.rev"],
  "employee-builder-answer refused": [{ ...builderAnswer, refused: { ...valid["employee-builder-answer refused"].refused, reason: "busy" } }, "refused.reason"],
};

describe.each(Object.keys(valid) as (keyof typeof valid)[])("%s", (type) => {
  const parse = parsers[type];

  test("parses when valid", () => {
    expect(parse(valid[type])).toEqual({ ok: true, message: valid[type] });
  });

  test("rejects an invalid message, naming the field", () => {
    const [message, path] = broken[type];
    const result = parse(message);
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(path);
  });

  test.each([v - 1, v + 1])("rejects protocol version %i as unsupported", (other) => {
    const result = parse({ ...valid[type], v: other });
    expect(result).toEqual({
      ok: false,
      kind: "unsupported-version",
      error: `protocol version ${other} is not supported; this side speaks version ${v}`,
    });
  });
});

test("a version that isn't a number is invalid, not unsupported", () => {
  expect(parseDataLayerMessage({ ...valid.hello, v: String(v) })).toMatchObject({ ok: false, kind: "invalid" });
});

test("each side refuses the other side's messages", () => {
  for (const type of Object.keys(valid) as (keyof typeof valid)[]) {
    const other = parsers[type] === parseDataLayerMessage ? parseOfficeServerMessage : parseDataLayerMessage;
    expect(other(valid[type])).toMatchObject({ ok: false, kind: "invalid" });
  }
});

test("a reply or request of a kind the channel doesn't have is invalid, naming the kind", () => {
  for (const message of [
    { ...valid["reply owner-answer"], kind: "approve" },
    { ...valid["request owner-answer"], kind: "approve" },
  ]) {
    const result = message.type === "reply" ? parseDataLayerMessage(message) : parseOfficeServerMessage(message);
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("kind");
  }
});

test("facts from a data layer that doesn't report questions still parse", () => {
  const { questions: _, ...older } = facts;
  expect(parseDataLayerMessage({ ...valid.full, facts: older })).toEqual({ ok: true, message: { ...valid.full, facts: older } });
});

test("a session's context window parses as a whole number of tokens, and not as none or a fraction", () => {
  const sized = { ...facts, session: { ...facts.session, contextWindow: 1000000 } };
  expect(parseDataLayerMessage({ ...valid.full, facts: sized })).toEqual({ ok: true, message: { ...valid.full, facts: sized } });
  for (const contextWindow of [0, 200000.5]) expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, contextWindow } } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a session that takes messages from the floor says so with true, and never with false", () => {
  const takes = { ...facts, session: { ...facts.session, takesMessages: true } };
  expect(parseDataLayerMessage({ ...valid.full, facts: takes })).toEqual({ ok: true, message: { ...valid.full, facts: takes } });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, takesMessages: false } } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("an owner-message has a text of 1 to MAX_OWNER_MESSAGE_LENGTH characters once trimmed; its refusal names only a known code", () => {
  const request = valid["request owner-message"];
  expect(parseOfficeServerMessage({ ...request, text: "x".repeat(MAX_OWNER_MESSAGE_LENGTH) })).toMatchObject({ ok: true });
  for (const text of ["   ", "x".repeat(MAX_OWNER_MESSAGE_LENGTH + 1)]) expect(parseOfficeServerMessage({ ...request, text })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...valid["reply owner-message"], queued: false })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...valid["refusal of an owner-message"], code: "busy" })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a spin-off's task is 1 to MAX_TASK_LENGTH characters once trimmed, on its handoff, its check and the floor's write-brief", () => {
  const task = "Write the docs pages for session management.";
  const messages = [
    [parseDataLayerMessage, { ...valid["hand-over"], handoff: { ...handoff, task } }, (t: string) => ({ ...valid["hand-over"], handoff: { ...handoff, task: t } })],
    [parseDataLayerMessage, { ...valid["hand-over-check"], task }, (t: string) => ({ ...valid["hand-over-check"], task: t })],
    [parseOfficeServerMessage, { ...valid["request write-brief"], task }, (t: string) => ({ ...valid["request write-brief"], task: t })],
    [parseOfficeServerMessage, { ...valid.handoff, handoff: { ...handoff, task } }, (t: string) => ({ ...valid.handoff, handoff: { ...handoff, task: t } })],
  ] as const;
  for (const [parse, message, withTask] of messages) {
    expect(parse(message)).toEqual({ ok: true, message });
    expect(parse(withTask("x".repeat(MAX_TASK_LENGTH)))).toMatchObject({ ok: true });
    for (const t of ["   ", "x".repeat(MAX_TASK_LENGTH + 1)]) expect(parse(withTask(t))).toMatchObject({ ok: false, kind: "invalid" });
  }
});

test("a handoff's summary is optional, and 1 to MAX_HANDOFF_SUMMARY_LENGTH characters once trimmed, on the command's hand-over and the floor's write-brief reply", () => {
  const summary = "Finish the refund button on the orders page. Its design is agreed.";
  for (const [parse, withSummary] of [
    [parseDataLayerMessage, (s?: string) => ({ ...valid["hand-over"], handoff: { ...handoff, ...(s === undefined ? {} : { summary: s }) } })],
    [parseDataLayerMessage, (s?: string) => ({ ...valid["reply write-brief"], handoff: { ...handoff, ...(s === undefined ? {} : { summary: s }) } })],
  ] as const) {
    expect(parse(withSummary())).toMatchObject({ ok: true });
    expect(parse(withSummary(summary))).toEqual({ ok: true, message: withSummary(summary) });
    expect(parse(withSummary("x".repeat(MAX_HANDOFF_SUMMARY_LENGTH)))).toMatchObject({ ok: true });
    for (const s of ["   ", "x".repeat(MAX_HANDOFF_SUMMARY_LENGTH + 1)]) expect(parse(withSummary(s))).toMatchObject({ ok: false, kind: "invalid" });
  }
});

test("a handoff's title is optional, and 1 to MAX_HANDOFF_TITLE_LENGTH characters once trimmed, on the command's hand-over, the floor's write-brief reply and the handovers waiting", () => {
  for (const [parse, withTitle] of [
    [parseDataLayerMessage, (t?: string) => ({ ...valid["hand-over"], handoff: { ...handoff, ...(t === undefined ? {} : { title: t }) } })],
    [parseDataLayerMessage, (t?: string) => ({ ...valid["reply write-brief"], handoff: { ...handoff, ...(t === undefined ? {} : { title: t }) } })],
    [parseOfficeServerMessage, (t?: string) => ({ ...valid.handovers, waiting: [{ ...valid.handovers.waiting[0], ...(t === undefined ? {} : { title: t }) }] })],
  ] as const) {
    expect(parse(withTitle())).toMatchObject({ ok: true });
    expect(parse(withTitle("Refund button"))).toEqual({ ok: true, message: withTitle("Refund button") });
    expect(parse(withTitle("x".repeat(MAX_HANDOFF_TITLE_LENGTH)))).toMatchObject({ ok: true });
    for (const t of ["   ", "x".repeat(MAX_HANDOFF_TITLE_LENGTH + 1)]) expect(parse(withTitle(t))).toMatchObject({ ok: false, kind: "invalid" });
  }
});

test("a withheld report parses with its hold id, and not without one", () => {
  const report = { agent: worker.id, at, text: "Held for its owner to check.", withheld: { id: "h-1" } };
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [report] } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [{ ...report, withheld: true }] } })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [{ ...report, withheld: { id: "" } }] } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a report cut to MAX_REPORT_LENGTH parses marked cut; one longer, as an older data layer sends, still parses", () => {
  const report = { agent: worker.id, at, text: "x".repeat(MAX_REPORT_LENGTH - 1) + "…", cut: true };
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [report] } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [{ ...report, cut: false }] } })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, reports: [{ agent: worker.id, at, text: "x".repeat(MAX_REPORT_LENGTH * 2) }] } })).toMatchObject({ ok: true });
});

test("an owner-answer reply parses with closed or late, and not with either false", () => {
  expect(parseDataLayerMessage({ ...valid["reply owner-answer"], closed: true })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid["reply owner-answer"], late: true })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid["reply owner-answer"], late: false })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a fallback brief parses with the cap that caused it, and not with a cap of another name", () => {
  expect(parseDataLayerMessage({ ...valid["reply write-brief fallback"], cap: "room-hour" })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid["reply write-brief fallback"], cap: "per-week" })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a taken message parses with a failed clone of a repo under the folder", () => {
  const taken = { ...valid.taken, failures: [{ step: "clone", repo: "libs/core", output: "fatal: repository not found" }] };
  expect(parseDataLayerMessage(taken)).toEqual({ ok: true, message: taken });
});

test("a withheld commit's refusal parses with how many files it held, and not with none", () => {
  const refusal = { ...valid["refusal withheld commit"], file: "config/a, b.ts, config/c.ts", held: 2 };
  expect(parseDataLayerMessage(refusal)).toEqual({ ok: true, message: refusal });
  expect(parseDataLayerMessage({ ...refusal, held: 0 })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...refusal, held: 1.5 })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a question parses with answerable or withheld, and not with either false", () => {
  const [question] = facts.questions!;
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, answerable: true }] } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, withheld: true }] } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, withheld: false }] } })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, answerable: false }] } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a question parses with asMessage, and not with asMessage false", () => {
  const [question] = facts.questions!;
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, asMessage: true }] } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, questions: [{ ...question, asMessage: false }] } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("a question's option keeps its preview", () => {
  const question = facts.questions![0]!;
  const first = question.questions[0]!;
  const withPreview = { ...question, questions: [{ ...first, options: first.options.map((option) => ({ ...option, preview: "```ts\nconst a = 1;\n```" })) }] };
  const message = { ...valid.full, facts: { ...facts, questions: [withPreview] } };
  expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
});

test("a session parses with hooks, and not with hooks false", () => {
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, hooks: true } } })).toMatchObject({ ok: true });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, hooks: false } } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("an owner-answer request keeps the owner's notes and the chosen option's preview", () => {
  const request = { ...valid["request owner-answer"], annotations: { "Which one?": { notes: "Keep it short.", preview: "A" }, "And this?": {} } };
  expect(parseOfficeServerMessage(request)).toEqual({ ok: true, message: request });
  expect(parseOfficeServerMessage({ ...request, annotations: { "Which one?": { notes: 1 } } })).toMatchObject({ ok: false, kind: "invalid" });
  expect(parseOfficeServerMessage({ ...valid["request owner-answer"], answers: {}, chat: true })).toMatchObject({ ok: true });
  expect(parseOfficeServerMessage({ ...valid["request owner-answer"], chat: false })).toMatchObject({ ok: false, kind: "invalid" });
});

test("an edit, a read or a command in another repo carries that repo, and whether it is away from home", () => {
  const frontend = { id: "github.com/team/frontend", name: "frontend" };
  const edit = { agent: worker.id, file: "src/api.ts", at, project: frontend, away: true };
  const doing = { kind: "run" as const, since: at, project: frontend, away: true };
  const away = { ...facts, agents: [lead, { ...worker, doing }], edits: [edit], reads: [{ ...edit, away: undefined }] };
  expect(parseDataLayerMessage({ ...valid.full, facts: away })).toEqual({ ok: true, message: { ...valid.full, facts: away } });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, edits: [{ ...edit, project: { id: "", name: "x" } }] } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("an edit or a read carries either its path, or its key and its own name (isoplan-app#480)", () => {
  const keyed = { agent: worker.id, key: "0123456789abcdef0123456789abcdef", name: "api.ts", at };
  const doing = { kind: "write" as const, name: "api.ts", since: at };
  const ok = { ...facts, agents: [lead, { ...worker, doing }], edits: [keyed], reads: [keyed] };
  expect(parseDataLayerMessage({ ...valid.full, facts: ok })).toEqual({ ok: true, message: { ...valid.full, facts: ok } });
  for (const wrong of [{ name: undefined }, { key: undefined }, { key: "0123456789ABCDEF0123456789ABCDEF" }, { key: "0123" }, { name: "src/api.ts" }]) {
    expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, edits: [{ ...keyed, ...wrong }] } })).toMatchObject({ ok: false, kind: "invalid" });
  }
  expect(parseOfficeServerMessage({ ...valid.welcome, fileKeys: true })).toMatchObject({ ok: true });
  expect(parseOfficeServerMessage({ ...valid.conflict, file: "a.ts", key: keyed.key, text: "Another agent edited {file}." })).toMatchObject({ ok: true });
});

test("an edit may carry the branch of the checkout it was made in, and never an empty one (isoplan-app#484)", () => {
  const edit = { agent: worker.id, key: "0123456789abcdef0123456789abcdef", name: "api.ts", at, branch: "mac-test/conflict-a" };
  const ok = { ...facts, edits: [edit] };
  expect(parseDataLayerMessage({ ...valid.full, facts: ok })).toEqual({ ok: true, message: { ...valid.full, facts: ok } });
  expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, edits: [{ ...edit, branch: "" }] } })).toMatchObject({ ok: false, kind: "invalid" });
});

test("handed-over may carry the take code, and never an empty one (isoplan-app#466)", () => {
  const { code: _code, ...without } = valid["handed-over with an invite"];
  expect(parseOfficeServerMessage(without)).toMatchObject({ ok: true });
  expect(parseOfficeServerMessage({ ...without, code: "" })).toMatchObject({ ok: false, kind: "invalid" });
});

describe("workflows", () => {
  const workflow: WorkflowFact = {
    id: "wf_66acbd07-57e",
    session: "claude-code:s1",
    startedBy: lead.id,
    name: "build-review-merge",
    description: "Build, review and merge each ticket",
    phases: [{ title: "Build", detail: "one worktree per ticket" }, { title: "Review" }],
    status: "done",
    startedAt: at,
    endedAt: at,
    usage: { tokens: 1599101 },
  };
  const agent = { ...worker, id: "claude-code:a22a39ec5a8fa4a41", workflow: { id: workflow.id, phase: "Build", label: "build app-172" } };
  const withWorkflow = (w: unknown, a: unknown = agent) => ({ ...valid.full, facts: { ...facts, agents: [lead, a], workflows: [w] } });

  test("a workflow and its agents parse, and a running one needs no end or usage", () => {
    expect(parseDataLayerMessage(withWorkflow(workflow))).toEqual({ ok: true, message: withWorkflow(workflow) });
    const { endedAt: _e, usage: _u, description: _d, ...running } = workflow;
    expect(parseDataLayerMessage(withWorkflow({ ...running, status: "running", moreAgents: 3 }))).toMatchObject({ ok: true });
    expect(parseDataLayerMessage(withWorkflow({ ...workflow, status: "paused" }))).toMatchObject({ ok: false, kind: "invalid" });
    expect(parseDataLayerMessage(withWorkflow({ ...workflow, moreAgents: 0 }))).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("changes carry workflows, and remove them by id", () => {
    const message = { ...valid.changes, upsert: { workflows: [workflow] }, remove: { workflows: ["wf_0"] } };
    expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
  });

  const long = (length: number) => "x".repeat(length);
  test.each([
    ["a name", (n: number) => withWorkflow({ ...workflow, name: long(n) }), MAX_WORKFLOW_NAME_LENGTH],
    ["a description", (n: number) => withWorkflow({ ...workflow, description: long(n) }), MAX_WORKFLOW_DESCRIPTION_LENGTH],
    ["the phases", (n: number) => withWorkflow({ ...workflow, phases: Array.from({ length: n }, () => ({ title: "P" })) }), MAX_WORKFLOW_PHASES],
    ["a phase title", (n: number) => withWorkflow({ ...workflow, phases: [{ title: long(n) }] }), MAX_WORKFLOW_PHASE_TITLE_LENGTH],
    ["a phase detail", (n: number) => withWorkflow({ ...workflow, phases: [{ title: "P", detail: long(n) }] }), MAX_WORKFLOW_PHASE_DETAIL_LENGTH],
    ["an agent's label", (n: number) => withWorkflow(workflow, { ...agent, workflow: { ...agent.workflow, label: long(n) } }), MAX_WORKFLOW_LABEL_LENGTH],
    ["an agent's phase", (n: number) => withWorkflow(workflow, { ...agent, workflow: { ...agent.workflow, phase: long(n) } }), MAX_WORKFLOW_PHASE_TITLE_LENGTH],
  ] as const)("%s at its limit parses, and one past it doesn't", (_, make, limit) => {
    expect(parseDataLayerMessage(make(limit))).toMatchObject({ ok: true });
    expect(parseDataLayerMessage(make(limit + 1))).toMatchObject({ ok: false, kind: "invalid" });
  });
});

describe("handoff", () => {
  const [repo] = handoff.repos;
  const withRepo = (change: object) => ({ ...valid.handoff, handoff: { ...handoff, repos: [{ ...repo, ...change }] } });

  test.each([
    ["an absolute POSIX path", withRepo({ path: "/home/sam/repo" }), "handoff.repos[0].path"],
    ["a Windows drive path", withRepo({ path: "C:\\work\\repo" }), "handoff.repos[0].path"],
    ["a drive-relative path", withRepo({ path: "C:repo" }), "handoff.repos[0].path"],
    ["a UNC path", withRepo({ path: "\\\\server\\share\\repo" }), "handoff.repos[0].path"],
    ["a path with ..", withRepo({ path: "libs/../../outside" }), "handoff.repos[0].path"],
    ["a path with .. and backslashes", withRepo({ path: "libs\\..\\.." }), "handoff.repos[0].path"],
    ["a path that starts with -", withRepo({ path: "--upload-pack=touch pwned" }), "handoff.repos[0].path"],
    ["a remote that starts with -", withRepo({ remote: "--upload-pack=touch pwned" }), "handoff.repos[0].remote"],
    ["an ext:: remote", withRepo({ remote: "ext::sh -c touch% /tmp/pwned" }), "handoff.repos[0].remote"],
    ["another transport helper", withRepo({ remote: "fd::17" }), "handoff.repos[0].remote"],
    ["a branch that isn't the handoff's", withRepo({ branch: "main" }), "handoff.repos[0].branch"],
    ["another handoff's branch", withRepo({ branch: "isoplan/handoff/other" }), "handoff.repos[0].branch"],
    ["a repo's own branch with no slug", withRepo({ branch: "isoplan/handoff/h7k2--" }), "handoff.repos[0].branch"],
    ["a repo's own branch with capitals", withRepo({ branch: "isoplan/handoff/h7k2--Api" }), "handoff.repos[0].branch"],
    ["a path into .git", withRepo({ path: "libs/.git/hooks" }), "handoff.repos[0].path"],
    ["a path into .git as Windows also reads it", withRepo({ path: "libs/.GIT. /hooks" }), "handoff.repos[0].path"],
    ["a path into .git by its short name", withRepo({ path: "libs\\GIT~1\\hooks" }), "handoff.repos[0].path"],
    ["a path into .git by an NTFS stream", withRepo({ path: ".git::$INDEX_ALLOCATION/hooks" }), "handoff.repos[0].path"],
    ["a path with a colon in a folder", withRepo({ path: "libs/core:stream" }), "handoff.repos[0].path"],
    ["a path through .", withRepo({ path: "libs/./core" }), "handoff.repos[0].path"],
    ["a path that starts with ./", withRepo({ path: "./core" }), "handoff.repos[0].path"],
    ["a path that ends with /.", withRepo({ path: "libs/." }), "handoff.repos[0].path"],
    ["a path with an empty part", withRepo({ path: "libs//core" }), "handoff.repos[0].path"],
    ["an id over 64 characters", { ...valid.handoff, handoff: { ...handoff, id: "a".repeat(65) } }, "handoff.id"],
    ["a short commit hash", withRepo({ commit: "0123456" }), "handoff.repos[0].commit"],
  ])("refuses %s", (_, message, path) => {
    const result = parseOfficeServerMessage(message);
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(path);
  });

  test.each([
    ["the folder itself", { path: "." }],
    ["a path with a dash inside it", { path: "libs/my-core" }],
    ["a remote with a dash inside it", { remote: "https://github.com/isoplan-app/isoplan-plugin.git" }],
    ["a scp-style remote", { remote: "git@github.com:isoplan-app/isoplan.git" }],
    ["an ssh remote", { remote: "ssh://git@github.com/isoplan-app/isoplan.git" }],
    ["an https remote", { remote: "https://github.com/isoplan-app/isoplan.git" }],
    ["a file remote", { remote: "file:///C:/remotes/isoplan.git" }],
    ["a local bare remote", { remote: "C:\\remotes\\isoplan.git" }],
    ["a SHA-256 commit", { commit: "0123456789abcdef".repeat(4) }],
    ["a repo's own branch, for repos sharing a remote", { branch: "isoplan/handoff/h7k2--libs-core" }],
    ["a folder whose name starts with .git", { path: "libs/.github-actions" }],
  ])("accepts %s", (_, change) => {
    const message = withRepo(change);
    expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
  });
});

describe("changes", () => {
  test("carries upserted records and the keys of removed ones", () => {
    const message = {
      ...valid.changes,
      upsert: { session: facts.session, agents: [worker], edits: facts.edits, reports: facts.reports, questions: facts.questions },
      remove: {
        agents: ["claude-code:w0"],
        edits: [{ agent: lead.id, file: "src/old.ts" }],
        reads: [{ agent: worker.id, file: "src/b.ts" }],
        waits: [{ waiter: lead.id, on: worker.id }],
        reports: ["claude-code:w0"],
        questions: ["toolu_00"],
      },
    };
    expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
  });

  test("says how each removed question ended, answered or abandoned, and nothing else", () => {
    const message = { ...valid.changes, remove: { questions: ["toolu_00", "toolu_01"], questionOutcomes: { toolu_00: "answered", toolu_01: "abandoned" } } };
    expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
    expect(parseDataLayerMessage({ ...message, remove: { questions: ["toolu_00"], questionOutcomes: { toolu_00: "timed-out" } } })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("rejects a removal key with a part missing", () => {
    const result = parseDataLayerMessage({ ...valid.changes, remove: { waits: [{ waiter: lead.id }] } });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("remove.waits[0].on");
  });
});

describe("driven sessions", () => {
  const long = (length: number) => "x".repeat(length);
  const sessions = (count: number) => Array.from({ length: count }, (_, i) => `claude-code:s${i}`);
  test.each([
    ["a cut reply", parseDataLayerMessage, (n: number) => ({ ...valid["driven reply"], text: long(n), cut: true }), MAX_REPLY_LENGTH, "text"],
    ["a cut output", parseDataLayerMessage, (n: number) => ({ ...valid["driven output"], text: long(n), cut: true }), MAX_OUTPUT_LENGTH, "text"],
    ["a prompt's description", parseDataLayerMessage, (n: number) => ({ ...valid["driven prompt"], description: long(n) }), MAX_PROMPT_LENGTH, "description"],
    ["a refusal's detail", parseDataLayerMessage, (n: number) => ({ ...valid["driven refused"], detail: long(n) }), MAX_DETAIL_LENGTH, "detail"],
    ["a tool's name", parseDataLayerMessage, (n: number) => ({ ...valid["driven tool"], tool: `mcp__${long(n - 5)}` }), MAX_TOOL_NAME_LENGTH, "tool"],
    ["a start's room sessions", parseOfficeServerMessage, (n: number) => ({ ...valid["drive start"], roomSessions: sessions(n) }), MAX_ROOM_SESSIONS, "roomSessions"],
    ["a start's folder", parseOfficeServerMessage, (n: number) => ({ ...valid["drive start in a folder"], folder: long(n) }), MAX_FOLDER_LENGTH, "folder"],
    ["the folders listed for a repo", parseDataLayerMessage, (n: number) => ({ ...valid["driven folders"], repos: [{ project: isoplan.id, folders: Array.from({ length: n }, (_, i) => `/Users/sam/code/isoplan-${i}`) }] }), MAX_REPO_FOLDERS, "folders"],
    ["a folder listed", parseDataLayerMessage, (n: number) => ({ ...valid["driven folders"], repos: [{ project: isoplan.id, folders: [long(n)] }] }), MAX_FOLDER_LENGTH, "folders"],
    ["the repos folders are listed for", parseDataLayerMessage, (n: number) => ({ ...valid["driven folders"], repos: Array.from({ length: n }, (_, i) => ({ project: `github.com/sam/repo-${i}`, folders: ["/Users/sam/code/x"] })) }), MAX_FOLDER_REPOS, "repos"],
    ["the branches listed for a repo", parseDataLayerMessage, (n: number) => ({ ...valid["driven folders with branches"], repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan"], branches: Array.from({ length: n }, (_, i) => `feat/${i}`) }] }), MAX_REPO_BRANCHES, "branches"],
    ["a branch listed", parseDataLayerMessage, (n: number) => ({ ...valid["driven folders with branches"], repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan"], branches: [long(n)] }] }), MAX_BRANCH_LENGTH, "branches"],
    ["a start's branch", parseOfficeServerMessage, (n: number) => ({ ...valid["drive start on a branch"], branch: long(n) }), MAX_BRANCH_LENGTH, "branch"],
    ["the sessions a runner holds", parseDataLayerMessage, (n: number) => ({ ...valid["driven holding"], sessions: sessions(n).map((session) => ({ ...valid["driven holding"].sessions[0], session })) }), MAX_HOLDING, "sessions"],
  ] as const)("%s at its limit parses, and one past it doesn't", (_, parse, make, limit, path) => {
    expect(parse(make(limit))).toEqual({ ok: true, message: make(limit) });
    const result = parse(make(limit + 1));
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(path);
  });

  test("a withheld reply carries the id to release it by, and not an empty one", () => {
    const withheld = { ...valid["driven reply"], text: "Withheld here: it matches a secret pattern.", withheld: { id: "w1" } };
    expect(parseDataLayerMessage(withheld)).toEqual({ ok: true, message: withheld });
    expect(parseDataLayerMessage({ ...withheld, withheld: { id: "" } })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("an output with nothing in it parses, and an empty reply doesn't", () => {
    const output = { ...valid["driven output"], text: "" };
    expect(parseDataLayerMessage(output)).toEqual({ ok: true, message: output });
    expect(parseDataLayerMessage({ ...valid["driven reply"], text: "" })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a tool summary or prompt the scan matched is marked withheld, and not with false", () => {
    const { summary: _, ...tool } = { ...valid["driven tool"], withheld: true as const };
    const prompt = { ...valid["driven prompt"], description: "Withheld here: it matches a secret pattern.", withheld: true };
    for (const message of [tool, prompt]) expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
    expect(parseDataLayerMessage({ ...prompt, withheld: false })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a tool use the scan matched carries no summary", () => {
    const result = parseDataLayerMessage({ ...valid["driven tool"], withheld: true });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("summary");
  });

  test("an instruction is trimmed, and one of only spaces is invalid", () => {
    expect(parseOfficeServerMessage({ ...valid["drive start"], instruction: "  Fix it.\n" })).toMatchObject({ ok: true, message: { instruction: "Fix it." } });
    const { instruction: _, ...start } = valid["drive start"];
    expect(parseOfficeServerMessage(start)).toEqual({ ok: true, message: start });
    expect(parseOfficeServerMessage({ ...valid["drive instruct"], text: " \n " })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test.each(["session", "by", "room", "permissions"])("a take as a driven session needs its %s", (key) => {
    const result = parseOfficeServerMessage({ ...valid["handoff as a driven session"], [key]: undefined });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(key);
  });

  test.each(["not-owner", "not-found", "bypass-off", "no-folder", "no-claude", "busy", "no-prompt"])("a drive request can be refused %s", (reason) => {
    const message = { ...valid["driven refused"], reason, detail: "In plain words." };
    expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
  });

  test("a runner can't refuse offline, which only the server says", () => {
    const offline: FloorDriveRefusalReason = "offline";
    const result = parseDataLayerMessage({ ...valid["driven refused"], reason: offline });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("reason");
  });

  test("only a refusal at the cap names its limit, and it must", () => {
    expect(parseDataLayerMessage({ ...valid["driven refused at the cap"], limit: undefined })).toMatchObject({ ok: false, kind: "invalid" });
    expect(parseDataLayerMessage({ ...valid["driven refused"], limit: 4 })).toEqual({ ok: true, message: valid["driven refused"] });
  });

  test("a start names a room or a folder, a start in a folder names no room or room sessions, and only a start in a folder names a branch", () => {
    const { room: _, ...noRoom } = valid["drive start"];
    for (const [message, path] of [
      [noRoom, "room"],
      [{ ...valid["drive start in a folder"], room }, "room"],
      [{ ...valid["drive start in a folder"], roomSessions: ["claude-code:s1"] }, "roomSessions"],
      [{ ...valid["drive start"], branch: "main" }, "branch"],
    ] as const) {
      const result = parseOfficeServerMessage(message);
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain(path);
    }
  });

  test("a start that opens outside the floor names a folder and its first instruction; a driven one needn't", () => {
    for (const [message, path] of [
      [{ ...valid["drive start"], mode: "terminal" }, "folder"],
      [{ ...valid["drive start on a branch"], mode: "headless" }, "instruction"],
    ] as const) {
      const result = parseOfficeServerMessage(message);
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain(path);
    }
    for (const message of [{ ...valid["drive start"], mode: "driven" }, { ...valid["drive start on a branch"], mode: "driven" }]) expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
  });

  test("a start is hidden only in a folder, and never in Orca; a hidden start opens anywhere else, with or without a branch", () => {
    const { branch: _, ...noBranch } = valid["drive start hidden"];
    for (const message of [noBranch, { ...valid["drive start hidden"], mode: "terminal" }, { ...valid["drive start in a folder"], hidden: false, mode: "orca" }]) expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
    for (const message of [{ ...valid["drive start"], hidden: true }, { ...valid["drive start in Orca"], hidden: true }]) {
      const result = parseOfficeServerMessage(message);
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain("hidden");
    }
  });

  test("a remote with no branches parses with an empty list", () => {
    const none = { ...valid["driven folders"], repos: [{ project: isoplan.id, folders: ["/Users/sam/code/isoplan"], branches: [] }] };
    expect(parseDataLayerMessage(none)).toEqual({ ok: true, message: none });
  });

  test("a runner with no folder for any repo says so with an empty list", () => {
    const message = { ...valid["driven folders"], repos: [] };
    expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
  });

  test("a policy that allows skipping nowhere, and a runner holding no sessions, parse", () => {
    for (const [message, parse] of [
      [{ ...valid["drive-policy"], bypassAllowed: [] }, parseOfficeServerMessage],
      [{ ...valid["driven holding"], sessions: [] }, parseDataLayerMessage],
    ] as const)
      expect(parse(message)).toEqual({ ok: true, message });
  });

  test("a policy lists a project whatever the length of its id", () => {
    const message = { ...valid["drive-policy"], bypassAllowed: [`local:sevengill/c:/users/sam/${long(5000)}`] };
    expect(parseOfficeServerMessage(message)).toEqual({ ok: true, message });
  });

  test("a drive or driven message of a kind the channel doesn't have is invalid, naming the kind", () => {
    for (const result of [parseOfficeServerMessage({ ...valid["drive stop"], kind: "pause" }), parseDataLayerMessage({ ...valid["driven turn-started"], kind: "paused" })]) {
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain("kind");
    }
  });
});

describe("experts", () => {
  const rights = (experts: unknown[]) => parseOfficeServerMessage({ ...valid["expert-rights"], experts });
  const definition = (changed: object) => parseDataLayerMessage({ ...valid["expert-definition"], definition: { ...expertDefinition, ...changed } });

  test("an expert's key is lowercase letters, digits and dashes, starting with a letter or digit, at most 63", () => {
    for (const key of ["a", "adr-0004", "0-day", "a".repeat(63)]) expect(definition({ key })).toMatchObject({ ok: true });
    for (const key of ["", "-adr", "ADR", "adr_0004", "adr 0004", "a".repeat(64)]) expect(definition({ key })).toMatchObject({ ok: false, kind: "invalid" });
    expect(parseDataLayerMessage({ ...valid["ask-expert"], expert: "Adr" })).toMatchObject({ ok: false, kind: "invalid" });
    expect(parseOfficeServerMessage({ ...valid["expert-deleted"], key: "a".repeat(64) })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a subject is 1 to MAX_EXPERT_SUBJECT_LENGTH characters once trimmed, in a definition and in rights", () => {
    const right = valid["expert-rights"].experts[0]!;
    expect(definition({ subject: "x".repeat(MAX_EXPERT_SUBJECT_LENGTH) })).toMatchObject({ ok: true });
    expect(rights([{ ...right, subject: "x".repeat(MAX_EXPERT_SUBJECT_LENGTH) }])).toMatchObject({ ok: true });
    for (const subject of ["   ", "x".repeat(MAX_EXPERT_SUBJECT_LENGTH + 1)]) {
      expect(definition({ subject })).toMatchObject({ ok: false, kind: "invalid" });
      expect(rights([{ ...right, subject }])).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("a session is told of at most MAX_EXPERTS experts", () => {
    const many = Array.from({ length: MAX_EXPERTS + 1 }, (_, i) => ({ ...valid["expert-rights"].experts[0], name: `expert-${i}` }));
    expect(rights(many.slice(0, MAX_EXPERTS))).toMatchObject({ ok: true });
    expect(rights(many)).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a session that may ask no expert, an office with no expert records and a computer with no instances say so with empty lists", () => {
    for (const [message, parse] of [
      [{ ...valid["expert-rights"], experts: [] }, parseOfficeServerMessage],
      [{ ...valid["expert-directory"], experts: [] }, parseOfficeServerMessage],
      [{ ...valid["expert-instance-states"], instances: [] }, parseDataLayerMessage],
    ] as const)
      expect(parse(message)).toEqual({ ok: true, message });
  });

  test("an expert question is 1 to MAX_QUESTION_LENGTH characters once trimmed, always with a key and whether it blocks", () => {
    const ask = valid["ask-expert"];
    expect(parseDataLayerMessage({ ...ask, question: "x".repeat(MAX_QUESTION_LENGTH) })).toMatchObject({ ok: true });
    for (const question of ["   ", "x".repeat(MAX_QUESTION_LENGTH + 1)]) {
      expect(parseDataLayerMessage({ ...ask, question })).toMatchObject({ ok: false, kind: "invalid" });
    }
    for (const wrong of [{ key: undefined }, { key: "" }, { key: "x".repeat(101) }, { blocking: undefined }]) {
      expect(parseDataLayerMessage({ ...ask, ...wrong })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("an asked parses with and without the expert fields, each checked when present", () => {
    expect(parseOfficeServerMessage(valid.asked)).toEqual({ ok: true, message: valid.asked });
    const queued = { ...valid["asked of an expert"], state: "queued", answer: undefined, commit: undefined, branch: undefined, code: "EXPERT_QUEUED", note: "Queued: Adam's machine isn't connected." };
    expect(parseOfficeServerMessage(queued)).toMatchObject({ ok: true });
    for (const wrong of [{ expert: "ADR" }, { commit: "0123456" }, { branch: "" }]) {
      expect(parseOfficeServerMessage({ ...valid["asked of an expert"], ...wrong })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("an asked of an expert with EXPERT_ANSWER_WITHHELD no longer parses: an expert never withholds its answer", () => {
    const result = parseOfficeServerMessage({ ...valid["asked of an expert"], state: "withheld", answer: undefined, code: "EXPERT_ANSWER_WITHHELD" });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("code");
  });

  test("a session that asks experts says so with true, and never with false", () => {
    expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, asksExperts: true } } })).toMatchObject({ ok: true });
    expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, session: { ...facts.session, asksExperts: false } } })).toMatchObject({ ok: false, kind: "invalid" });
  });
});

describe("expert records and instances", () => {
  test("a directory, and a computer's instance states, name each key once, and at most MAX_EXPERT_RECORDS", () => {
    const directory = (experts: unknown[]) => parseOfficeServerMessage({ ...valid["expert-directory"], experts });
    const states = (instances: unknown[]) => parseDataLayerMessage({ ...valid["expert-instance-states"], instances });
    for (const [result, path] of [
      [directory([expertDirectoryEntry, { ...expertDirectoryEntry, expertRecordId: pairingRecordId }]), "experts[1].key"],
      [states([expertInstance, { ...expertInstance, expertRecordId: pairingRecordId, state: "failed", failure: { why: "key-used-here" } }]), "instances[1].key"],
    ] as const) {
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain(path);
    }
    const keys = Array.from({ length: MAX_EXPERT_RECORDS + 1 }, (_, i) => `expert-${i}`);
    expect(directory(keys.slice(0, MAX_EXPERT_RECORDS).map((key) => ({ ...expertDirectoryEntry, key })))).toMatchObject({ ok: true });
    expect(directory(keys.map((key) => ({ ...expertDirectoryEntry, key })))).toMatchObject({ ok: false, kind: "invalid" });
    expect(states(keys.slice(0, MAX_EXPERT_RECORDS).map((key) => ({ ...expertInstance, key })))).toMatchObject({ ok: true });
    expect(states(keys.map((key) => ({ ...expertInstance, key })))).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a definition never names a folder on one computer: its project has a remote, whatever the case of local:", () => {
    const local = { id: "local:sevengill/C:/w/isoplan", name: "isoplan" };
    for (const project of [local, { ...local, id: "LOCAL:sevengill/C:/w/isoplan" }]) {
      for (const result of [
        parseDataLayerMessage({ ...valid["expert-definition"], definition: { ...expertDefinition, project } }),
        parseOfficeServerMessage({ ...valid["expert-record"], definition: { ...expertDefinition, project } }),
      ]) {
        expect(result).toMatchObject({ ok: false, kind: "invalid" });
        expect(!result.ok && result.error).toContain("definition.project");
      }
    }
  });

  test("the relay's messages no longer parse (0.17.0): experts, hosting, expert-senior and answer-expert; an older runner's hello still parses, its experts dropped", () => {
    const question = "May a session's title leave the machine?";
    for (const result of [
      parseDataLayerMessage({ type: "experts", v, experts: [{ name: "adr-0004", project: isoplan, subject: expertDefinition.subject, state: "ready" }] }),
      parseDataLayerMessage({ type: "expert-senior", v, id: "expert-x-0123456789-a1b2c3" }),
      parseDataLayerMessage({ type: "reply", v, id: "expert-x-0123456789-a1b2c3", kind: "answer-expert", answer: "Yes.", commit, branch: "main" }),
      parseOfficeServerMessage({ type: "hosting", v, listed: ["adr-0004"] }),
      parseOfficeServerMessage({ type: "request", v, id: "expert-x-0123456789-a1b2c3", kind: "answer-expert", expert: "adr-0004", questionId: "x-0123456789", question, blocking: false, from: sam, asker: "claude-code:s2" }),
    ]) {
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
    }
    const { expertInstances: _, ...older } = valid["runner that keeps expert instances"];
    expect(parseDataLayerMessage({ ...older, experts: true })).toEqual({ ok: true, message: older });
  });

  test("an asked may end EXPERT_NOT_SET_UP, or EXPERT_QUEUED from an office before 0.17.0, and never EXPERT_QUESTION_HELD", () => {
    const { answer: _, commit: __, branch: ___, ...asked } = valid["asked of an expert"];
    const dropped = { ...asked, state: "dropped", note: "The Adr 0004 Expert isn't set up on this computer yet." };
    for (const code of ["EXPERT_NOT_SET_UP", "EXPERT_QUEUED"]) expect(parseOfficeServerMessage({ ...dropped, code })).toEqual({ ok: true, message: { ...dropped, code } });
    const result = parseOfficeServerMessage({ ...dropped, code: "EXPERT_QUESTION_HELD" });
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("code");
  });

  test("a failed proof sends the fork's answer, 1 to MAX_EXPERT_ANSWER_LENGTH characters, or that it was held: exactly one of the two", () => {
    const failed = valid["expert-proof-failed"];
    expect(parseDataLayerMessage({ ...failed, answer: "x".repeat(MAX_EXPERT_ANSWER_LENGTH) })).toMatchObject({ ok: true });
    for (const wrong of [{ answerHeld: true }, { answer: undefined }, { answer: "" }, { answer: "x".repeat(MAX_EXPERT_ANSWER_LENGTH + 1) }]) {
      expect(parseDataLayerMessage({ ...failed, ...wrong })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("a publish refused as edited-elsewhere carries the record's definition, for the runner to write; the other refusals need none", () => {
    const { definition: _, ...withoutDefinition } = valid["expert-definition-result edited-elsewhere"];
    const result = parseOfficeServerMessage(withoutDefinition);
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain("definition");
    for (const reason of ["key-taken", "not-owner", "project-not-in-an-office", "deleted"]) {
      const refused = { ...valid["expert-definition-result key-taken"], reason };
      expect(parseOfficeServerMessage(refused)).toEqual({ ok: true, message: refused });
    }
  });
});

describe("what instances learn", () => {
  const learned = (changed: object) => parseDataLayerMessage({ ...valid["expert-instance-learned"], ...changed });
  const since = (changed: object) => parseOfficeServerMessage({ ...valid["expert-learned-since"], ...changed });
  const numbered = (arrivalNumber: number): WhatWasLearnedEntry => ({ ...learnedEntries[0]!, arrivalNumber });

  test("a thing learned is 1 to MAX_WHAT_WAS_LEARNED_LENGTH characters and rests on at most MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON files of its repo, or none (an employee's), as a runner sends it and as it is sent back", () => {
    const files = (count: number) => Array.from({ length: count }, (_, i) => ({ path: `src/file-${i}.ts`, commit }));
    for (const fits of [{ text: "x".repeat(MAX_WHAT_WAS_LEARNED_LENGTH), files: files(MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON) }, { files: [] }]) {
      expect(learned(fits)).toMatchObject({ ok: true });
      expect(since({ entries: [{ ...numbered(4), ...fits }] })).toMatchObject({ ok: true });
    }
    for (const [changed, path] of [
      [{ text: "" }, "text"],
      [{ text: "x".repeat(MAX_WHAT_WAS_LEARNED_LENGTH + 1) }, "text"],
      [{ files: files(MAX_FILES_WHAT_WAS_LEARNED_RESTS_ON + 1) }, "files"],
      [{ files: [{ path: "../secrets.txt" }] }, "files[0].path"],
      [{ files: [{ path: "src\\a.ts" }] }, "files[0].path"],
      [{ files: [{ path: "C:/w/isoplan/src/a.ts" }] }, "files[0].path"],
      [{ files: [{ path: "src/a.ts", commit: "0123abc" }] }, "files[0].commit"],
    ] as const) {
      for (const [result, where] of [
        [learned(changed), path],
        [since({ entries: [{ ...numbered(4), ...changed }] }), `entries[0].${path}`],
      ] as const) {
        expect(result).toMatchObject({ ok: false, kind: "invalid" });
        expect(!result.ok && result.error).toContain(where);
      }
    }
  });

  test("an expert-learned-since carries at most MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE entries, in increasing arrival numbers above afterArrivalNumber and at most lastArrivalNumber, and says startedAgain only from 0", () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => numbered(i + 1));
    expect(since({ afterArrivalNumber: 0, entries: many(MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE), lastArrivalNumber: 500, more: true })).toMatchObject({ ok: true });
    expect(since({ afterArrivalNumber: 3, entries: [], lastArrivalNumber: 3 })).toMatchObject({ ok: true });
    for (const [changed, path] of [
      [{ afterArrivalNumber: 0, entries: many(MAX_WHAT_WAS_LEARNED_ENTRIES_PER_MESSAGE + 1), lastArrivalNumber: 500 }, "entries"],
      [{ entries: [numbered(5), numbered(4)] }, "entries[1].arrivalNumber"],
      [{ entries: [numbered(4), numbered(4)] }, "entries[1].arrivalNumber"],
      [{ afterArrivalNumber: 4, entries: [numbered(4)] }, "entries[0].arrivalNumber"],
      [{ entries: [numbered(4)], lastArrivalNumber: 3 }, "entries[0].arrivalNumber"],
      [{ startedAgain: true }, "startedAgain"],
    ] as const) {
      const result = since(changed);
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain(path);
    }
  });

  test("only a thing learned the server kept carries its arrival number, and it must", () => {
    const { arrivalNumber: _, ...keptWithoutItsNumber } = valid["expert-instance-learned-received kept"];
    for (const message of [
      keptWithoutItsNumber,
      { ...valid["expert-instance-learned-received removed"], arrivalNumber: 4 },
      { ...valid["expert-instance-learned-received refused"], arrivalNumber: 4 },
    ]) {
      const result = parseOfficeServerMessage(message);
      expect(result).toMatchObject({ ok: false, kind: "invalid" });
      expect(!result.ok && result.error).toContain("arrivalNumber");
    }
  });

  test("an entry adds its thing learned's own id to the chain, removed since or not, and a removal `removal:<id>`", () => {
    expect(learnedEntries.map(arrivalEntryId)).toEqual([learnedId, removedId, `removal:${removedId}`]);
  });
});

describe("employees", () => {
  const refused = (result: ParseResult<unknown>, path: string) => {
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(path);
  };
  const definition = (changed: object) => parseDataLayerMessage({ type: "expert-definition", v, definition: { ...employeeDefinition, ...changed } });
  const withJob = (changed: object) => definition({ job: { ...job, ...changed } });

  test("an employee's definition has a job, no proof question and no area; an expert's has its proof", () => {
    const { proof: _, ...withoutProof } = expertDefinition;
    refused(parseDataLayerMessage({ type: "expert-definition", v, definition: withoutProof }), "definition.proof");
    refused(definition({ proof: expertDefinition.proof }), "definition.proof");
    refused(definition({ areas: ["outreach"] }), "definition.areas");
  });

  test("a job's tools are JOB_BUILT_IN_TOOLS, its owner's own MCP tools and skills, each once and Read among them, never Bash, a tool that writes files, a whole server or Isoplan's own", () => {
    expect(withJob({ tools: ["Read"], experts: [] })).toMatchObject({ ok: true });
    expect(withJob({ tools: ["Read", "mcp__claude_ai_Gmail__search_threads", "mcp__plugin_crm_hubspot__get-contact", "Skill(outreach)", "Skill(isoplan:take)"] })).toMatchObject({ ok: true });
    for (const [changed, path] of [
      [{ tools: ["Read", "Bash"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "Write"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "Edit"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "NotebookEdit"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "mcp__gmail"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "mcp__gmail__*"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "mcp__isoplan__leave_draft"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "Skill"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "Skill(/outreach)"] }, "definition.job.tools[1]"],
      [{ tools: ["Read", "Bash(git push *)"] }, "definition.job.tools[1]"],
      [{ tools: ["Grep", "Glob"] }, "definition.job.tools"],
      [{ tools: ["Read", "Grep", "Read"] }, "definition.job.tools[2]"],
      [{ experts: ["adams-writing", "adams-writing"] }, "definition.job.experts[1]"],
    ] as const) {
      refused(withJob(changed), path);
    }
  });

  test("what happens after approval is a brief and at least one tool, each once, by the same rule as the job's own tools; a job without it leaves each approved draft to its owner", () => {
    const { afterApproval: _, ...finishedByItsOwner } = job;
    expect(definition({ job: finishedByItsOwner })).toMatchObject({ ok: true });
    const brief = job.afterApproval.brief;
    for (const [afterApproval, path] of [
      [{ brief: "   ", tools: ["mcp__claude_ai_Gmail__create_draft"] }, "definition.job.afterApproval.brief"],
      [{ brief, tools: [] }, "definition.job.afterApproval.tools"],
      [{ brief, tools: ["Bash"] }, "definition.job.afterApproval.tools[0]"],
      [{ brief, tools: ["mcp__isoplan__ask_expert"] }, "definition.job.afterApproval.tools[0]"],
      [{ brief, tools: ["Skill(outreach-record)", "Skill(outreach-record)"] }, "definition.job.afterApproval.tools[1]"],
    ] as const) {
      refused(withJob({ afterApproval }), path);
    }
  });

  test("a job runs every day or every weekday at a 24-hour HH:MM, or weekly on the day it names, in an IANA zone or its computer's own", () => {
    for (const schedule of [{ every: "day", at: "00:00" }, { every: "weekday", at: "23:59", timeZone: "Europe/London" }, { every: "week", at: "09:00", on: "monday", timeZone: "America/Argentina/Buenos_Aires" }]) {
      expect(withJob({ schedule })).toMatchObject({ ok: true });
    }
    for (const schedule of [{ every: "week", at: "09:00" }, { every: "day", at: "09:00", on: "monday" }]) refused(withJob({ schedule }), "definition.job.schedule.on");
    for (const at of ["24:00", "9:00", "09:00:00", "9am"]) refused(withJob({ schedule: { every: "day", at } }), "definition.job.schedule.at");
    refused(withJob({ schedule: { every: "day", at: "09:00", timeZone: "../etc/localtime" } }), "definition.job.schedule.timeZone");
  });

  test("a stopped run names the limit it stopped at, the context's included, and no other run names one", () => {
    const runs = (ended: object) => parseDataLayerMessage({ type: "employee-runs", v, employees: [{ ...employeeRuns, ended: [{ ...endedRun, ...ended }] }] });
    expect(runs({ outcome: "stopped", limit: "context" })).toMatchObject({ ok: true });
    refused(runs({ outcome: "stopped" }), "employees[0].ended[0].limit");
    refused(runs({ outcome: "ran", limit: "run-tokens" }), "employees[0].ended[0].limit");
  });

  test("a draft's recipient has an address, and its text, subject and recipient keep within their limits", () => {
    const drafts = (changed: object) => parseDataLayerMessage({ ...valid["employee-drafts"], drafts: [{ ...draft, ...changed }] });
    expect(drafts({ text: "x".repeat(MAX_DRAFT_LENGTH), subject: "x".repeat(MAX_DRAFT_SUBJECT_LENGTH), to: undefined })).toMatchObject({ ok: true });
    for (const [changed, path] of [
      [{ to: { name: "Ana" } }, "drafts[0].to.address"],
      [{ to: { address: "ana at brightside" } }, "drafts[0].to.address"],
      [{ to: { ...draft.to, organisation: "x".repeat(MAX_DRAFT_RECIPIENT_NAME_LENGTH + 1) } }, "drafts[0].to.organisation"],
      [{ text: "x".repeat(MAX_DRAFT_LENGTH + 1) }, "drafts[0].text"],
      [{ subject: "x".repeat(MAX_DRAFT_SUBJECT_LENGTH + 1) }, "drafts[0].subject"],
      [{ askedExperts: ["adams-writing", "adams-writing"] }, "drafts[0].askedExperts[1]"],
    ] as const) {
      refused(drafts(changed), path);
    }
  });

  test("each employee, each of its ended runs and each draft is named once, and a run leaves at most MAX_DRAFTS_PER_RUN drafts", () => {
    refused(parseDataLayerMessage({ type: "employee-runs", v, employees: [employeeRuns, employeeRuns] }), "employees[1].key");
    refused(parseDataLayerMessage({ type: "employee-runs", v, employees: [{ ...employeeRuns, ended: [endedRun, endedRun] }] }), "employees[0].ended[1].run");
    refused(parseDataLayerMessage({ ...valid["employee-drafts"], drafts: [draft, draft] }), "drafts[1].id");
    refused(parseOfficeServerMessage({ ...valid["employee-drafts-received"], kept: [draftId, otherDraftId] }), "refused[0].id");
    const many = Array.from({ length: MAX_DRAFTS_PER_RUN + 1 }, (_, i) => ({ ...draft, id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}` }));
    expect(parseDataLayerMessage({ ...valid["employee-drafts"], drafts: many.slice(1) })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...valid["employee-drafts"], drafts: many }), "drafts");
  });

  test("a rejection carries the correction its owner typed, at most MAX_CORRECTION_LENGTH characters, and names each expert to teach once", () => {
    const rejected = valid["employee-draft-decided rejected"];
    const { correction: _, ...withoutCorrection } = rejected;
    const { teach: __, ...withoutTeach } = rejected;
    for (const [message, path] of [
      [withoutCorrection, "correction"],
      [{ ...rejected, correction: "x".repeat(MAX_CORRECTION_LENGTH + 1) }, "correction"],
      [withoutTeach, "teach"],
      [{ ...rejected, teach: ["adams-writing", "adams-writing"] }, "teach[1]"],
    ] as const) {
      refused(parseOfficeServerMessage(message), path);
    }
  });

  test("an approval after an edit carries the draft's text, and its subject where it has one, within a draft's limits", () => {
    const approved = (edited: object) => parseOfficeServerMessage({ ...valid["employee-draft-decided approved after an edit"], edited });
    expect(approved({ text: "x".repeat(MAX_DRAFT_LENGTH) })).toMatchObject({ ok: true });
    for (const [edited, path] of [
      [{ text: "" }, "edited.text"],
      [{ text: "x".repeat(MAX_DRAFT_LENGTH + 1) }, "edited.text"],
      [{ text: "Hi Ana", subject: "x".repeat(MAX_DRAFT_SUBJECT_LENGTH + 1) }, "edited.subject"],
    ] as const) {
      refused(approved(edited), path);
    }
  });

  test("an employee creation suggestion's job comes with the employee's key, subject and job, or only as gone", () => {
    const { key: _, ...withoutKey } = valid["employee-creation-suggestion-job"];
    for (const [message, path] of [
      [{ ...valid["employee-creation-suggestion-job"], gone: true }, "key"],
      [{ ...valid["employee-creation-suggestion-job gone"], job: jobWrittenFromSessions }, "job"],
      [{ ...valid["employee-creation-suggestion-job gone"], gone: undefined }, "key"],
      [withoutKey, "key"],
      [{ ...valid["employee-creation-suggestion-job"], project: { id: "local:sevengill/C:/w/docs", name: "docs" } }, "project"],
    ] as const) {
      refused(parseDataLayerMessage(message), path);
    }
  });

  test("a dismissed employee creation suggestion lasts until a time, or forever, one of the two", () => {
    const dismissed = valid["employee-creation-suggestion-ended dismissed for now"];
    refused(parseOfficeServerMessage({ ...dismissed, forever: true }), "until");
    refused(parseOfficeServerMessage({ ...dismissed, until: undefined }), "until");
  });

  test("an employee's name is its key's words capitalised, with nothing after them", () => {
    expect(employeeDisplayName("adams-outreach")).toBe("Adams Outreach");
    expect(expertDisplayName("adams-outreach")).toBe("Adams Outreach Expert");
  });
});

describe("expert creation suggestions", () => {
  const long = (length: number) => "x".repeat(length);

  test("a session's areas parse in its facts and its changes, as whole counts of at least 0, and facts with none still parse", () => {
    const withAreas = { ...valid.full, facts: { ...facts, areas: [area, { ...area, folder: "src", project: { id: "github.com/team/api", name: "api" }, away: true }] } };
    expect(parseDataLayerMessage(withAreas)).toEqual({ ok: true, message: withAreas });
    const changes = { ...valid.changes, upsert: { areas: [area] } };
    expect(parseDataLayerMessage(changes)).toEqual({ ok: true, message: changes });
    for (const wrong of [{ ms: 1.5 }, { reads: -1 }, { tokens: undefined }]) {
      expect(parseDataLayerMessage({ ...valid.full, facts: { ...facts, areas: [{ ...area, ...wrong }] } })).toMatchObject({ ok: false, kind: "invalid" });
    }
    expect(parseDataLayerMessage(valid.full)).toEqual({ ok: true, message: valid.full });
  });

  test("an area path is `.` or a relative path of named parts with forward slashes, globs allowed, at most MAX_AREA_PATH_LENGTH", () => {
    const paths = (folder: string) => [
      parseDataLayerMessage({ ...valid.full, facts: { ...facts, areas: [{ ...area, folder }] } }),
      parseOfficeServerMessage({ ...createExpertFromSuggestion, area: [folder] }),
      parseOfficeServerMessage({ ...valid["draft-office-wide-expert-creation-suggestion"], folder }),
    ];
    for (const path of [".", "packages/server", "docs/adr/*.md", "packages/**/src", "CONTEXT.md", long(MAX_AREA_PATH_LENGTH)]) {
      for (const result of paths(path)) expect(result).toMatchObject({ ok: true });
    }
    for (const path of ["", "/etc", "C:/repo", "src\\pairing", "a/../b", "..", "./src", "src/", "a//b", "a:b", long(MAX_AREA_PATH_LENGTH + 1)]) {
      for (const result of paths(path)) expect(result).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("an area names 1 to MAX_AREA_PATHS paths, in an expert creation suggestion and in create-expert-from-suggestion; an expert's definition 0 to MAX_AREA_PATHS", () => {
    const paths = (n: number) => Array.from({ length: n }, (_, i) => `packages/p${i}`);
    for (const [parse, make] of [
      [parseDataLayerMessage, (area: string[]) => ({ ...expertCreationSuggestion, area })],
      [parseOfficeServerMessage, (area: string[]) => ({ ...createExpertFromSuggestion, area })],
    ] as const) {
      expect(parse(make(paths(MAX_AREA_PATHS)))).toMatchObject({ ok: true });
      for (const n of [0, MAX_AREA_PATHS + 1]) expect(parse(make(paths(n)))).toMatchObject({ ok: false, kind: "invalid" });
    }
    const definition = (areas: string[]) => parseDataLayerMessage({ ...valid["expert-definition"], definition: { ...expertDefinition, areas } });
    expect(definition([])).toMatchObject({ ok: true });
    expect(definition(paths(MAX_AREA_PATHS + 1))).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("an expert creation suggestion's id keeps to what a link can carry, wherever it is named", () => {
    const ids = (id: string) => [
      parseDataLayerMessage({ ...expertCreationSuggestion, id }),
      parseDataLayerMessage({ ...valid["expert-creation-progress"], expertCreationSuggestionId: id }),
      parseOfficeServerMessage({ ...createExpertFromSuggestion, expertCreationSuggestionId: id }),
      parseOfficeServerMessage({ ...valid["draft-office-wide-expert-creation-suggestion"], request: id }),
      parseOfficeServerMessage({ ...valid["expert-creation-suggestion-ended expired"], id }),
    ];
    for (const id of ["o-4f9c2a", "draft_x-0123456789", long(100)]) for (const result of ids(id)) expect(result).toMatchObject({ ok: true });
    for (const id of ["", "a b", "a/b", "a?b=c", "a#b", long(101)]) for (const result of ids(id)) expect(result).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a model is a name no shell reads, starting with a letter or digit", () => {
    for (const model of ["sonnet", "claude-opus-5-5", "claude-sonnet-4-5[1m]", "us.anthropic.claude-sonnet-4-5-20250929-v1:0", "arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/abc"]) {
      expect(parseOfficeServerMessage({ ...createExpertFromSuggestion, model })).toMatchObject({ ok: true });
    }
    for (const model of ["", "-p", "--model=x", "sonnet && calc", "a b", "a&b", "a|b", 'a"b', "a%PATH%", long(201)]) {
      expect(parseOfficeServerMessage({ ...createExpertFromSuggestion, model })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("a proof has a question and an answer, each trimmed and within MAX_QUESTION_LENGTH and MAX_EXPERT_ANSWER_LENGTH", () => {
    expect(parseDataLayerMessage({ ...expertCreationSuggestion, proof: { question: " Where? ", answer: "Here.\n" } })).toMatchObject({ ok: true, message: { proof: { question: "Where?", answer: "Here." } } });
    for (const proof of [{ question: "   ", answer: "Here." }, { question: "Where?", answer: "" }, { question: long(MAX_QUESTION_LENGTH + 1), answer: "Here." }, { question: "Where?", answer: long(MAX_EXPERT_ANSWER_LENGTH + 1) }, { question: "Where?" }]) {
      expect(parseDataLayerMessage({ ...expertCreationSuggestion, proof })).toMatchObject({ ok: false, kind: "invalid" });
      expect(parseOfficeServerMessage({ ...createExpertFromSuggestion, proof })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("an expert creation suggestion's share is from 0 to 1, its tokens and corrections whole, and none of its signals below 0", () => {
    for (const share of [0, 1]) expect(parseDataLayerMessage({ ...expertCreationSuggestion, why: { ...expertCreationSuggestion.why, share } })).toMatchObject({ ok: true });
    for (const wrong of [{ share: -0.1 }, { tokens: 1.5 }, { corrections: 0.5 }, { minutes: -1 }, { tokens: undefined }]) {
      expect(parseDataLayerMessage({ ...expertCreationSuggestion, why: { ...expertCreationSuggestion.why, ...wrong } })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("an expert creation suggestion may say what was done in its area again (0.16.0): a file read again in whole counts of readings, sessions and files, or a folder's searches; one without parses, as an older runner sends it", () => {
    for (const repetition of [{ readings: 4, sessions: 3, files: 2 }, { searches: 6 }]) {
      const message = { ...expertCreationSuggestion, repetition };
      expect(parseDataLayerMessage(message)).toEqual({ ok: true, message });
    }
    for (const wrong of [{ readings: 1, sessions: 1, files: 1 }, { readings: 4, sessions: 0, files: 1 }, { readings: 4.5, sessions: 3, files: 1 }, { searches: 0 }, { readings: 4 }]) {
      expect(parseDataLayerMessage({ ...expertCreationSuggestion, repetition: wrong })).toMatchObject({ ok: false, kind: "invalid" });
    }
    expect(parseDataLayerMessage(expertCreationSuggestion)).toMatchObject({ ok: true });
  });

  test("a dismissal lasts until a time, or forever, and exactly one of the two", () => {
    const [snoozed, forever] = valid["expert-creation-suggestion-dismissals"].dismissals;
    const { until: _, ...neither } = snoozed!;
    for (const dismissal of [neither, { ...snoozed, forever: true }, { ...forever, forever: false }, { ...snoozed, until: "in a month" }]) {
      expect(parseOfficeServerMessage({ ...valid["expert-creation-suggestion-dismissals"], dismissals: [dismissal] })).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("a draft-office-wide-expert-creation-suggestion names 1 to MAX_EXPERT_CREATION_SUGGESTION_SESSIONS sessions; expert-creation-suggestion-dismissals lists 0 to MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS", () => {
    const sessions = (n: number) => Array.from({ length: n }, (_, i) => `claude-code:s${i}`);
    expect(parseOfficeServerMessage({ ...valid["draft-office-wide-expert-creation-suggestion"], sessions: sessions(MAX_EXPERT_CREATION_SUGGESTION_SESSIONS) })).toMatchObject({ ok: true });
    expect(parseOfficeServerMessage({ ...valid["draft-office-wide-expert-creation-suggestion"], sessions: sessions(MAX_EXPERT_CREATION_SUGGESTION_SESSIONS + 1) })).toMatchObject({ ok: false, kind: "invalid" });
    const dismissals = (n: number) => Array.from({ length: n }, (_, i) => ({ project: isoplan.id, folder: `packages/p${i}`, forever: true }));
    for (const n of [0, MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS]) expect(parseOfficeServerMessage({ ...valid["expert-creation-suggestion-dismissals"], dismissals: dismissals(n) })).toMatchObject({ ok: true });
    expect(parseOfficeServerMessage({ ...valid["expert-creation-suggestion-dismissals"], dismissals: dismissals(MAX_EXPERT_CREATION_SUGGESTION_DISMISSALS + 1) })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("a draft-office-wide-expert-creation-suggestion says how many sessions searched the folder, a positive whole number, within how many days, a positive number", () => {
    const draft = valid["draft-office-wide-expert-creation-suggestion"];
    expect(parseOfficeServerMessage({ ...draft, searchedBySessions: 2, searchWindowDays: 0.5 })).toMatchObject({ ok: true });
    const { searchedBySessions: _, ...noCount } = draft;
    const { searchWindowDays: __, ...noWindow } = draft;
    for (const message of [noCount, noWindow, { ...draft, searchedBySessions: 0 }, { ...draft, searchedBySessions: 2.5 }, { ...draft, searchWindowDays: 0 }, { ...draft, searchWindowDays: -1 }]) {
      expect(parseOfficeServerMessage(message)).toMatchObject({ ok: false, kind: "invalid" });
    }
  });

  test("only an expert creation suggestion whose expert was made names its expert's key, and it must", () => {
    const dismissed = { ...valid["expert-creation-suggestion-ended expired"], why: "dismissed" };
    expect(parseOfficeServerMessage({ ...dismissed, key: "pairing" })).toEqual({ ok: true, message: dismissed });
    expect(parseOfficeServerMessage({ ...valid["expert-creation-suggestion-ended made"], key: "Pairing" })).toMatchObject({ ok: false, kind: "invalid" });
  });

  test("an expert's display name is its key's words, capitalised, then Expert", () => {
    expect(expertDisplayName("pairing")).toBe("Pairing Expert");
    expect(expertDisplayName("pairing-tokens")).toBe("Pairing Tokens Expert");
    expect(expertDisplayName("adr-0004")).toBe("Adr 0004 Expert");
    expect(expertDisplayName("floor--view-")).toBe("Floor View Expert");
  });
});

describe("employee builder", () => {
  const refused = (result: ParseResult<unknown>, path: string) => {
    expect(result).toMatchObject({ ok: false, kind: "invalid" });
    expect(!result.ok && result.error).toContain(path);
  };

  test("the flag parses only as true, on a runner's hello and on the directory", () => {
    const runner = valid["runner that runs builder-made employees"];
    const directory = valid["expert-directory that takes builder-made employees"];
    for (const flag of [false, "yes", 1]) {
      refused(parseDataLayerMessage({ ...runner, employeeBuilder: flag }), "employeeBuilder");
      refused(parseOfficeServerMessage({ ...directory, employeeBuilder: flag }), "employeeBuilder");
    }
    const { employeeBuilder: _, ...released } = runner;
    expect(parseDataLayerMessage(released)).toEqual({ ok: true, message: released });
  });

  test("a flowchart job never rides in expert-definition: JobSchema refuses it", () => {
    refused(parseDataLayerMessage({ type: "expert-definition", v, definition: { ...employeeDefinition, job: builderJob } }), "definition.job");
  });

  test("an employee builder's session names its employee, and its project names no folder: local:<machine>/employee-builder/<employee>, named by the employee's key", () => {
    const hello = valid["hello of an employee builder's session"];
    refused(parseDataLayerMessage({ ...hello, project: { ...builderSessionProject, id: `local:sevengill/employee-builder/${builderSave}` } }), "project.id");
    refused(parseDataLayerMessage({ ...hello, project: { ...builderSessionProject, id: `local:sevengill/C:/Users/adam/employee-builder/${builderEmployee}` } }), "project.id");
    refused(parseDataLayerMessage({ ...hello, project: { ...builderSessionProject, name: "C:/Users/adam/builder" } }), "project.name");
    refused(parseDataLayerMessage({ ...hello, employee: "adams-outreach" }), "employee");
  });

  test("a computer's employees are each listed once, and an empty list means none run there", () => {
    expect(parseOfficeServerMessage({ ...valid["employees-on-this-computer"], employees: [] })).toMatchObject({ ok: true });
    refused(parseOfficeServerMessage({ ...valid["employees-on-this-computer"], employees: [builderEmployee, builderEmployee] }), "employees[1]");
  });

  test("a job's answer is on, with when it next runs only when on, or refused in words: exactly one of on and refused", () => {
    expect(parseDataLayerMessage({ ...jobApplied, on: false })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage(jobApplied), "on");
    refused(parseDataLayerMessage({ ...jobApplied, on: true, refused: "The disk is full." }), "on");
    refused(parseDataLayerMessage({ ...jobApplied, on: false, nextRunAt: at }), "nextRunAt");
    refused(parseDataLayerMessage({ ...jobApplied, refused: "The disk is full.", nextRunAt: at }), "nextRunAt");
  });

  test("a computer's connected tools name each tool once, with every built-in among them", () => {
    refused(parseDataLayerMessage({ type: "connected-tools", v, tools: [...connectedTools, { name: "Skill(outreach)", from: "claude-skills" }] }), `tools[${connectedTools.length}].name`);
    refused(parseDataLayerMessage({ type: "connected-tools", v, tools: connectedTools.filter((tool) => tool.name !== "WebFetch") }), "tools");
  });

  test("each default of a computer is a positive whole number", () => {
    for (const field of ["runMinutes", "dayMinutes", "runTokens", "dayTokens", "stepTries", "reviewWaitsForHours"]) {
      refused(parseDataLayerMessage({ ...valid["computer-job-defaults"], [field]: 1.5 }), field);
      refused(parseDataLayerMessage({ ...valid["computer-job-defaults"], [field]: undefined }), field);
    }
  });

  test("a computer's default tries and review wait keep to the bounds of a step's own", () => {
    expect(parseDataLayerMessage({ ...valid["computer-job-defaults"], stepTries: MAX_STEP_TRIES, reviewWaitsForHours: MAX_REVIEW_WAITS_FOR_HOURS }).ok).toBe(true);
    refused(parseDataLayerMessage({ ...valid["computer-job-defaults"], stepTries: MAX_STEP_TRIES + 1 }), "stepTries");
    refused(parseDataLayerMessage({ ...valid["computer-job-defaults"], reviewWaitsForHours: MAX_REVIEW_WAITS_FOR_HOURS + 1 }), "reviewWaitsForHours");
  });

  test("an employee-job carrying a job of the greatest length parses, and one character more is refused at the job", () => {
    const job = newFlowchartJob("Outreach");
    const length = () => JSON.stringify(job).length;
    for (let i = 0; length() < MAX_FLOWCHART_JOB_LENGTH; i++) {
      const step = newFlowchartStep("ai", `long-${i}`);
      job.steps.push(step);
      const room = MAX_FLOWCHART_JOB_LENGTH - length();
      if (room < 0) {
        job.steps.pop();
        job.whatItDoes = "x".repeat(MAX_FLOWCHART_JOB_LENGTH - length());
      } else if (step.kind === "ai") step.brief = "x".repeat(Math.min(room, MAX_STEP_BRIEF_LENGTH));
    }
    expect(length()).toBe(MAX_FLOWCHART_JOB_LENGTH);
    expect(parseOfficeServerMessage({ ...valid["employee-job"], job })).toMatchObject({ ok: true });
    refused(parseOfficeServerMessage({ ...valid["employee-job"], job: { ...job, whatItDoes: `${job.whatItDoes}x` } }), "job");
  });

  test("a run's answer is the run it started or refused: exactly one of the two, says only with a refusal, and the check's problem with cannot-run", () => {
    const started = valid["employee-run-started"];
    const { run: _, ...neither } = started;
    refused(parseDataLayerMessage(neither), "run");
    refused(parseDataLayerMessage({ ...started, refused: "not-yours" }), "run");
    refused(parseDataLayerMessage({ ...started, says: "Started." }), "says");
    refused(parseDataLayerMessage({ ...neither, refused: "cannot-run" }), "says");
    expect(parseDataLayerMessage({ ...neither, refused: "run-under-way" })).toMatchObject({ ok: true });
  });

  test("a trial run says what each AI and tool step of its job does, and names no other step", () => {
    const { "find-agencies": _, ...missing } = trialRun.stepsInTrialRun;
    refused(parseOfficeServerMessage({ ...trialRun, stepsInTrialRun: missing }), 'stepsInTrialRun["find-agencies"]');
    refused(parseOfficeServerMessage({ ...trialRun, stepsInTrialRun: { ...trialRun.stepsInTrialRun, "check-the-email": "do-it" } }), 'stepsInTrialRun["check-the-email"]');
    refused(parseOfficeServerMessage({ ...trialRun, stepsInTrialRun: { ...trialRun.stepsInTrialRun, "send-it": "do-it" } }), 'stepsInTrialRun["send-it"]');
  });

  test("a record is a save's or a trial run's, one of the two; only piece 0 has scheduledFor and started; a run due by its schedule has scheduledFor, and one that never started is piece 0 alone", () => {
    const { save: _, ...neither } = recordPiece;
    refused(parseDataLayerMessage(neither), "save");
    refused(parseDataLayerMessage({ ...recordPiece, trial: true }), "save");
    expect(parseDataLayerMessage({ ...recordPiece, n: 1, scheduledFor: undefined, started: undefined })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, n: 1, started: undefined }), "scheduledFor");
    refused(parseDataLayerMessage({ ...recordPiece, n: 1, scheduledFor: undefined }), "started");
    refused(parseDataLayerMessage({ ...recordPiece, started: undefined }), "started");
    refused(parseDataLayerMessage({ ...recordPiece, scheduledFor: undefined }), "scheduledFor");
    expect(parseDataLayerMessage({ ...recordPiece, scheduledFor: undefined, started: { at, by: "person" } })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, started: { at, by: "person" } }), "scheduledFor");
    const trial = { ...neither, trial: true, scheduledFor: undefined, started: { at, by: "person" } };
    expect(parseDataLayerMessage(trial)).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...trial, scheduledFor: at }), "scheduledFor");
    const missed = valid["employee-run-record of a missed run"];
    refused(parseDataLayerMessage({ ...missed, scheduledFor: undefined }), "scheduledFor");
    refused(parseDataLayerMessage({ ...missed, started: { at, by: "schedule" } }), "started");
    refused(parseDataLayerMessage({ ...missed, steps: [recordLine] }), "steps");
    refused(parseDataLayerMessage({ ...missed, n: 1, scheduledFor: undefined }), "n");
  });

  test("only a stopped run names a limit", () => {
    expect(parseDataLayerMessage({ ...recordPiece, ended: { at: later, how: "stopped", limit: "run-tokens" } })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, ended: { at: later, how: "ran", limit: "run-tokens" } }), "ended.limit");
  });

  test("a line has endedAt unless it waits, and no way out while it waits or when a restart cut it short", () => {
    const { endedAt: _, wayOut: __, ...open } = recordLine;
    refused(parseDataLayerMessage({ ...recordPiece, steps: [open] }), "steps[0].endedAt");
    expect(parseDataLayerMessage({ ...recordPiece, steps: [{ ...open, waits: true }] })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, steps: [{ ...recordLine, waits: true }] }), "steps[0].endedAt");
    refused(parseDataLayerMessage({ ...recordPiece, steps: [{ ...open, waits: true, wayOut: "approve" }] }), "steps[0].wayOut");
    refused(parseDataLayerMessage({ ...recordPiece, steps: [{ ...recordLine, cutShortByARestart: true }] }), "steps[0].wayOut");
    expect(parseDataLayerMessage({ ...recordPiece, steps: [{ ...open, endedAt: later, cutShortByARestart: true }] })).toMatchObject({ ok: true });
  });

  test("a line and what waits name every for each around them, however deep the check lets a job nest them", () => {
    const of = Array.from({ length: 20 }, (_, i) => ({ forEach: `for-each-${i}`, n: 0 }));
    expect(parseDataLayerMessage({ ...recordPiece, steps: [{ ...recordLine, of }] })).toMatchObject({ ok: true });
    expect(parseDataLayerMessage({ ...reviewWaiting, of })).toMatchObject({ ok: true });
  });

  test("a record's value is cut to MAX_RUN_RECORD_VALUE_LENGTH characters of JSON, and a piece is at most MAX_RUN_RECORD_PIECE_LENGTH", () => {
    const value = (length: number) => ({ name: "Email", value: "x".repeat(length - 2) });
    expect(parseDataLayerMessage({ ...recordPiece, steps: [{ ...recordLine, gaveOut: [value(MAX_RUN_RECORD_VALUE_LENGTH)] }] })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, steps: [{ ...recordLine, gaveOut: [value(MAX_RUN_RECORD_VALUE_LENGTH + 1)] }] }), "steps[0].gaveOut[0].value");
    const fullLine = { ...recordLine, tookIn: Array.from({ length: 60 }, () => value(MAX_RUN_RECORD_VALUE_LENGTH)) };
    const lines = Math.ceil(MAX_RUN_RECORD_PIECE_LENGTH / JSON.stringify(fullLine).length);
    expect(parseDataLayerMessage({ ...recordPiece, steps: Array(lines - 1).fill(fullLine) })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...recordPiece, steps: Array(lines).fill(fullLine) }), `${MAX_RUN_RECORD_PIECE_LENGTH} characters`);
  });

  test("what waits is a save's or a trial run's, lets change only what it shows, each once, offers only its own answers, and shows values that fit", () => {
    const { save: _, ...neither } = reviewWaiting;
    refused(parseDataLayerMessage(neither), "save");
    expect(parseDataLayerMessage({ ...neither, trial: true })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...reviewWaiting, canChange: ["email", "subject"] }), "canChange[1]");
    refused(parseDataLayerMessage({ ...reviewWaiting, shows: [...reviewWaiting.shows, reviewWaiting.shows[0]] }), "shows[2].variable");
    refused(parseDataLayerMessage({ ...reviewWaiting, waysOut: [...reviewWaiting.waysOut, { id: "no-answer", label: "No answer" }] }), "waysOut[2].id");
    refused(parseDataLayerMessage({ ...reviewWaiting, waysOut: [] }), "waysOut");
    refused(parseDataLayerMessage({ ...reviewWaiting, shows: [reviewWaiting.shows[0], { ...reviewWaiting.shows[1], value: "Medium" }] }), "shows[1].value");
    refused(parseDataLayerMessage({ ...reviewWaiting, shows: [{ ...reviewWaiting.shows[0], options: ["A"] }, reviewWaiting.shows[1]] }), "shows[0].options");
  });

  test("what waits arrives whole: a message past MAX_RUN_MESSAGE_LENGTH is refused", () => {
    const longestList = Array.from({ length: MAX_LIST_ITEMS }, () => "x".repeat(MAX_LIST_ITEM_LENGTH));
    const shows = Array.from({ length: Math.ceil(MAX_RUN_MESSAGE_LENGTH / (MAX_LIST_ITEMS * MAX_LIST_ITEM_LENGTH)) + 1 }, (_, i) => ({ variable: `v-${i}`, name: `V ${i}`, type: "list", value: longestList }));
    refused(parseDataLayerMessage({ ...reviewWaiting, shows, canChange: [] }), `${MAX_RUN_MESSAGE_LENGTH} characters`);
  });

  test("an owner's answer is one of the step's own, never no-answer; its applied answer says why exactly with does-not-fit", () => {
    refused(parseOfficeServerMessage({ ...valid["employee-review-answered"], wayOut: "no-answer" }), "wayOut");
    const applied = { type: "employee-review-answer-applied", v, id: builderAsk, employee: builderEmployee };
    expect(parseDataLayerMessage(applied)).toMatchObject({ ok: true });
    expect(parseDataLayerMessage({ ...applied, tooLate: true })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...applied, refused: "does-not-fit" }), "says");
    refused(parseDataLayerMessage({ ...applied, refused: "unknown", says: "Gone." }), "says");
    refused(parseDataLayerMessage({ ...applied, tooLate: true, refused: "unknown" }), "tooLate");
  });

  test("a storage request names a key or what a step learned, one of the two, each with the ops and fields that belong to it", () => {
    const byKey = { ...storageRequest, key: "contacted/northgate-studio" };
    for (const ok of [
      { ...byKey, op: "get" },
      { ...byKey, op: "remove" },
      { ...byKey, op: "add", value: 1, keptForDays: 30 },
      { ...byKey, op: "get", trial: true },
      { ...storageRequest, op: "get", learnedBy: "write-the-email" },
    ]) {
      expect(parseDataLayerMessage(ok)).toMatchObject({ ok: true });
    }
    refused(parseDataLayerMessage({ ...storageRequest, op: "get" }), "key");
    refused(parseDataLayerMessage({ ...byKey, op: "get", learnedBy: "write-the-email" }), "key");
    refused(parseDataLayerMessage({ ...byKey, op: "set" }), "value");
    refused(parseDataLayerMessage({ ...byKey, op: "add", value: "1" }), "value");
    refused(parseDataLayerMessage({ ...byKey, op: "get", value: 1 }), "value");
    refused(parseDataLayerMessage({ ...byKey, op: "remove", keptForDays: 30 }), "keptForDays");
    refused(parseDataLayerMessage({ ...byKey, op: "set", value: 1, trial: true }), "op");
    refused(parseDataLayerMessage({ ...byKey, op: "set", value: 1, learned }), "learned");
    refused(parseDataLayerMessage({ ...byKey, op: "set", value: 1, ifRevision: 0 }), "ifRevision");
    const byStep = { ...storageRequest, learnedBy: "write-the-email" };
    refused(parseDataLayerMessage({ ...byStep, op: "set", learned }), "ifRevision");
    refused(parseDataLayerMessage({ ...byStep, op: "set", ifRevision: 0 }), "learned");
    refused(parseDataLayerMessage({ ...byStep, op: "add", value: 1 }), "op");
    refused(parseDataLayerMessage({ ...byStep, op: "get", ifRevision: 0 }), "ifRevision");
    refused(parseDataLayerMessage({ ...byStep, op: "set", learned, ifRevision: 0, value: 1 }), "value");
  });

  test("a storage key is at most MAX_STORAGE_KEY_LENGTH characters", () => {
    const get = { ...storageRequest, op: "get" };
    expect(parseDataLayerMessage({ ...get, key: "k".repeat(MAX_STORAGE_KEY_LENGTH) })).toMatchObject({ ok: true });
    refused(parseDataLayerMessage({ ...get, key: "k".repeat(MAX_STORAGE_KEY_LENGTH + 1) }), "key");
  });

  test("a storage answer's refusal carries nothing else, and what a step learned comes with its revision", () => {
    refused(parseOfficeServerMessage({ ...valid["employee-storage-answer refused"], revision: 4 }), "revision");
    expect(parseOfficeServerMessage({ type: "employee-storage-answer", v, id: builderAsk, found: true, learned, revision: 4 })).toMatchObject({ ok: true });
  });

  test("a builder's session started or was refused in words: exactly one of the two", () => {
    const { session: _, ...neither } = valid["employee-builder-session-started"];
    refused(parseDataLayerMessage(neither), "session");
    refused(parseDataLayerMessage({ ...neither, session: driving, refused: "Claude Code isn't signed in on this computer." }), "session");
    expect(parseDataLayerMessage({ ...neither, refused: "Claude Code isn't signed in on this computer." })).toMatchObject({ ok: true });
  });

  test("every builder ask names its employee, but list-employees, make-employee and list-job-templates", () => {
    const asks = [
      { tool: "list-employees" },
      { tool: "make-employee", name: "Outreach", office: "studio" },
      { tool: "list-job-templates" },
      { tool: "start-from-job-template", rev: 0, template: "outreach" },
      { tool: "read-job" },
      { tool: "change-job", rev: 3, operation: renameSection },
      { tool: "check-job" },
      { tool: "list-tools" },
      { tool: "save", over: builderSave },
      { tool: "set-on", on: true },
      { tool: "start-trial-run", firstOfEachList: 2, stepsInTrialRun: { "find-agencies": "only-show" } },
      { tool: "run-now" },
      { tool: "read-run-record", run: builderRun, n: 1 },
      { tool: "say-stage", stages: [{ stage: "Tools", state: "settled" }, { stage: "Rules", state: "on", says: "Which towns does it write to?" }] },
    ];
    const { employee: _, ...aboutNoEmployee } = builderRequest;
    for (const ask of asks) {
      expect(parseDataLayerMessage({ ...builderRequest, ask })).toEqual({ ok: true, message: { ...builderRequest, ask } });
      if (["list-employees", "make-employee", "list-job-templates"].includes(ask.tool)) expect(parseDataLayerMessage({ ...aboutNoEmployee, ask })).toMatchObject({ ok: true });
      else refused(parseDataLayerMessage({ ...aboutNoEmployee, ask }), "employee");
    }
  });

  test("a builder's answer is the tool's answer or a refusal, one of the two; a refusal carries rev exactly when stale, the latest save exactly when saved-since, and problems only when cannot-run", () => {
    const answers = [
      { tool: "list-employees", employees: [{ employee: builderEmployee, key: "adams-outreach", name: "Outreach", office: { id: "studio", name: "Studio" }, on: true }], offices: [{ id: "studio", name: "Studio" }] },
      { tool: "make-employee", employee: builderEmployee, key: "adams-outreach", rev: 0 },
      { tool: "list-job-templates", templates: [{ template: "outreach", name: "Outreach", whatItDoes: "Finds agencies and drafts a first email to each." }] },
      { tool: "start-from-job-template", rev: 1, stages: [{ stage: "Tools", mustSettle: "Where companies are kept.", howToHelp: "Ask which CRM they use.", fills: [{ step: "find-agencies", field: "tool" }] }], problems: [jobProblem] },
      { tool: "change-job", rev: 4, changed: ["find-agencies"], problems: [] },
      { tool: "check-job", problems: [jobProblem] },
      { tool: "list-tools", tools: connectedTools },
      { tool: "save", save: builderSave },
      { tool: "set-on", on: false },
      { tool: "start-trial-run", run: builderRun },
      { tool: "run-now", run: builderRun },
      { tool: "say-stage" },
    ];
    for (const answer of answers) expect(parseOfficeServerMessage({ ...builderAnswer, answer })).toEqual({ ok: true, message: { ...builderAnswer, answer } });
    refused(parseOfficeServerMessage(builderAnswer), "answer");
    refused(parseOfficeServerMessage({ ...valid["employee-builder-answer refused"], answer: answers[0] }), "answer");
    const refusal = (reason: string, more: object = {}) => ({ ...builderAnswer, refused: { reason, says: "Not now.", ...more } });
    expect(parseOfficeServerMessage(refusal("stale", { rev: 5 }))).toMatchObject({ ok: true });
    refused(parseOfficeServerMessage(refusal("stale")), "refused.rev");
    refused(parseOfficeServerMessage(refusal("cannot", { rev: 5 })), "refused.rev");
    refused(parseOfficeServerMessage(refusal("saved-since")), "refused.latest");
    refused(parseOfficeServerMessage(refusal("not-yours", { latest: latestSave })), "refused.latest");
    expect(parseOfficeServerMessage(refusal("cannot-run", { problems: [jobProblem] }))).toMatchObject({ ok: true });
    refused(parseOfficeServerMessage(refusal("cannot", { problems: [jobProblem] })), "refused.problems");
  });

  test("a read-run-record answer shows admins no why: one put in run.ended is dropped, only ownerOnly carries it, and one piece's lines fit", () => {
    const run = { run: builderRun, scheduledFor: at, started: { at, by: "schedule" }, ended: { at: later, how: "failed", nextRunAt: "2026-10-21T09:00:00.000Z" } };
    const ownerOnly = { save: builderSave, why: "Attio didn't answer.", n: 0, steps: [recordLine] };
    const answer = { ...builderAnswer, answer: { tool: "read-run-record", run, ownerOnly } };
    expect(parseOfficeServerMessage(answer)).toEqual({ ok: true, message: answer });
    const withWhy = { ...answer, answer: { tool: "read-run-record", run: { ...run, ended: { ...run.ended, why: "Attio didn't answer." } } } };
    expect(parseOfficeServerMessage(withWhy)).toEqual({ ok: true, message: { ...answer, answer: { tool: "read-run-record", run } } });
    const value = { name: "Email", value: "x".repeat(MAX_RUN_RECORD_VALUE_LENGTH - 2) };
    const fullLine = { ...recordLine, tookIn: Array(60).fill(value) };
    const steps = Array(Math.ceil(MAX_RUN_RECORD_PIECE_LENGTH / JSON.stringify(fullLine).length) - 1).fill(fullLine);
    expect(parseDataLayerMessage({ ...recordPiece, steps })).toMatchObject({ ok: true });
    expect(JSON.stringify(steps).length).toBeGreaterThan(MAX_RUN_RECORD_PIECE_LENGTH * 0.7);
    expect(parseOfficeServerMessage({ ...answer, answer: { tool: "read-run-record", run, ownerOnly: { ...ownerOnly, steps, more: true } } })).toMatchObject({ ok: true });
  });
});
