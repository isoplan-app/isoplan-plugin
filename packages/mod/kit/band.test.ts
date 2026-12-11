// The band's Take it, reject (and its question), OK, remind-me-later, stepping through handovers and no Take it in a session with turns (isoplan-app#469), pressed by key on each surface the band is
// drawn on, against Claude Code's own engine: `claude plugin test`, through kit/run.mjs, which
// stages the plugin with only these tests (the package's own tests are vitest's, which the kit
// refuses). The engine validates the band with each surface's element table, and a press runs the
// Button's onPress through the ui.press chain. It doesn't paint: whether a click reaches a Button
// is the surface's (on the terminal, only in its fullscreen layout).

import { expect, mock, test } from 'claude-code/testing'

const office = 'wss://office.example/data-layer'
const lines = [
  { type: 'notices', notices: [{ kind: 'handover-waiting', server: office, id: 'h1', from: 'Ada', code: 'K4P9-2QXA', repo: 'shop', here: true, rejectable: true }] },
  { type: 'handover-rejected', server: office, id: 'h2', by: 'Sam', reason: 'Not mine to do.', repo: 'cart' },
]
const NOT_WAITING = "This handover isn't waiting for you any more."

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  // Each act waits for the engine to settle, about half a second.
  test(`the band's Take it, reject and OK reach their handlers on ${surface}, reject only once asked again, all in a round border in the light theme's Isoplan blue`, { timeoutMs: 30000 }, async ($, on) => {
    const ran: string[][] = []
    const logged: string[] = []
    const clock = mock.clock(on)
    let installed = true
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    on('session.id', () => ({ value: 's1' }))
    on('session.cwd', () => ({ value: 'C:/w/repo' }))
    on('session.messages', () => ({ value: [] })) // a brand-new session: no turn yet
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.exists', () => ({ value: installed }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', (_, e) => (logged.push(e.text), { value: undefined }))
    on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: 'light', provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] as never }))
    // The runner's answer to each press: the take and the reject couldn't go, so the row gets its buttons back.
    on('process.run', (_, e) => (ran.push([...e.argv]), { value: { exitCode: 2, stdout: `${NOT_WAITING}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    // The pipe's end: the session's notices, then a rejection of a handover its person made; up until the test ends.
    on('process.spawn', async function* () {
      for (const line of lines) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
      await ended
      return { value: { code: 0, signal: null } }
    })
    await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100 } as never })
    for (let i = 0; i < 20 && !(await ui.find({ key: 'ok-h2' })); i++) await clock.settle()

    expect((await ui.find({ key: 'take-K4P9-2QXA' }))?.props).toMatchObject({ label: 'Take it', hotkey: '1', plain: true })
    expect((await ui.find({ key: 'reject-K4P9-2QXA' }))?.props).toMatchObject({ label: 'reject', hotkey: '2', plain: true, dimColor: true })
    expect((await ui.find({ key: 'ok-h2' }))?.props).toMatchObject({ label: 'OK', hotkey: '3', plain: true })
    expect((await ui.find({ key: 'isoplan-band' }))?.props).toMatchObject({ borderStyle: 'round', borderColor: '#2e64c8' })

    await ui.press({ key: 'take-K4P9-2QXA' })
    // reject asks first, Yes on reject's digit and No on Take it's; No, and 10 seconds, go back.
    await ui.press({ key: 'reject-K4P9-2QXA' })
    expect((await ui.find({ key: 'keep-K4P9-2QXA' }))?.props).toMatchObject({ label: 'No, keep it', hotkey: '1' })
    await ui.press({ key: 'keep-K4P9-2QXA' })
    expect(await ui.find({ key: 'reject-K4P9-2QXA' })).toBeDefined()
    await ui.press({ key: 'reject-K4P9-2QXA' })
    await clock.advance(10000)
    expect(await ui.find({ key: 'confirm-reject-K4P9-2QXA' })).toBeUndefined()
    await ui.press({ key: 'reject-K4P9-2QXA' })
    expect((await ui.find({ key: 'confirm-reject-K4P9-2QXA' }))?.props).toMatchObject({ label: 'Yes, reject', hotkey: '2' })
    await ui.press({ key: 'confirm-reject-K4P9-2QXA' })
    expect(ran.map((argv) => argv.slice(2))).toEqual([
      ['--session', 's1', '--cwd', 'C:/w/repo', '--take', 'K4P9-2QXA'],
      ['--session', 's1', '--cwd', 'C:/w/repo', '--reject', 'h1'],
    ])
    expect(logged.filter((text) => text.startsWith('Isoplan:'))).toEqual([`Isoplan: ${NOT_WAITING}`, `Isoplan: ${NOT_WAITING}`])
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeDefined()

    await ui.press({ key: 'ok-h2' })
    expect(await ui.find({ key: 'ok-h2' })).toBeUndefined()

    // The pipe's end goes and its script with it, so the hooks module's loop stops rather than wait to start it again.
    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  test(`the band's 0: later puts the remind-me-later menu in place of the controls on ${surface}, whose choices hide the handovers until then and whose 0: back and 30 seconds go back`, { timeoutMs: 30000 }, async ($, on) => {
    const ran: string[][] = []
    const clock = mock.clock(on)
    let installed = true
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    on('session.id', () => ({ value: 's1' }))
    on('session.cwd', () => ({ value: 'C:/w/repo' }))
    on('session.messages', () => ({ value: [] })) // a brand-new session: no turn yet
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.exists', () => ({ value: installed }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    on('process.run', (_, e) => (ran.push([...e.argv]), { value: { exitCode: 0, stdout: 'Isoplan will remind you then.\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('process.spawn', async function* () {
      for (const line of [{ type: 'remind-later-choices', minutes: [15, 60, 240], tomorrowHour: 9 }, ...lines]) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
      await ended
      return { value: { code: 0, signal: null } }
    })
    await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100 } as never })
    for (let i = 0; i < 20 && !(await ui.find({ key: 'remind-later' })); i++) await clock.settle()

    expect((await ui.find({ key: 'remind-later' }))?.props).toMatchObject({ label: 'later', hotkey: '0', plain: true, dimColor: true })
    await ui.press({ key: 'remind-later' })
    // The menu alone: the handover's row and the rejection's are gone while it is open.
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeUndefined()
    expect(await ui.find({ key: 'ok-h2' })).toBeUndefined()
    expect((await ui.find({ key: 'remind-0' }))?.props).toMatchObject({ label: '15 min', hotkey: '1', plain: true })
    expect((await ui.find({ key: 'remind-3' }))?.props).toMatchObject({ label: 'tomorrow 9:00', hotkey: '4', plain: true })
    expect((await ui.find({ key: 'remind-back' }))?.props).toMatchObject({ label: 'back', hotkey: '0', plain: true })
    await ui.press({ key: 'remind-back' })
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeDefined()
    await ui.press({ key: 'remind-later' })
    await clock.advance(30000)
    expect(await ui.find({ key: 'remind-back' })).toBeUndefined()
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeDefined()

    await ui.press({ key: 'remind-later' })
    await ui.press({ key: 'remind-1' })
    expect(ran.map((argv) => argv.slice(2, 7).concat(argv.slice(8)))).toEqual([['--session', 's1', '--cwd', 'C:/w/repo', '--remind-later', '--handover', 'h1']])
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeUndefined()
    expect(await ui.find({ key: 'ok-h2' })).toBeDefined()
    // An hour on, it shows again.
    await clock.advance(60 * 60 * 1000)
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeDefined()

    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  test(`the band shows one handover at a time on ${surface}, 4 and 6 stepping round through them`, { timeoutMs: 30000 }, async ($, on) => {
    const clock = mock.clock(on)
    let installed = true
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    on('session.id', () => ({ value: 's1' }))
    on('session.cwd', () => ({ value: 'C:/w/repo' }))
    on('session.messages', () => ({ value: [] })) // a brand-new session: no turn yet
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.exists', () => ({ value: installed }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    const three = ['K4P9-2QXA', 'M7RT-3HWB', 'P2WX-8KDN'].map((code, i) => ({ kind: 'handover-waiting', server: office, id: `h${i + 1}`, title: `Task ${i + 1}`, from: 'Ada', code, repo: 'shop', here: true, rejectable: true }))
    on('process.spawn', async function* () {
      yield { stream: 'stdout' as const, text: JSON.stringify({ type: 'notices', notices: three }) + '\n' }
      await ended
      return { value: { code: 0, signal: null } }
    })
    await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100 } as never })
    for (let i = 0; i < 20 && !(await ui.find({ key: 'next' })); i++) await clock.settle()

    expect((await ui.find({ key: 'previous' }))?.props).toMatchObject({ label: '‹ previous', hotkey: '4', plain: true })
    expect((await ui.find({ key: 'next' }))?.props).toMatchObject({ label: 'next ›', hotkey: '6', plain: true })
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeDefined()
    await ui.press({ key: 'next' })
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeUndefined()
    expect((await ui.find({ key: 'take-M7RT-3HWB' }))?.props).toMatchObject({ hotkey: '1' })
    await ui.press({ key: 'previous' })
    await ui.press({ key: 'previous' })
    expect((await ui.find({ key: 'take-P2WX-8KDN' }))?.props).toMatchObject({ hotkey: '1' })

    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  })
}

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  test(`the band offers no Take it on ${surface} in a session whose transcript has a prompt (a reload or a resume): it says where to take the handover`, { timeoutMs: 30000 }, async ($, on) => {
    const clock = mock.clock(on)
    let installed = true
    let end = () => {}
    const ended = new Promise<void>((resolve) => (end = resolve))
    on('session.id', () => ({ value: 's1' }))
    on('session.cwd', () => ({ value: 'C:/w/repo' }))
    on('session.messages', () => ({ value: [{ role: 'user', text: 'fix the build', toolUses: [] }] }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('fs.exists', () => ({ value: installed }))
    on('ui.status', () => ({ value: undefined }))
    on('ui.log', () => ({ value: undefined }))
    on('process.spawn', async function* () {
      yield { stream: 'stdout' as const, text: JSON.stringify(lines[0]) + '\n' }
      await ended
      return { value: { code: 0, signal: null } }
    })
    await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100 } as never })
    for (let i = 0; i < 20 && !(await ui.find({ key: 'elsewhere-Ada-shop' })); i++) await clock.settle()

    expect(await ui.find({ key: 'elsewhere-Ada-shop' })).toBeDefined()
    expect(await ui.find({ key: 'take-K4P9-2QXA' })).toBeUndefined()

    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  })
}
