// The conflict notice (isoplan-app#484): conflict_resolved's row drawn as a box with an Isoplan blue border and label, plain
// text inside, with the severity's meter in its colour and the summary, on each surface; and, from a
// session's pipe, a conflict note followed by prompts/conflict.md on the agent's next tool result,
// with the tool registered for it, whose call is checked and acked. Against Claude Code's own engine,
// through kit/run.mjs (see band.test.ts).

import { expect, mock, test } from 'claude-code/testing'

const SURFACES = ['terminal', 'desktop', 'mobile', 'vscode'] as const
const report = { title: 'Cart rounding', severity: 'high', summary: 'Kept theirs; moved mine behind a flag.', with: 'Ada', file: 'src/cart.ts' }
const row = (input: object, more: object = {}) => ({ tool_use_id: 't1', tool: 'mcp__isoplan__conflict_resolved', input, isRunning: false, isErrored: false, isInterrupted: false, ...more })

for (const surface of SURFACES) {
  test(`on ${surface} conflict_resolved's row is a box in Isoplan blue with the person, the title, the severity's meter and the summary in the theme's text colour`, async ($) => {
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'ToolUse', props: row(report) as never })
    expect((await ui.find({ key: 'isoplan-conflict' }))?.props).toMatchObject({ borderStyle: 'round', borderColor: '#7aa7f5' })
    expect((await ui.find({ type: 'Text', text: /^Isoplan$/ }))?.props).toMatchObject({ color: '#7aa7f5', bold: true })
    expect((await ui.find({ type: 'Text', text: /^ · Conflict with Ada · Cart rounding · $/ }))?.props.color).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /^▮▮▮ high$/ }))?.props).toMatchObject({ color: '#dc2626' })
    expect((await ui.find({ type: 'Text', text: report.summary }))?.props.color).toBeUndefined()
    await ui.unmount()
  })
}

test('one that is resolved says so', async ($) => {
  const ui = await $.ui.mount({ plugin: 'isoplan', surface: 'terminal', component: 'ToolUse', props: row({ ...report, severity: 'low' }) as never })
  expect(await ui.find({ type: 'Text', text: /^ · Conflict resolved with Ada's agent · Cart rounding · $/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^▮▯▯ low$/ }))?.props).toMatchObject({ color: '#16a34a' })
  await ui.unmount()
})

for (const surface of SURFACES) {
  test(`on ${surface} a call that failed, or isn't a report, keeps the engine's own row`, async ($) => {
    for (const props of [row(report, { isErrored: true }), row({ ...report, severity: 'critical' })]) {
      const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'ToolUse', props: props as never })
      expect(await ui.find({ key: 'isoplan-conflict' })).toBeUndefined()
      await ui.unmount()
    }
  })
}

test("a conflict note goes on the agent's next tool result with prompts/conflict.md after it, and conflict_resolved is registered and acks a report", { timeoutMs: 30000 }, async ($, on) => {
  const clock = mock.clock(on)
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  const read: string[] = []
  const registered: object[] = []
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/w/repo' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: installed }))
  on('fs.read', (_, e) => (read.push(e.path), { value: 'Check it in git.' }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  on('tool.register', (_, e) => (registered.push(e), { value: { tool: `mcp__isoplan__${e.name}` } }))
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: JSON.stringify({ type: 'conflict', v: '0.0.0', agent: 'claude-code:s1:lead', file: 'src/cart.ts', text: "Ada's agent edited src/cart.ts on branch feat/cart-rounding." }) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/repo', surface: 'terminal', isInteractive: true })
  // The first tool result after the note came carries it.
  let result = await $.tool.call({ tool: 'Read', file_path: 'src/cart.ts' })
  for (let i = 0; i < 20 && !result.context; i++) {
    await clock.settle()
    result = await $.tool.call({ tool: 'Read', file_path: 'src/cart.ts' })
  }
  // Beside the plugin's own version, for the status line.
  expect(read.filter((file) => !file.endsWith('plugin.json'))).toEqual([expect.stringMatching(/[\\/]prompts[\\/]conflict\.md$/)])
  expect(result).toMatchObject({ context: ["Ada's agent edited src/cart.ts on branch feat/cart-rounding.\n\nCheck it in git."] })
  expect(registered).toEqual([expect.objectContaining({ name: 'conflict_resolved', isDeferred: false })])
  const tool = 'mcp__isoplan__conflict_resolved'
  expect(await $.tool.call({ tool, ...report })).toMatchObject({ result: 'Noted: your person sees the conflict notice in this session. Carry on.' })
  expect(await $.tool.call({ tool, ...report, title: 'x'.repeat(41) })).toMatchObject({ isError: true })
  installed = false
  end()
  await clock.advance(60000)
})
