// A conflict between two agents (isoplan-app#490) in Claude Code's own engine, through kit/run.mjs (see
// band.test.ts): the runner's note reaches the agent on its next tool result, agree_on_conflict waits behind
// ToolSearch and its call goes to dist/conflict.js, its row shows nothing of what was written for the other
// agent, and the person reads the line that is for them.

import { expect, mock, test } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop', 'mobile', 'vscode'] as const
const TOOL = 'mcp__isoplan__agree_on_conflict'
const said = { outcome: 'propose', file: 'src/cart.ts', title: 'Cart total', severity: 'medium', summary: 'The discount comes off first.', why: 'Yours rounds; I kept that.' }

for (const surface of SURFACES) {
  test(`on ${surface} agree_on_conflict's row and its result are empty, refused or not, and Claude Code's own once they are opened`, async ($) => {
    for (const component of ['ToolUse', 'ToolResult'] as const) for (const [more, own] of [[{}, false], [{ isErrored: true }, false], [{ isExpanded: true }, true]] as const) {
      const call = component === 'ToolUse' ? { input: said, isRunning: false, isInterrupted: false } : { output: "Proposed to Sam's agent." }
      const ui = await $.ui.mount({ plugin: 'isoplan', surface, component, props: { tool_use_id: 't1', tool: TOOL, isErrored: false, ...call, ...more } as never })
      expect(!(await ui.find({ key: 'isoplan-conflict-agree' }))).toBe(own)
      expect(await ui.find({ type: 'Text' })).toBeUndefined()
      await ui.unmount()
    }
  })
}

const drawn = { headline: "Conflict resolved with Sam's agent · Cart total", severity: 'medium', summary: 'The discount comes off first.' }
const row = { name: 'isoplan.conflict', text: "Isoplan · Conflict resolved with Sam's agent · Cart total · ▮▮▯ medium · The discount comes off first." }

test("how it ended is a box in Isoplan blue, in the terminal, which has a plugin draw its own rows", async ($) => {
  // $.ui.mount takes the engine's own components alone.
  const box = await $.ui.render({ surface: 'terminal', plugin: 'isoplan', component: 'conflict', requestId: 'row:1', props: { text: row.text, data: drawn } } as never)
  const text = JSON.stringify(box)
  for (const part of ['"borderStyle":"round"', '"borderColor":"#7aa7f5"', '"Isoplan"', JSON.stringify(` · ${drawn.headline} · `), '"#d97706"', '"▮▮▯ medium"', JSON.stringify(drawn.summary)]) expect(text).toContain(part)
})

test('the note, the call and the line for the person', { timeoutMs: 30000 }, async ($, on) => {
  const clock = mock.clock(on)
  const conversation = mock.session(on)
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  const registered: { name: string; isDeferred?: boolean }[] = []
  const logged: string[] = []
  const requests: object[] = []
  const about = { v: 1, server: 'wss://office.example/data-layer', id: 'cf-1' }
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/w/repo' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: installed }))
  on('fs.read', () => ({ value: 'Check it in git.' }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', (_, e) => (e.to !== 'debug' && logged.push(e.text), { value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  on('tool.register', (_, e) => (registered.push(e), { value: { tool: `mcp__isoplan__${e.name}` } }))
  on('process.run', (_, e) => {
    if (!e.argv[1]?.endsWith('/dist/conflict.js')) return { value: { exitCode: 0, stdout: '', stderr: '' } }
    const request = JSON.parse(String(e.init?.stdin))
    requests.push(request)
    return { value: { exitCode: 0, stdout: request.do === 'shown' ? '' : "Proposed to Sam's agent.\n", stderr: '' } }
  })
  on('process.spawn', async function* () {
    for (const line of [
      { type: 'conflicts-open', v: 1, files: [{ path: 'C:/w/repo/src/cart.ts', with: 'Sam' }] },
      { type: 'conflict-note', ...about, agent: 'claude-code:s1:lead', text: "Isoplan: git can't merge the two. Call agree_on_conflict." },
      { type: 'conflict-notice', ...about, revision: 3, how: 'resolved', with: 'Sam', title: 'Cart total', severity: 'medium', summary: 'The discount comes off first.' },
    ]) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/repo', surface: 'terminal', isInteractive: true })
  let result = await $.tool.call({ tool: 'Read', file_path: 'src/cart.ts' })
  for (let i = 0; i < 20 && !result.context; i++) {
    await clock.settle()
    result = await $.tool.call({ tool: 'Read', file_path: 'src/cart.ts' })
  }
  expect(result).toMatchObject({ context: ["Isoplan: git can't merge the two. Call agree_on_conflict.\n\nIf that Isoplan tool isn't among your tools, load it first with ToolSearch (query: agree_on_conflict)."] })
  expect(registered.map(({ name, isDeferred }) => [name, isDeferred])).toEqual([['agree_on_conflict', true], ['conflict_resolved', false]])
  expect(await $.tool.call({ tool: TOOL, ...said })).toMatchObject({ result: "Proposed to Sam's agent." })
  expect(await $.tool.call({ tool: 'mcp__isoplan__conflict_resolved', title: 'Cart total', severity: 'low', summary: 'Kept both.', with: 'Sam', file: 'src/cart.ts' })).toMatchObject({ isError: true })
  await clock.settle()
  expect(requests).toEqual([
    expect.objectContaining({ do: 'shown', revision: 3 }),
    { do: 'shown', server: about.server, id: 'cf-1' },
    { do: 'agree-on-conflict', key: expect.any(String), said },
  ])
  // Isoplan's own row, which the model is never sent, and no line beside it.
  expect(conversation.appended().map(({ message: { type, role, name, content, data } }) => ({ type, role, name, content, data }))).toEqual([{ type: 'system', role: undefined, name: row.name, content: [{ type: 'text', text: row.text }], data: drawn }])
  expect(logged).toEqual([])
  installed = false
  end()
  await clock.advance(60000)
})
