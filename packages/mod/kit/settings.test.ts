// The settings menu (isoplan-app#513) in the band, against Claude Code's own engine: the menu is shared
// with other coding agents (src/settings/menu) and made over $ afresh for each event, so this has the
// engine load that, open it from its command, draw it and carry its picks through to dist/settings.js,
// with the key the runner gave the session on a change alone.

import { expect, mock, test } from 'claude-code/testing'

const office = 'wss://office.example/data-layer'
const look = { offices: [{ server: office, label: 'office', takes: null, look: { state: 'ok', admin: true, admins: ['Ada'], offices: [{ id: 'team', name: 'Team', repos: [] }], people: null } }], projects: [{ id: 'github.com/team/app', name: 'app' }], workspace: false, inRepo: true }

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  test(`on ${surface} /isoplan:settings opens the menu in the band, and a pick goes through to the office with the session's key`, { timeoutMs: 30000 }, async ($, on) => {
    const clock = mock.clock(on)
    const stdins: (string | undefined)[] = []
    let installed = true
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    on('session.id', () => ({ value: 's1' }))
    on('session.cwd', () => ({ value: 'C:/w/repo' }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.exists', () => ({ value: installed }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    on('process.run', (_, e) => {
      stdins.push(e.init?.stdin)
      return { value: { exitCode: 0, stdout: JSON.stringify(e.init?.stdin ? { text: 'Added github.com/team/app.' } : look), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('process.spawn', async function* () {
      yield { stream: 'stdout' as const, text: JSON.stringify({ type: 'settings-key', key: 'k3y' }) + '\n' }
      await ended
      return { value: { code: 0, signal: null } }
    })
    await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never, viewport: { columns: 100, rows: 40, isFullscreen: true } as never })
    const label = async (row: number) => ((await ui.find({ key: `settings-${row}` }))?.props as { label?: string } | undefined)?.label
    const shows = async (row: number, text: string) => {
      for (let i = 0; i < 20 && (await label(row)) !== text; i++) await clock.settle()
      expect(await label(row)).toBe(text)
    }

    expect(await $.command.run({ command: 'isoplan:settings', args: '' })).toMatchObject({ text: 'Settings are open in the Isoplan band above the prompt.' })
    await shows(0, 'office · admin')
    for (const next of ['Repos', 'Add repo', 'office · admin', 'This repo (team/app)']) {
      await ui.press({ key: 'settings-0' })
      await shows(0, next)
    }
    expect(stdins.filter(Boolean)).toEqual([])
    await ui.press({ key: 'settings-0' })
    for (let i = 0; i < 20 && !(await ui.find({ type: 'Text', text: 'Added github.com/team/app.' })); i++) await clock.settle()
    expect(await ui.find({ type: 'Text', text: 'Added github.com/team/app.' })).toBeDefined()
    expect(stdins.filter(Boolean).map((s) => JSON.parse(s!))).toEqual([{ server: office, key: 'k3y', change: { op: 'add-repo', project: 'github.com/team/app', office: 'team' } }])

    // The pipe's end goes and its script with it, so the hooks module's loop stops rather than wait to start it again.
    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  })
}
