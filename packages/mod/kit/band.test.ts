// The band's menu (isoplan-app#469), opened with Options and worked by its Buttons on each surface the
// band is drawn on, the terminal in its fullscreen layout, where a click reaches a Button: Take it,
// Reject (asked again, No first), Remind me later, stepping between handovers, and no Take it in a
// session with turns. Against Claude Code's own engine: `claude plugin test`, through kit/run.mjs,
// which stages the plugin with only these tests (the package's own tests are vitest's, which the kit
// refuses). The engine validates the band with each surface's element table, and a press runs the
// Button's onPress through the ui.press chain. The 0 twice and the prompt's keys, which only the
// terminal raises, are vitest's (src/hooks/register.test.ts) and the real terminal's.

import { expect, mock, test } from 'claude-code/testing'

const office = 'wss://office.example/data-layer'
const waiting = (id: string, from: string, code: string, title: string) => ({ kind: 'handover-waiting', server: office, id, from, code, title, repo: 'shop', here: true, rejectable: true })
const lines = [
  { type: 'remind-later-choices', minutes: [15, 60, 240], tomorrowHour: 9 },
  { type: 'notices', notices: [waiting('h1', 'Ada', 'K4P9-2QXA', 'Refund button')] },
  { type: 'handover-rejected', server: office, id: 'h2', by: 'Sam', reason: 'Not mine to do.', repo: 'cart' },
]
const three = { type: 'notices', notices: [waiting('h1', 'Ada', 'K4P9-2QXA', 'Task 1'), waiting('h3', 'Ada', 'M7RT-3HWB', 'Task 2'), waiting('h4', 'Ada', 'P2WX-8KDN', 'Task 3')] }
const NOT_WAITING = "This handover isn't waiting for you any more."
const SURFACES = ['terminal', 'desktop', 'mobile', 'vscode'] as const

