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

for (const surface of SURFACES) {
  test(`on ${surface} a note that started a turn draws nothing, and is there once it is opened`, async ($) => {
    const text = "Isoplan: git can't merge the two.\n\nIf that Isoplan tool isn't among your tools, load it first with ToolSearch (query: agree_on_conflict)."
    for (const [props, own] of [[{ text }, false], [{ text, isExpanded: true }, true], [{ text: 'Isoplan: the brief is ready.' }, true]] as const) {
      const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'UserMessage', props: { origin: { kind: 'plugin', name: 'isoplan' }, isExpanded: false, ...props } as never })
      expect(!(await ui.find({ key: 'isoplan-conflict-note' }))).toBe(own)
      await ui.unmount()
    }
  })
}

test('the note, the call and the line for the person', { timeoutMs: 30000 }, async ($, on) => {
  const clock = mock.clock(on)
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
      { type: 'conflicts-open', v: 1, files: ['C:/w/repo/src/cart.ts'] },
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
  expect(logged).toEqual(['Conflict with Sam · Cart total · ▮▮▯ medium · The discount comes off first.'])
  installed = false
  end()
  await clock.advance(60000)
})
