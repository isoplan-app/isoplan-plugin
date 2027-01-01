// Isoplan's status line on the terminal, against Claude Code's own engine (kit/run.mjs): it is drawn
// in Isoplan blue where Claude Code draws the person's own, under it, with the plugin's version and a
// newer one in brackets. That the engine loads the hooks module at all, each event written out as it
// asks, shows here too; vitest's host takes any.

import { expect, mock, test } from 'claude-code/testing'

const office = 'wss://office.example/data-layer'
const lines = [
  { type: 'plugin-versions', installed: '1.3.0', available: null },
  { type: 'status', server: office, label: 'internal', state: 'connected' },
]

test("the status line is drawn in the theme's Isoplan blue, with the version the session runs and the one installed since", { timeoutMs: 30000 }, async ($, on) => {
  const clock = mock.clock(on)
  mock.env(on, {})
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/w/repo' }))
  on('session.messages', () => ({ value: [] as never }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: installed }))
  on('fs.read', (_, e) => ({ value: (e.path.endsWith('plugin.json') ? '{"name":"isoplan","version":"1.2.0"}' : '') as never }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: 'light', provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] as never }))
  on('process.spawn', async function* () {
    for (const line of lines) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'isoplan', surface: 'terminal', component: 'StatusLine', props: { text: 'my own', isManaged: false, isWorking: false, maxRows: 5, columns: 100 } as never, viewport: { columns: 100, rows: 40, isFullscreen: false } as never })
  const line = { type: 'Text', text: /internal ✓/ } as const
  for (let i = 0; i < 20 && !(await ui.find(line)); i++) await clock.settle()
  const drawn = await ui.find(line)
  expect(drawn?.text).toBe('Isoplan · v1.2.0 (v1.3.0 installed, use /reload-plugins to enable it) · internal ✓')
  expect(drawn?.props).toMatchObject({ color: '#2e64c8' })
  installed = false
  end()
  await clock.advance(60000)
  await ui.unmount()
})
