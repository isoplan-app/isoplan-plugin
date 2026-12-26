// Multiplayer sessions (isoplan-app#530) against Claude Code's own engine, through kit/run.mjs (see band.test.ts):
// that it takes the module's hooks as they are written, that a session with no turn since it was loaded is woken
// once for the brief, that a colleague's session is refused what changes the code, a subagent's calls and a failed check
// included, that the conversation goes in with the next prompt and only then is said to have, and that the
// invitation's tool is registered before the command's text goes to the agent.

import { expect, mock, test } from 'claude-code/testing'

const SERVER = 'wss://office.example/data-layer'
const fact = (more: object) => ({ id: 'mp-1', role: 'owner', other: 'Sam', state: 'live', listening: true, ...more })
const state = (...sessions: object[]) => ({ type: 'multiplayer-state', v: 1, server: SERVER, sessions })

// A session whose pipe writes `lines`: what was woken, registered and written, in the order it happened.
// `until`: what shows the lines were taken in. Each settle takes about a second of real time, so few are waited for.
async function session($: any, on: any, lines: object[], until: (s: { log: string[]; wakes: string[] }) => boolean, { abort = 'no turn is running' }: { abort?: string } = {}) {
  const clock = mock.clock(on)
  const log: string[] = []
  const wakes: string[] = []
  const cwd = { fails: false }
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => {
    if (cwd.fails) throw new Error('no cwd')
    return { value: 'C:/w/shop' }
  })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('turn.abort', () => ({ deny: abort }))
  on('fs.exists', () => ({ value: installed }))
  on('fs.read', (_: unknown, e: any) => ({ value: /brief/.test(e.path) ? 'Isoplan: write the brief for {{person}}. {{view}}' : '' }))
  on('fs.write', (_: unknown, e: any) => (log.push(`write ${e.path.replace(/\\/g, '/')} ${e.text}`), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('tool.call', () => ({ result: 'ok' }))
  on('tool.register', (_: unknown, e: any) => (log.push(`register ${e.name}`), { value: { tool: `mcp__isoplan__${e.name}` } }))
  on('process.run', (_: unknown, e: any) => {
    const argv = (e.argv ?? []) as string[]
    if (argv.includes('--wake')) wakes.push(e.stdin ?? e.init?.stdin ?? '')
    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })
  on('process.spawn', async function* () {
    for (const line of lines) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/shop', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 5 && !until({ log, wakes }); i++) await clock.settle()
  return {
    clock,
    log,
    wakes,
    cwd,
    done: async () => {
      installed = false
      end()
      await clock.advance(60000)
    },
  }
}

test('a session loaded with no turn running is woken once for the brief, with the tool there first', { timeoutMs: 30000 }, async ($, on) => {
  const s = await session($, on, [state(fact({ state: 'writing' })), state(fact({ state: 'writing' }))], (s) => s.wakes.length > 0)
  await s.clock.settle()
  expect(s.log).toEqual(['register multiplayer_write_brief', 'register multiplayer_give_outcome'])
  expect(s.wakes.length).toBe(1)
  await s.done()
})

test('a session loaded while a turn runs is not woken: the note goes on the next tool result', { timeoutMs: 30000 }, async ($, on) => {
  const s = await session($, on, [state(fact({ state: 'writing' }))], (s) => s.log.length > 0, { abort: 'isoplan-no-turn is not the running turn (t-1); x' })
  expect(s.wakes).toEqual([])
  expect((await $.tool.call({ tool: 'Read', file_path: 'a.ts' })).context?.join()).toMatch(/^Isoplan: write the brief for Sam/)
  await s.done()
})

test("a colleague's session can't change the code, a subagent's calls and a failed check included, and runs the rest", { timeoutMs: 30000 }, async ($, on) => {
  const s = await session($, on, [{ type: 'multiplayer-colleague-session', owner: 'Adam' }, state(fact({ role: 'colleague', other: 'Adam' }))], (s) => s.log.length > 0)
  const refused = { deny: expect.stringMatching(/looks at Adam's work/) }
  expect(await $.tool.call({ tool: 'Edit', file_path: 'a.ts', old_string: 'a', new_string: 'b' })).toMatchObject(refused)
  expect(await $.tool.call({ tool: 'Write', file_path: 'a.ts', content: 'b', agentId: 'a1' } as never)).toMatchObject(refused)
  expect(await $.tool.call({ tool: 'Bash', command: 'git commit -am x' })).toMatchObject(refused)
  expect(await $.tool.call({ tool: 'Bash', command: 'git log' })).toMatchObject({ result: 'ok' })
  s.cwd.fails = true
  expect(await $.tool.call({ tool: 'Bash', command: 'git log' })).toMatchObject(refused)
  s.cwd.fails = false
  await s.done()
})

test('the conversation goes in with the next prompt, and is said to have only then', { timeoutMs: 30000 }, async ($, on) => {
  const contexts: string[][] = []
  let drop = true
  on('prompt.submit', (_: unknown, e: any) => (contexts.push([...(e.context ?? [])]), drop ? { drop: 'stopped' } : { text: e.text }))
  const said = [{ id: 'u1', from: 'owner', at: '2026-12-25T10:00:00Z', text: 'Clamp it at zero.' }]
  const s = await session($, on, [state(fact({ role: 'colleague', other: 'Adam' })), { type: 'multiplayer-heard', server: SERVER, multiplayer: 'mp-1', said, file: 'C:/tmp/heard.json' }], (s) => s.log.length > 0)
  await s.clock.settle()
  const wrote = () => s.log.filter((l) => l.startsWith('write C:/tmp/heard.json'))
  await $.prompt.submit({ text: 'so?', origin: { kind: 'composer' } } as never)
  expect(contexts[0]?.join()).toMatch(/> Clamp it at zero\./)
  expect(wrote()).toEqual([])
  drop = false
  await $.prompt.submit({ text: 'so?', origin: { kind: 'composer' } } as never)
  await s.clock.settle()
  expect(contexts[1]?.join()).toMatch(/> Clamp it at zero\./)
  expect(wrote()).toEqual(['write C:/tmp/heard.json {"until":"u1"}'])
  await s.done()
})

test('a message its person sends from the floor has the conversation put in the session just before it', { timeoutMs: 30000 }, async ($, on) => {
  const entered: string[] = []
  on('session.append', (_: unknown, e: any, next: any) => (entered.push(e.message.content[0].text), next(e)))
  on('prompt.submit', (_: unknown, e: any) => (entered.push(`prompt ${e.text}`), { text: e.text }))
  const said = [{ id: 'u1', from: 'owner', at: '2026-12-25T10:00:00Z', text: 'Clamp it at zero.' }]
  const lines = [state(fact({ role: 'colleague', other: 'Adam' })), { type: 'multiplayer-heard', server: SERVER, multiplayer: 'mp-1', said, file: 'C:/tmp/heard.json' }, { type: 'owner-message', session: 's1', text: 'so?', file: 'C:/tmp/verdict.json' }]
  const s = await session($, on, lines, () => entered.length > 1)
  await s.clock.settle()
  expect(entered.length).toBe(2)
  expect(entered[0]).toMatch(/> Clamp it at zero\./)
  expect(entered[1]).toBe('prompt so?')
  expect(s.log.filter((l) => l.startsWith('write C:/tmp/heard.json'))).toEqual(['write C:/tmp/heard.json {"until":"u1"}'])
  expect(s.wakes).toEqual([])
  await s.done()
})

test("the invitation's tool is registered before the command's text goes to the agent", { timeoutMs: 30000 }, async ($, on) => {
  const order: string[] = []
  on('command.run', () => (order.push(...s.log.filter((l) => l.startsWith('register')), 'command'), { text: 'x' }))
  const s = await session($, on, [state(), { type: 'settings-key', key: 'k' }], () => false)
  await $.command.run({ command: 'isoplan:multiplayer', args: 'Sam', origin: { kind: 'composer' } } as never)
  expect(order).toEqual(['register multiplayer_write_brief', 'register multiplayer_give_outcome', 'register multiplayer_invite', 'command'])
  await s.done()
})
