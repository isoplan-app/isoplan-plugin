// A handover's take as Accept on its page, or the band's Take it, sends it (isoplan-app#469): an
// owner-message line holding `/isoplan:take <code>`, against Claude Code's own engine. Claude Code
// refuses a plugin's prompt that begins with a slash, so the hooks module runs the command as the
// person typing it would, through command.run, and writes that it went in for the runner.

import { expect, mock, test } from 'claude-code/testing'

test('a take from the runner runs /isoplan:take through command.run, never as a prompt, and says it went in', { timeoutMs: 30000 }, async ($, on) => {
  const clock = mock.clock(on)
  const ran: { command: string; args: string }[] = []
  const submitted: string[] = []
  const written: [string, string][] = []
  let installed = true
  let end = () => {}
  const ended = new Promise<void>((resolve) => (end = resolve))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: 'C:/w/repo' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: installed }))
  on('fs.write', (_, e) => (written.push([e.path, e.text]), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('command.run', (_, e) => (ran.push({ command: e.command, args: e.args }), {}))
  on('prompt.submit', (_, e) => (submitted.push(e.text), { text: e.text }))
  on('process.spawn', async function* () {
    yield { stream: 'stdout' as const, text: JSON.stringify({ type: 'owner-message', session: 's1', text: '/isoplan:take K4P9-2QXA', file: 'C:/w/taken.json' }) + '\n' }
    await ended
    return { value: { code: 0, signal: null } }
  })
  await $.session.start({ cwd: 'C:/w/repo', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 20 && !written.length; i++) await clock.settle()

  expect(ran).toEqual([{ command: 'isoplan:take', args: 'K4P9-2QXA' }])
  expect(submitted).toEqual([])
  // The engine writes the path in its platform's own spelling.
  expect(written.map(([file, text]) => [file.replace(/\\/g, '/'), text])).toEqual([['C:/w/taken.json', JSON.stringify({ taken: true })]])

  // The pipe's end goes and its script with it, so the hooks module's loop stops rather than wait to start it again.
  installed = false
  end()
  await clock.advance(60000)
})