// A session on `surface` whose pipe's end sends `sent`, with the band mounted `columns` wide; `transcript` is what $.session.messages reads, `env` what $.env.get does.
async function session($: Parameters<Parameters<typeof test>[2]>[0], on: Parameters<Parameters<typeof test>[2]>[1], surface: (typeof SURFACES)[number], sent: object[], transcript: object[] = [], { columns = 100, env = {} }: { columns?: number; env?: Record<string, string> } = {}) {
  const ran: string[][] = []
  const logged: string[] = []
  const clock = mock.clock(on)
  mock.env(on, env)
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/w/repo' }))
  on('session.messages', () => ({ value: transcript as never }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: installed }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', (_, e) => (logged.push(e.text), { value: undefined }))
  on('config.list', () => ({ value: [{ key: 'theme', label: 'Theme', kind: 'choice', value: 'light', provider: { plugin: 'engine', tier: 'core' }, isLocked: false }] as never }))
  // The runner's answer to each pick: the take and the reject couldn't go; a remind-me-later went.
  on('process.run', (_, e) => (ran.push([...e.argv]), { value: { exitCode: e.argv.includes('--remind-later') ? 0 : 2, stdout: `${NOT_WAITING}\n`, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('process.spawn', async function* () {
    for (const line of sent) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: columns } as never, viewport: { columns, rows: 40, isFullscreen: true } as never })
  for (let i = 0; i < 20 && !(await ui.find({ key: 'options' })); i++) await clock.settle()
  // The pipe's end goes and its script with it, so the hooks module's loop stops rather than wait to start it again.
  const close = async () => {
    installed = false
    end()
    await clock.advance(60000)
    await ui.unmount()
  }
  return { ui, ran, logged, clock, close }
}

for (const surface of SURFACES) {
  test(`on ${surface} the band in its Isoplan-blue border opens its menu on Options, whose Take it and Reject reach their handlers, Reject only once asked again with No first; a rejection's OK dismisses it`, { timeoutMs: 30000 }, async ($, on) => {
    const { ui, ran, logged, close } = await session($, on, surface, lines)
    expect((await ui.find({ key: 'isoplan-band' }))?.props).toMatchObject({ borderStyle: 'round', borderColor: '#2e64c8' })
    expect((await ui.find({ key: 'options' }))?.props).toMatchObject({ label: 'Options' })
    expect(await ui.find({ key: 'menu-take' })).toBeUndefined()

    await ui.press({ key: 'options' })
    expect((await ui.find({ key: 'menu-take' }))?.props).toMatchObject({ label: 'Take it' })
    await ui.press({ key: 'menu-take' })
    await ui.press({ key: 'options' })
    await ui.press({ key: 'menu-reject' })
    expect((await ui.find({ key: 'menu-keep' }))?.props).toMatchObject({ label: 'No, keep it' })
    await ui.press({ key: 'menu-keep' })
    expect(await ui.find({ key: 'menu-confirm-reject' })).toBeUndefined()
    await ui.press({ key: 'menu-reject' })
    await ui.press({ key: 'menu-confirm-reject' })
    expect(ran.map((argv) => argv.slice(2))).toEqual([
      ['--session', 's1', '--cwd', 'C:/w/repo', '--take', 'K4P9-2QXA'],
      ['--session', 's1', '--cwd', 'C:/w/repo', '--reject', 'h1'],
    ])
    expect(logged.filter((text) => text.startsWith('Isoplan:'))).toEqual([`Isoplan: ${NOT_WAITING}`, `Isoplan: ${NOT_WAITING}`])
    expect(await ui.find({ key: 'menu-take' })).toBeUndefined()

    await ui.press({ key: 'ok-h2' })
    expect(await ui.find({ key: 'ok-h2' })).toBeUndefined()
    await close()
  })
}

for (const surface of SURFACES) {
  test(`on ${surface} the menu's Remind me later lists config.json's choices and Back; a pick hides the handover until then`, { timeoutMs: 30000 }, async ($, on) => {
    const { ui, ran, clock, close } = await session($, on, surface, lines)
    await ui.press({ key: 'options' })
    await ui.press({ key: 'menu-later' })
    expect((await ui.find({ key: 'menu-later-0' }))?.props).toMatchObject({ label: '15 min' })
    expect((await ui.find({ key: 'menu-later-3' }))?.props).toMatchObject({ label: 'Tomorrow 9:00' })
    await ui.press({ key: 'menu-back' })
    expect(await ui.find({ key: 'menu-later-0' })).toBeUndefined()
    await ui.press({ key: 'menu-later' })
    await ui.press({ key: 'menu-later-1' })
    expect(ran.map((argv) => argv.slice(2, 7).concat(argv.slice(8)))).toEqual([['--session', 's1', '--cwd', 'C:/w/repo', '--remind-later', '--handover', 'h1']])
    expect(await ui.find({ key: 'handover-K4P9-2QXA' })).toBeUndefined()
    expect(await ui.find({ key: 'rejected-h2' })).toBeDefined()
    // An hour on, it shows again.
    await clock.advance(60 * 60 * 1000)
    expect(await ui.find({ key: 'handover-K4P9-2QXA' })).toBeDefined()
    await close()
  })
}

for (const surface of SURFACES) {
  test(`on ${surface} the menu's ‹ and › step round the handovers, the band with them`, { timeoutMs: 30000 }, async ($, on) => {
    const { ui, close } = await session($, on, surface, [three])
    await ui.press({ key: 'options' })
    await ui.press({ key: 'menu-next' })
    await ui.press({ key: 'menu-close' })
    expect(await ui.find({ key: 'handover-M7RT-3HWB' })).toBeDefined()
    await ui.press({ key: 'options' })
    await ui.press({ key: 'menu-previous' })
    await ui.press({ key: 'menu-previous' })
    await ui.press({ key: 'menu-close' })
    expect(await ui.find({ key: 'handover-P2WX-8KDN' })).toBeDefined()
    await close()
  })
}

for (const surface of SURFACES) {
  test(`on ${surface} a session whose transcript has a prompt (a reload or a resume) says where to take the handover, and its menu has no Take it`, { timeoutMs: 30000 }, async ($, on) => {
    const { ui, close } = await session($, on, surface, lines.slice(0, 2), [{ role: 'user', text: 'fix the build', toolUses: [] }])
    expect(await ui.find({ key: 'elsewhere-Ada-shop' })).toBeDefined()
    await ui.press({ key: 'options' })
    expect(await ui.find({ key: 'menu-take' })).toBeUndefined()
    expect(await ui.find({ key: 'menu-reject' })).toBeDefined()
    await close()
  })
}

const SUMMARY = 'https://office.example/handover?id=h5&session=s1&key=k3y'
const long = { type: 'notices', notices: [{ ...waiting('h5', 'adamrlinscott', 'R8VN-4TZC', 'Check the scratch file and tidy what it left behind'), repo: 'isoplan-plugin', link: SUMMARY }] }

for (const surface of SURFACES) {
  test(`on ${surface} at 40 columns the band keeps its two rows, the handover's one line cut short rather than wrapped; on a terminal that takes no links (a Mac's Terminal) it draws no link and never the summary's address, and the menu's Open summary opens it through the system (isoplan-app#466)`, { timeoutMs: 30000 }, async ($, on) => {
    const { ui, ran, logged, close } = await session($, on, surface, [long], [], { columns: 40, env: { TERM_PROGRAM: 'Apple_Terminal' } })
    const band = await ui.find({ key: 'isoplan-band' })
    // The label's row, then the hint's: nothing else stacks under them.
    expect(band?.children).toHaveLength(2)
    expect((await ui.find({ type: 'Text', text: /^Handover from adamrlinscott · Check the scratch file/ }))?.props).toMatchObject({ wrap: 'truncate-end' })
    const links = await ui.findAll({ type: 'Link' })
    if (surface === 'terminal') expect(links).toEqual([])
    else expect(links.map((l) => l.props)).toEqual([{ href: SUMMARY, label: 'See summary' }])
    if (surface === 'terminal') expect(JSON.stringify(band)).not.toContain('key=')

    await ui.press({ key: 'options' })
    expect((await ui.find({ key: 'menu-open' }))?.props).toMatchObject({ label: 'Open summary' })
    await ui.press({ key: 'menu-open' })
    expect(ran.map((argv) => argv.slice(1))).toEqual([[expect.stringContaining('/dist/open-url.js'), SUMMARY]])
    expect(logged.at(-1)).not.toContain('key=')
    await close()
  })
}
