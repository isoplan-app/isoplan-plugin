# Probe: does a fork return values checked against a schema? (isoplan-app#428)

Tested 4 Dec 2026 with real Claude Code 2.1.336 against a stand-in Messages API, on isoplan-plugin d53551b. It follows the earlier research for isoplan-app#414 (`docs/research/employee-builder-named-values.md` on isoplan-app's `research/employee-builder-named-values` branch), which was read from documentation on 2.1.335.

**Answers**

1. **On a fork: yes.** A fork given `--json-schema` returns the values once, in `structured_output` on its `result` event.
2. **With the plugin's flags: yes.** `StructuredOutput` is offered and its call runs with the plugin's `--tools`, `--allowedTools` and `--permission-mode dontAsk` unchanged.
3. **With the trunk's cache: the schema changes the request before the cached prefix.** It adds one tool to the `tools` array, which comes before `system` and every message. Nothing else differs. So a fork with a schema would not read its trunk from the prompt cache. This is inferred from the request's shape and the API's documentation; no real cache read was observed.

**What the build should use:** the fallback, a tool of Isoplan's own with one fixed definition, with the Isoplan app checking the values and asking again. `--json-schema` as is works, and costs the trunk's cache on every fork that has a schema. See [What the build should use](#what-the-build-should-use).

## How it was run

- **The probe:** `packages/mod/src/runner/employee-fork-schema.probe.e2e.test.ts`, built as `employee-run.e2e.test.ts` is. Run it with `npx vitest run src/runner/employee-fork-schema.probe.e2e.test.ts` in `packages/mod`; `PROBE_OUT=<file>` names where it writes every request and event as JSON. It asserts what is written here, so a run on a later Claude Code says what changed.
- **Versions:** Claude Code 2.1.336 (`claude.exe`, Windows 11), Node 24.14.0. Model `sonnet`, sent as `claude-sonnet-5-5`.
- **No tokens, no login, no window:** `ANTHROPIC_BASE_URL` at a stand-in on 127.0.0.1, a dummy key, an empty `CLAUDE_CONFIG_DIR`, the environment of `employee.ts`'s `runClaude`.
- **The command lines are the plugin's own** (`employeeTrunkArgs`, `employeeForkArgs`), with Isoplan's two tools served by `createEmployeeTools`. A fork with a schema, the schema being the only addition:

  ```
  claude -p --resume <trunk> --fork-session --no-session-persistence --resume-session-at <uuid>
    --model sonnet --tools Read,Grep,Glob
    --disallowedTools Bash,PowerShell,Edit,Write,NotebookEdit,WebFetch,WebSearch,Agent
    --setting-sources "" --settings {"disableAllHooks":true} --mcp-config <its config> --strict-mcp-config
    --allowedTools mcp__isoplan__ask_expert,mcp__isoplan__leave_draft,Read,Grep,Glob
    --permission-mode dontAsk --autocompact 1000000
    --input-format stream-json --output-format stream-json --verbose
    --json-schema <schema>
  ```

- **The schema,** a made-up decision:

  ```json
  {"type":"object","properties":{"decision":{"type":"string","enum":["approve","reject","escalate"]},"reason":{"type":"string"},"amount":{"type":"number"}},"required":["decision","reason"],"additionalProperties":false}
  ```

- **The stand-in model is scripted.** It shows what Claude Code does with a `StructuredOutput` call, not how reliably a real model makes one.

## 1. On a fork

Each case is one fork of the same trunk, at the same uuid.

| The stand-in model | Requests | The `result` event |
|---|---|---|
| calls `StructuredOutput` with values that match | 1 | `subtype: "success"`, `is_error: false`, `structured_output` holds the values |
| calls it with values that don't match, then with ones that do | 2 | the same |
| calls `mcp__isoplan__leave_draft`, then `StructuredOutput` | 2 | the same; the draft was left |
| calls it with values that don't match, every time | 5 | `subtype: "error_max_structured_output_retries"`, `is_error: true`, no `structured_output` |
| answers in text and never calls it | 2 | `subtype: "success"`, `is_error: false`, `result: "done"`, no `structured_output` |

- **The values:**

  ```json
  {"type":"result","subtype":"success","is_error":false,"num_turns":2,"stop_reason":"tool_use",
   "result":"{\"decision\":\"approve\",\"reason\":\"The invoice matches the order.\",\"amount\":120.5}",
   "structured_output":{"decision":"approve","reason":"The invoice matches the order.","amount":120.5},
   "permission_denials":[],"terminal_reason":"completed"}
  ```

- **An accepted call ends the turn.** Claude Code answers it "Structured output provided successfully" and sends no further request.
- **A call that doesn't match** is answered with an error result, sent back to the model:

  ```json
  {"type":"tool_result","is_error":true,"content":"Output does not match required schema: root: must have required property 'reason', /decision: must be equal to one of the allowed values: [\"approve\",\"reject\",\"escalate\"], /amount: must be number"}
  ```

- **After the fifth call that doesn't match:** `"errors":["Failed to provide valid structured output after 5 attempts — last StructuredOutput error: …"]`, `terminal_reason: "structured_output_retry_exhausted"`.
- **A model that never calls it is told once to.** Claude Code adds a user message, `[structured-output-enforce] You MUST call the StructuredOutput tool to complete this request. Call this tool now.` When the model answers in text again, the run ends `success` with no `structured_output`. So a missing `structured_output` is the only sign, as the earlier research said.
- **`result` holds the values as JSON text** when there are values, and the model's words when there are none. It can't tell the two apart; `structured_output` can.

## 2. With the plugin's flags

- **Offered without being named.** The init event of a fork with a schema lists `Glob, Grep, Read, StructuredOutput, mcp__isoplan__ask_expert, mcp__isoplan__leave_draft`. Without a schema it lists the same less `StructuredOutput`. `--tools` was `Read,Grep,Glob` both times.
- **Not denied.** `--allowedTools` didn't name it, the mode was `dontAsk`, and the call ran: `permission_denials: []`.
- **Isoplan's own tools still work beside it** (the `leave_draft` case above).

## 3. With the trunk's cache

The first request of a fork without a schema, and of one with it, compared part by part:

| Part of the request | With the schema |
|---|---|
| `tools` | One more: `StructuredOutput`, the fourth of seven, after the built-ins and before Isoplan's. The other six are byte for byte the same. |
| `system` | The same, byte for byte. |
| `messages` before the fork's own turn | The same, byte for byte. |
| `cache_control` | In the same three places: `system[1]`, `system[2]`, and the last message. None in `tools`. |
| Everything else (`model`, `thinking`, `output_config`, `context_management`, the `anthropic-beta` header) | The same, but for the session id. |

- **The tool as sent:**

  ```json
  {"name":"StructuredOutput","description":"Use this tool to return your final response in the requested structured format. You MUST call this tool exactly once at the end of your response to provide the structured output.","input_schema":{ the schema given, unchanged }}
  ```

- **`tools` in order:** without, `Glob, Grep, Read, mcp__isoplan__ask_expert, DeferredToolPlaceholder, mcp__isoplan__leave_draft`; with, `Glob, Grep, Read, StructuredOutput, mcp__isoplan__ask_expert, DeferredToolPlaceholder, mcp__isoplan__leave_draft`. The trunk's and the schema-less fork's `tools` are byte for byte the same.
- **Why that is before the cached prefix.** The API hashes a request as `tools`, then `system`, then `messages`, and "Modifying tool definitions" invalidates the "Entire cache (tools, system, messages)" (https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching#what-invalidates-your-cache). "The `tools` array sits even earlier in the hashed request prefix than the top-level `system` field, so editing it invalidates the prompt cache for the entire conversation" (https://platform.claude.com/docs/en/build-with-claude/mid-conversation-system-messages#mid-conversation-tool-changes). Every breakpoint in the request sits after `tools`, so each one's prefix holds the changed `tools`.
- **What follows, inferred:** a fork with a schema reads none of its trunk from the cache and is billed for it as new input. Forks given the same schema sent byte-identical `tools` (seen), so one could read what another wrote; forks with different schemas could not.
- **What would confirm it:** one fork with and one without `--json-schema` against the real API, comparing `cache_read_input_tokens`. Not run: the probe uses no real key.

### Ways round it that were tried

- **The same schema on the trunk too.** A trunk started with `--json-schema`, and a fork of it with the same schema, send byte-identical `tools` and `system`, and the fork's values come back. But every trunk turn in which the model doesn't call `StructuredOutput` gets the `[structured-output-enforce]` message, which stays in the trunk and is sent by every fork. And one schema would have to serve every step of the job.
- **A setting that moves the tool out of `tools`.** None found. The 2.1.336 binary names two variables for structured output, `MAX_STRUCTURED_OUTPUT_RETRIES` and `CLAUDE_CODE_DISABLE_STRUCTURED_OUTPUTS`. The API can add a tool part-way through a conversation without touching `tools` (https://platform.claude.com/docs/en/build-with-claude/mid-conversation-system-messages), and Claude Code sends that feature's beta header, but it declares `StructuredOutput` in `tools`.

## The plugin's two known gaps

- **`converse`'s `onlyUse` guard got in the way, as expected.** With the list the plugin gives a run today, the fork failed with `it used StructuredOutput, which it may not use here` and its process was ended, though Claude Code had accepted the values. The probe adds `StructuredOutput` to the list for the other cases.
- **`converse` keeps only a result's text.** The probe reads the process's output with a second listener to see `structured_output`. `converse` already fails a run whose result is `error_max_structured_output_retries`, since its subtype isn't `success`.

## What the build should use

**The fallback: a tool of Isoplan's own, the same bytes for every process of a job, with the Isoplan app checking the values and asking again.**

- **Why not `--json-schema` as is.** It works, and Claude Code does the checking, the five attempts and the reminder. But the schema is the tool's definition, so each step's fork sends `tools` its trunk never sent. That breaks the rule the plugin is built on, that every process of one job is given the same tools so a fork reads its trunk from the cache (`employee-claude.ts`, header).
- **What the fallback keeps.** A fixed tool, such as one taking an object of named values, leaves `tools` unchanged. Each process already has its own handlers (`tools.open`), so the step's schema can live in the handler and never reach the request.
- **What the Isoplan app then has to do itself,** each of which Claude Code was seen doing here:
  - answer a call that doesn't match with an error naming what is wrong, so the model calls again;
  - stop after a set number of attempts and fail the step;
  - notice a run that ended without a call, and ask again or fail the step;
  - refuse a second call once values are in.
- **If the cache is judged not to matter for these runs,** `--json-schema` as is needs two small changes: `StructuredOutput` on `onlyUse`, and `converse` keeping `structured_output` and treating a missing one as a failure.

## Not tested

- **A real cache read or miss.** No tokens were spent.
- **A real model's behaviour:** how often it calls `StructuredOutput` unprompted, or complies after the reminder.
- **Mac.** The probe ran on Windows only.
