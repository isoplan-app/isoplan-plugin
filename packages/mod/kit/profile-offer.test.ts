// The offer to make a profile (isoplan-app#531) against Claude Code's own engine (kit/run.mjs), on
// each surface the band is drawn on, with no office on the computer: its line, and its two choices
// as Buttons, each of which reaches its handler and ends it.

import { expect, mock, test } from 'claude-code/testing'

const lines = [
  { type: 'connection', connected: false },
  { type: 'notices', notices: [] },
  { type: 'profile-offer', sessions: 214, url: 'https://accounts.example/profile' },
]

for (const surface of ['terminal', 'desktop', 'mobile', 'vscode'] as const) {
  for (const [choice, opens] of [[0, true], [1, false]] as const) {
    test(`on ${surface} the profile's offer shows with no office, is recorded as shown once drawn, and ${opens ? 'Your profile opens the page' : 'Not now opens nothing'} and ends it`, { timeoutMs: 30000 }, async ($, on) => {
      const ran: string[][] = []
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
      on('ui.status', () => ({ value: undefined }))
      on('ui.log', () => ({ value: undefined }))
      on('config.list', () => ({ value: [] as never }))
      on('process.run', (_, e) => (ran.push([...e.argv].slice(1).map((a) => a.replace(/^.*\/dist\//, ''))), { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
      on('process.spawn', async function* () {
        for (const line of lines) yield { stream: 'stdout' as const, text: JSON.stringify(line) + '\n' }
        await ended
        return { value: { code: 0, signal: null } }
      })
      await $.session.start({ cwd: 'C:/w/repo', surface, isInteractive: true })
      const ui = await $.ui.mount({ plugin: 'isoplan', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 20, bodyColumns: 100 } as never, viewport: { columns: 100, rows: 40, isFullscreen: true } as never })
      for (let i = 0; i < 20 && !(await ui.find({ key: 'profile-offer' })); i++) await clock.settle()
      expect((await ui.find({ key: 'profile-offer-0' }))?.props).toMatchObject({ label: 'Your profile' })
      expect((await ui.find({ key: 'profile-offer-1' }))?.props).toMatchObject({ label: 'Not now' })
      await clock.advance(1500)
      expect(ran).toEqual([['profile-offer.js', 'shown', '--session', 's1']])

      await ui.press({ key: `profile-offer-${choice}` })
      await clock.settle()
      expect(ran.slice(1).map((argv) => argv.join(' ')).sort()).toEqual([...(opens ? ['open-url.js https://accounts.example/profile'] : []), 'profile-offer.js ended --session s1'])
      expect(await ui.find({ key: 'profile-offer' })).toBeUndefined()
      installed = false
      end()
      await clock.advance(60000)
      await ui.unmount()
    })
  }
}
