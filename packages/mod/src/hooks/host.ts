// The part of Claude Code's mod API this hooks module uses, typed by hand. The full declaration
// (`claude-code`) is written per Claude Code build into a temp folder, so it can't be a build
// input here; each member below matches that file as of Claude Code 2.1.303.

export interface ToolCallInput {
  tool: string;
  tool_use_id: string;
  /** The subagent's id; absent on the main loop. */
  agentId?: string;
  /** The tool's own arguments, beside these. */
  [argument: string]: unknown;
}

/** `{ deny }`, or the tool's result, possibly an error, with notes the model reads after it. */
export interface ToolCallResult {
  deny?: string;
  isError?: true;
  context?: readonly string[];
  [key: string]: unknown;
}

export interface SessionStartInput {
  cwd: string;
}

export type ModelCompleteResult = { isAnswered: true; text: string } | { isAnswered: false; reason: string };

export interface Host {
  plugin: {
    /** The plugin's directory (the one holding .claude-plugin/plugin.json), absolute. */
    root: string;
  };
  session: {
    id(): Promise<string>;
    cwd(): Promise<string>;
    /** The status line's figures; `context.window` is its `context_window_size`. Not in every Claude Code build: call it inside a try. */
    usage?(): Promise<{ context: { window: number } }>;
    /** The transcript's newest `last` user and assistant messages (no notices, no hook output), before a reload or a resume too. Not in every Claude Code build: call it inside a try. */
    messages?(args: { last: number }): Promise<{ role: string; text: string }[] | { deny: string }>;
    /**
     * Puts a note of this plugin's in the main conversation: it starts no turn, and the model reads it with the
     * next request, the running turn's or the next prompt's, marked as the plugin's and not the person's. `deny`:
     * another plugin refused it. Not in every Claude Code build (2.1.358 has it): call it inside a try.
     * `system`: a row for the person alone, which the terminal has this plugin's hook on its name draw, with
     * `data`; other surfaces show its text.
     */
    append?(input: { message: { type: "user"; content: { type: "text"; text: string }[] } | { type: "system"; name: `isoplan.${string}`; content: { type: "text"; text: string }[]; data: object } }): Promise<{ deny?: string }>;
    /** The engine's version (`2.1.312`) and the release it is built from (`2.1.312-dev` for a development build). Not in every Claude Code build: call it inside a try. */
    version?(): Promise<{ version: string; base?: string }>;
    /** Every surface the session is on: `terminal` first, then the remote ones. Not in every Claude Code build: call it inside a try. */
    surfaces?(): Promise<readonly string[]>;
  };
  /** Not in every Claude Code build (2.1.312 has it): call it inside a try, never read it as a value. */
  prompt?: {
    /**
     * Submits a prompt the model reads as a user turn of its own, once the session is idle; it
     * resolves once the prompt entered, or `{ drop }` when it didn't. `asUser`: read bare, as the
     * person's own words, though the transcript still names the plugin. The prompt box is untouched.
     */
    submit?(input: { text: string; asUser?: true }): Promise<{ drop?: string }>;
  };
  /** Not in every Claude Code build: call it inside a try, never read it as a value. */
  command?: {
    /** Runs `/<command> <args>` as if the person typed it, once the session is idle; resolves once it is queued, rejects (unknown name, a Stop) with why. */
    run?(input: { command: string; args?: string }): Promise<{ text?: string }>;
  };
  /** Not in every Claude Code build: call it inside a try, never read it as a value. */
  turn?: {
    /** Ends the main loop's running turn, closing any dialog in it; rejects, naming the running turn's id, when `turnId` isn't it. */
    abort?(input: { turnId: string }): Promise<void>;
  };
  process: {
    /** Streams a child's output; the loop is the child's life: `return()` or the module's unload ends it. */
    spawn(request: { argv: readonly string[]; cwd?: string }): AsyncGenerator<{ stream: "stdout" | "stderr"; text: string }, { code: number | null; signal: string | null }>;
    /** Runs a command by argv (no shell) and resolves once it exits; the timeout is 30 s unless given, ten minutes at most. */
    run(argv: readonly string[], init?: { cwd?: string; stdin?: string; timeoutMs?: number }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
  };
  agent: {
    /** The session's agents, each with its id (a loop's `agentId`) and status. */
    list(): Promise<{ id: string; status: string }[]>;
  };
  tool: {
    /** Declares a tool the model can call, as `mcp__<plugin>__<name>`, served by a `tool.call` hook on that name. */
    register(tool: { name: string; description: string; inputSchema?: Record<string, unknown>; isDeferred?: boolean }): Promise<{ tool: string }>;
  };
  model: {
    complete(request: { model: string; prompt: string; system?: string; maxTokens?: number }): Promise<ModelCompleteResult>;
  };
  fs: {
    /** Reads a file's text. Not in every Claude Code build: call it inside a try. */
    read?(path: string): Promise<string>;
    write(path: string, text: string): Promise<void>;
    /** Not in every Claude Code build: check before calling. */
    exists?(path: string): Promise<boolean>;
  };
  ui: {
    /** This plugin's one status line under the prompt; undefined clears it. */
    status(text: string | undefined): void;
    log(text: string, options?: { to?: "transcript" | "debug" }): void;
    /** Asks for the render hooks' drawings again. Not in every Claude Code build: call it inside a try, never read it as a value. */
    invalidate?(event: "ui.render"): void;
    /** The surface's element constructors, for a render hook's `e`. */
    resolve(e: RenderInput): Elements;
  };
  /** Not in every Claude Code build: call it inside a try, never read it as a value. */
  config?: {
    /** The rows of the `/config` menu, each with its current value: the built-in `theme` among them. */
    list?(): Promise<{ key: string; value: unknown }[]>;
  };
  /** Not in every Claude Code build: call it inside a try, never read it as a value. */
  env?: {
    /** A variable of Claude Code's environment, by a name written out; undefined when unset. */
    get?(name: string): Promise<string | undefined>;
  };
  clock: {
    now(): Promise<number>;
    sleep(ms: number): Promise<void>;
    after(ms: number, fn: () => void): { cancel(): void };
  };
}

/** The band above the prompt's input (`AbovePrompt`), a tool call's row (`ToolUse`), the result under it (`ToolResult`), the status line under the prompt (`StatusLine`, on the terminal alone) or a row this plugin put in the conversation, by the last part of its name, as much of each as this module reads. */
export interface RenderInput {
  surface: string;
  component: string;
  props: { hasSurvey?: boolean; isWorking?: boolean; maxRows?: number; tool?: string; input?: unknown; isErrored?: boolean; isExpanded?: boolean; data?: unknown };
  /** What the surface measured; `isFullscreen` false on the terminal's main screen, where a click never reaches a Button. */
  viewport?: { isFullscreen?: boolean };
}

/** A drawn element: plain data the engine checks. */
export type RenderNode = unknown;

/** The elements the band draws with, from `$.ui.resolve(e)`: each a constructor from props, children among them. */
export interface Elements {
  /** `borderStyle`: `round` draws a border with round corners, in `borderColor` (a hex colour here). */
  Box(props: { key?: string; flexDirection?: "row" | "column"; borderStyle?: "round"; borderColor?: string; backgroundColor?: string; paddingX?: number; flexShrink?: number; flexWrap?: "wrap"; children?: RenderNode[] }): RenderNode;
  /** `wrap`: `truncate-end` keeps a line too wide for its Box on one row, cut with an ellipsis. */
  Text(props: { color?: string; dimColor?: boolean; bold?: boolean; wrap?: "wrap" | "truncate-end"; children?: RenderNode[] }): RenderNode;
  /** `plain`: drawn without chrome, its label (or children) alone. A click presses it where the surface reports clicks. */
  Button(props: { key: string; label: string; variant?: "primary" | "secondary"; plain?: true; dimColor?: boolean; children?: RenderNode[]; onPress(): void }): RenderNode;
  Link(props: { href: string; label?: string }): RenderNode;
}

/** An edit of the main prompt box by its person: the draft before it, and the splice (`start` to `end` replaced by `inputText`). Not in every Claude Code build. */
export interface PromptEditInput {
  text: string;
  cursor: number;
  start: number;
  end: number;
  inputText: string;
}

/** The box as a prompt.edit hook leaves it, in place of the edit: its text and caret. */
export type PromptEditResult = { text: string; cursor: number } | unknown;

/** A key pressed at the prompt, in a pane or in the band, before anything handles it (terminal only). Not in every Claude Code build. */
export interface UiKeyInput {
  /** A special key's name (`up`, `left`, `return`, `escape`…) or the character typed. */
  key: string;
  ctrl?: true;
  meta?: true;
  component: string;
}

/** A row of the `/config` menu being changed (`theme` for the theme), to `value`. */
export interface ConfigSetInput {
  key: string;
  value: unknown;
}

export interface SessionEndInput {
  reason: string;
  sessionId: string;
}

/** A model turn starting: the main loop's, or a subagent's run (`agentId`). Not in every Claude Code build. */
export interface TurnStartInput {
  turnId: string;
  /** What the turn starts from: a prompt, one a plugin submitted inside Claude Code's frame for it; none for one that goes on by itself. */
  text?: string;
  agentId?: string;
}

/** A model turn ending, however it ended: the main loop's, or a subagent's run (`agentId`). Not in every Claude Code build. */
export interface TurnCompleteInput {
  turnId: string;
  /** Why it ended: `answer` alone is a turn that ran to its end (`aborted`, `refusal`, `error`). */
  reason?: string;
  agentId?: string;
}

/** A slash command about to run, as the person typed it (`isoplan:settings`, the plugin's name before it). Not in every Claude Code build. */
export interface CommandRunInput {
  command: string;
  args: string;
  /** Where the run came from: a plugin's `$.command.run` names the plugin. */
  origin?: PromptOrigin;
}

/** Where a prompt or a command came from: `composer` its person's own Enter, `bridge` a remote client's, `sdk` the program that runs the session, as the runner does. */
export interface PromptOrigin {
  kind: string;
  name?: string;
  asUser?: true;
}

/** A prompt submitted, before its turn starts; never this plugin's own. Typed while a turn runs, it has that turn's id. Not in every Claude Code build. */
export interface PromptSubmitInput {
  text: string;
  /** The slash command it runs. */
  command?: unknown;
  /** What the model reads beside it and its person never sees. */
  context?: readonly string[];
  turnId?: string;
  origin?: PromptOrigin;
}

/** The prompt that entered, or `{ drop }` when it didn't. */
export type PromptSubmitResult = { drop?: string } & Record<string, unknown>;

/** A command's output: a hook that answers without `next` runs no command, and its `text` shows as the output; `isTextDisplayOnly` keeps it from the model. */
export interface CommandRunResult {
  text?: string;
  isTextDisplayOnly?: true;
}

/** What a hook hands its event on with; `called` once it has. */
type Next<E, R> = ((e: E) => Promise<R>) & { called?: boolean };
type Hook<E, R> = ($: Host, e: E, next: Next<E, R>) => R | Promise<R>;

interface Registration<E, R> {
  /** Answers in the hook's place when it throws. */
  catch(handler: Hook<E, R>): void;
}

export interface On {
  (event: "session.start", hook: Hook<SessionStartInput, unknown>): Registration<SessionStartInput, unknown>;
  (event: "session.end", hook: Hook<SessionEndInput, unknown>): Registration<SessionEndInput, unknown>;
  (event: "tool.call", hook: Hook<ToolCallInput, ToolCallResult>): Registration<ToolCallInput, ToolCallResult>;
  /** A hook on `{ tool }` alone hears those tools' calls. Claude Code takes one registration on tool.call without a matcher, and refuses to load a module with two. */
  (event: "tool.call", matcher: { tool: readonly string[] }, hook: Hook<ToolCallInput, ToolCallResult>): Registration<ToolCallInput, ToolCallResult>;
  (event: "turn.start", hook: Hook<TurnStartInput, unknown>): Registration<TurnStartInput, unknown>;
  (event: "turn.complete", hook: Hook<TurnCompleteInput, unknown>): Registration<TurnCompleteInput, unknown>;
  (event: "prompt.submit", hook: Hook<PromptSubmitInput, PromptSubmitResult>): Registration<PromptSubmitInput, PromptSubmitResult>;
  (event: "config.set", hook: Hook<ConfigSetInput, unknown>): Registration<ConfigSetInput, unknown>;
  (event: "prompt.edit", hook: Hook<PromptEditInput, PromptEditResult>): Registration<PromptEditInput, PromptEditResult>;
  /** `{}` takes the key; `next(e)` lets it go on. */
  (event: "ui.key", hook: Hook<UiKeyInput, Record<string, never>>): Registration<UiKeyInput, Record<string, never>>;
  /** A hook on `{ command }` alone hears that command. */
  (event: "command.run", matcher: { command: string }, hook: Hook<CommandRunInput, CommandRunResult>): Registration<CommandRunInput, CommandRunResult>;
  /** Another surface, such as a phone, joins the session or leaves it. Not in every Claude Code build. */
  (event: "session.attach" | "session.detach", hook: Hook<{ surface?: string }, unknown>): Registration<{ surface?: string }, unknown>;
  (event: "ui.render", matcher: { component: "AbovePrompt" | "ToolUse" | "ToolResult" | "StatusLine" } | { plugin: "isoplan"; component: "conflict" }, hook: Hook<RenderInput, RenderNode>): Registration<RenderInput, RenderNode>;
}
