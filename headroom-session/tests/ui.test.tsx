import { expect, test } from 'claude-code/testing'

const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const at = (component: 'SessionMode' | 'AbovePrompt', props: object) =>
  ({ plugin: 'headroom-session', surface: 'desktop', component, props }) as const
const STATS = JSON.stringify({
  summary: { api_requests: 12, compression: { total_tokens_removed: 3400 }, cost: { total_saved_usd: 0.42, savings_pct: 9.1 } },
  persistent_savings: { lifetime: { requests: 50, tokens_saved: 9000, compression_savings_usd: 1.5 } },
  subscription_window: { latest: { five_hour: { utilization_pct: 38 }, seven_day: { utilization_pct: 11 } } },
})

test('footer shows Headroom (On) and toggles the bar', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'CLAUDE_CODE_ENTRYPOINT' ? 'claude-vscode' : undefined }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.exists', () => ({ value: true }))
  on('env.set', () => ({ value: {} }))
  on('process.run', () => ok('ok'))
  await $.command.run({ command: 'headroom', args: 'status' })
  const footer = await $.ui.mount(at('SessionMode', { modes: [] }))
  const band = await $.ui.mount(at('AbovePrompt', { hasSurvey: false }))
  expect(await footer.find({ type: 'Button', key: 'headroom', text: /^Headroom \(On/ })).toBeDefined()
  expect(await band.find({ type: 'Button', key: 'stats' })).toBeUndefined()
  await footer.press({ key: 'headroom' })
  expect(await band.find({ type: 'Button', key: 'off' })).toBeDefined()
  await band.press({ key: 'hide' })
  expect(await band.find({ type: 'Button', key: 'stats' })).toBeUndefined()
  await band.unmount(); await footer.unmount()
})

test('Stats opens a dialog with savings and usage', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'CLAUDE_CODE_ENTRYPOINT' ? 'claude-vscode' : undefined }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', (_, e) => ok(e.argv.some(a => a.endsWith('/stats')) ? STATS : 'ok'))
  const opened: string[] = []
  on('ui.open', (_, e) => { opened.push(e.id); return { value: { isPlaced: true } } })
  await $.command.run({ command: 'headroom', args: 'status' })
  const footer = await $.ui.mount(at('SessionMode', { modes: [] }))
  const band = await $.ui.mount(at('AbovePrompt', { hasSurvey: false }))
  await footer.press({ key: 'headroom' })
  await band.press({ key: 'stats' })
  expect(opened).toEqual(['headroom-stats'])
  const pane = await $.ui.mount({
    plugin: 'headroom-session', surface: 'desktop', component: 'Pane', requestId: 'headroom-stats',
    props: { title: 'Headroom stats', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })
  const t = await pane.find({ type: 'Text', text: /tokens saved/ })
  expect(t?.text).toContain('3,400')
  expect(t?.text).toContain('5-hour window 38%')
  await pane.unmount(); await band.unmount(); await footer.unmount()
})

test('without headroom installed, the bar offers setup and setup installs it', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'CLAUDE_CODE_ENTRYPOINT' ? 'claude-desktop' : undefined }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.write', () => ({ value: undefined }))
  on('env.set', () => ({ value: {} }))
  let installed = false
  const ran: string[] = []
  const toasts: string[] = []
  on('ui.toast', (_, e) => { toasts.push(JSON.stringify(e)); return { value: undefined } })
  on('fs.exists', (_, e) => ({ value: e.path === '/bin/launchctl' || e.path === '/opt/homebrew/bin/uv' || (installed && e.path === '/Users/friend/.local/bin/headroom') }))
  on('process.run', (_, e) => {
    ran.push(e.argv.join(' '))
    if (e.argv[1] === 'tool') installed = true
    return ok('ok')
  })
  const footer = await $.ui.mount(at('SessionMode', { modes: [] }))
  const band = await $.ui.mount(at('AbovePrompt', { hasSurvey: false }))
  const status = await $.command.run({ command: 'headroom', args: 'status' })
  expect(JSON.stringify(status)).toContain('/headroom setup')
  expect(await footer.find({ type: 'Button', key: 'headroom' })).toBeUndefined()
  expect(await band.find({ type: 'Button', key: 'setup' })).toBeUndefined()
  await $.command.run({ command: 'headroom', args: '' })
  expect(await band.find({ type: 'Button', key: 'setup' })).toBeDefined()
  const out = await $.command.run({ command: 'headroom', args: 'setup' })
  expect(JSON.stringify(out) + toasts.join('|')).toContain('Headroom is set up')
  expect(ran).toContain('/opt/homebrew/bin/uv tool install headroom-ai')
  expect(JSON.stringify(out)).toContain('Headroom is set up')
  expect(await footer.find({ type: 'Button', key: 'headroom', text: /^Headroom \(On/ })).toBeDefined()
  await band.unmount(); await footer.unmount()
})

test('a session that may not switch routes says so and keeps working', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'ANTHROPIC_BASE_URL' ? 'https://api.anthropic.com' : 'claude-desktop' }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.exists', () => ({ value: true }))
  on('process.run', () => ok('ok'))
  on('env.set', () => ({ value: { deny: 'not for plugins outside policy' } }))
  const out = await $.command.run({ command: 'headroom', args: 'status' })
  expect(JSON.stringify(out)).toContain('goes direct')
  expect(JSON.stringify(out)).toContain('ask your admin')
})

test('status line follows the route on every surface', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'CLAUDE_CODE_ENTRYPOINT' ? 'claude-desktop' : undefined }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.exists', () => ({ value: true }))
  on('env.set', () => ({ value: {} }))
  let isUp = true
  on('process.run', (_, e) => (e.argv.some(a => a.endsWith('/health')) && !isUp
    ? { value: { exitCode: 7, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    : ok('ok')))
  const lines: (string | undefined)[] = []
  on('ui.status', (_, e) => { lines.push(e.text); return { value: undefined } })
  await $.command.run({ command: 'headroom', args: 'status' })
  expect(lines.at(-1)).toBe('Headroom (On)')
  isUp = false
  await $.command.run({ command: 'headroom', args: 'status' })
  expect(lines.at(-1)).toBe('Headroom (On, proxy down)')
})

test('on mobile the bar opens by default and Hide sticks', async ($, on) => {
  on('ui.render', ($, e) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/Users/friend' : e.name === 'CLAUDE_CODE_ENTRYPOINT' ? 'claude-desktop' : undefined }))
  on('fs.read', () => ({ value: '{"on":true}' }))
  on('fs.exists', () => ({ value: true }))
  on('env.set', () => ({ value: {} }))
  on('process.run', () => ok('ok'))
  await $.command.run({ command: 'headroom', args: 'status' })
  const mobile = await $.ui.mount({ plugin: 'headroom-session', surface: 'mobile', component: 'AbovePrompt', props: { hasSurvey: false } })
  const desktop = await $.ui.mount(at('AbovePrompt', { hasSurvey: false }))
  expect(await mobile.find({ type: 'Button', key: 'direct' })).toBeDefined()
  expect(await desktop.find({ type: 'Button', key: 'stats' })).toBeUndefined()
  await mobile.press({ key: 'hide' })
  expect(await mobile.find({ type: 'Button', key: 'stats' })).toBeUndefined()
  await mobile.unmount(); await desktop.unmount()
})
