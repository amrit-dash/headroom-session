import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Headroom, Stats } from '../types'

// ---------------------------------------------------------------------------
// headroom-session: route Claude Code through a local headroom proxy.
//
// Before each prompt the mod sets ANTHROPIC_BASE_URL inside the session to the
// proxy on 127.0.0.1:8787. If the proxy is down it starts it and goes direct
// until the proxy is healthy, so Claude keeps working. Where headroom is not
// installed, the bar above the prompt offers a one-click setup.
//
// Everything lives in headroom's default locations under the user's home
// folder; the mod writes nothing to shell profiles or Claude settings files.
// The on/off setting is shared by all sessions; "Go direct" is per session.
// ---------------------------------------------------------------------------
const PORT = 8787
const PROXY = `http://127.0.0.1:${PORT}`
const DIRECT = 'https://api.anthropic.com'
const LABEL = 'com.headroom-session.proxy'
// The profile `headroom init` creates; when it exists, headroom manages the proxy.
const PROFILE = 'init-user'
const STATS_PANE = 'headroom-stats'
const RETRY_START_MS = 5 * 60 * 1000
const SETUP_HELP = 'Set up installs uv (if missing) and headroom-ai into your home folder, then starts the proxy.'

const headroom = atom({ plugin: 'headroom-session', key: 'headroom' } as const, {
  isOn: true, route: 'direct', choice: 'auto', why: '', isSwitching: false, isBandOpen: false,
} as Headroom)
const stats = atom({ plugin: 'headroom-session', key: 'stats' } as const, {
  isLoading: false, text: '', updatedAt: '',
} as Stats)

let home = ''
let lastStart = 0
let starting: Promise<boolean> | null = null

async function homeDir($: EngineInterface): Promise<string> {
  if (!home) home = (await $.env.get('HOME')) ?? ''
  return home
}

const settingsFile = (h: string) => `${h}/.config/headroom-session/settings.json`
const logFile = (h: string) => `${h}/.headroom/logs/headroom-session-proxy.log`

async function firstExisting($: EngineInterface, paths: string[]): Promise<string | null> {
  for (const p of paths) {
    if (await $.fs.exists(p)) return p
  }
  return null
}

const isMac = ($: EngineInterface) => $.fs.exists('/bin/launchctl')

async function headroomBin($: EngineInterface): Promise<string | null> {
  const h = await homeDir($)
  return firstExisting($, [`${h}/.local/bin/headroom`, '/opt/homebrew/bin/headroom', '/usr/local/bin/headroom'])
}

async function uvBin($: EngineInterface): Promise<string | null> {
  const h = await homeDir($)
  return firstExisting($, [`${h}/.local/bin/uv`, `${h}/.cargo/bin/uv`, '/opt/homebrew/bin/uv', '/usr/local/bin/uv'])
}

async function readIsOn($: EngineInterface): Promise<boolean> {
  try {
    return JSON.parse(await $.fs.read(settingsFile(await homeDir($)))).on !== false
  } catch {
    return true
  }
}

async function writeIsOn($: EngineInterface, isOn: boolean) {
  const h = await homeDir($)
  await $.process.run(['/bin/mkdir', '-p', `${h}/.config/headroom-session`, `${h}/.headroom/logs`])
  await $.fs.write(settingsFile(h), JSON.stringify({ on: isOn }) + '\n')
}

async function curl($: EngineInterface, path: string, seconds = 1): Promise<string | null> {
  try {
    const r = await $.process.run(['/usr/bin/curl', '-sf', '-m', String(seconds), `${PROXY}${path}`], { timeoutMs: (seconds + 2) * 1000 })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}

// Left alone: SDK / scripted runs, and sessions launched against another
// endpoint (a different provider or gateway).
async function isManaged($: EngineInterface): Promise<boolean> {
  const entry = (await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? ''
  if (entry.startsWith('sdk')) return false
  const base = ((await $.env.get('ANTHROPIC_BASE_URL')) ?? '').replace(/\/+$/, '')
  return base === '' || base === PROXY || base === DIRECT
}

const healthy = async ($: EngineInterface) => (await curl($, '/health')) !== null

async function hasProfile($: EngineInterface): Promise<boolean> {
  return $.fs.exists(`${await homeDir($)}/.headroom/deploy/${PROFILE}`)
}

// Starts the proxy: through headroom's own manager when `headroom init` set one
// up, otherwise as a launchd job (detached from every session), telemetry off.
async function startProxy($: EngineInterface, force = false): Promise<boolean> {
  if (starting) return starting
  if (await healthy($)) return true
  if (!force && Date.now() - lastStart < RETRY_START_MS) return false
  const bin = await headroomBin($)
  if (!bin || !(await isMac($))) return false
  lastStart = Date.now()
  starting = (async () => {
    try {
      const h = await homeDir($)
      await $.process.run(['/bin/mkdir', '-p', `${h}/.headroom/logs`])
      if (await hasProfile($)) {
        await $.process.run([bin, 'install', 'start', '--profile', PROFILE], { timeoutMs: 120000 })
      } else {
        await $.process.run(['/bin/launchctl', 'remove', LABEL])
        const cmd = `HEADROOM_BEACON=off DO_NOT_TRACK=1 HEADROOM_TELEMETRY=off exec '${bin}' proxy ` +
          `--host 127.0.0.1 --port ${PORT} --mode token --no-telemetry >> '${logFile(h)}' 2>&1`
        await $.process.run(['/bin/launchctl', 'submit', '-l', LABEL, '--', '/bin/sh', '-c', cmd])
      }
      for (let i = 0; i < 240; i++) {
        if (await healthy($)) return true
        await $.clock.sleep(500)
      }
      return false
    } catch {
      return false
    } finally {
      starting = null
    }
  })()
  return starting
}

async function stopProxy($: EngineInterface) {
  try {
    await $.process.run(['/bin/launchctl', 'remove', LABEL])
  } catch { /* not loaded */ }
  const bin = await headroomBin($)
  if (bin && (await hasProfile($))) {
    try {
      await $.process.run([bin, 'install', 'stop', '--profile', PROFILE], { timeoutMs: 60000 })
    } catch { /* already stopped */ }
  }
}

// Decides this session's route and records it for the footer and the bar.
async function apply($: EngineInterface): Promise<Headroom> {
  const cur = await read($, headroom)
  if (cur.setup === 'installing') {
    showStatus($, cur)
    return cur
  }
  const isOn = await readIsOn($)
  const setup: Headroom['setup'] = !(await isMac($)) ? 'unsupported' : (await headroomBin($)) ? 'ready' : 'missing'
  let route: Headroom['route'] = 'direct'
  let why: string
  let isProxyDown = false
  if (!(await isManaged($))) {
    const next: Headroom = { ...cur, isOn, setup, route: 'direct', why: 'scripted run or another provider: left as launched' }
    await update($, headroom, () => next)
    $.ui.status(undefined)
    return next
  }
  if (setup === 'unsupported') {
    why = 'headroom-session works on macOS only'
  } else if (setup === 'missing') {
    why = 'headroom is not set up yet'
  } else if (!isOn) {
    why = 'headroom is turned off'
  } else if (cur.choice === 'off') {
    why = 'this session goes direct'
  } else if (await startProxy($)) {
    route = 'proxy'
    why = 'compressing through the proxy'
  } else {
    why = 'proxy is not healthy; going direct so Claude keeps working'
    isProxyDown = true
  }
  // Compare with the session's real base URL, not the saved state: a resumed
  // or restarted session keeps the saved route but starts from its launch env.
  const want = route === 'proxy' ? PROXY : DIRECT
  const base = ((await $.env.get('ANTHROPIC_BASE_URL')) ?? '').replace(/\/+$/, '')
  if (base !== want) {
    let deny = ''
    try {
      const r = await $.env.set('ANTHROPIC_BASE_URL', want)
      if (r.deny) deny = r.deny
    } catch (err) {
      deny = err instanceof Error ? err.message : String(err)
    }
    if (deny) {
      route = base === PROXY ? 'proxy' : 'direct'
      why = route === 'proxy'
        ? 'started on the proxy; this session cannot switch'
        : `this session cannot switch routes (${deny}); ask your admin to install headroom-session for your organization`
    }
  }
  const next: Headroom = { ...cur, isOn, setup, route, why, isProxyDown: isProxyDown && route === 'direct' }
  await update($, headroom, () => next)
  showStatus($, next)
  return next
}

async function setChoice($: EngineInterface, choice: Headroom['choice']) {
  await update($, headroom, h => ({ ...h, choice }))
  const h = await apply($)
  $.ui.toast(h.route === 'proxy' ? 'Headroom: this session uses the proxy' : 'Headroom: this session goes direct')
}

async function setGlobal($: EngineInterface, isOn: boolean) {
  await update($, headroom, h => ({ ...h, isSwitching: true }))
  $.ui.status('Headroom (switching…)')
  await writeIsOn($, isOn)
  let ok = true
  if (isOn) ok = await startProxy($, true)
  else await stopProxy($)
  await update($, headroom, h => ({ ...h, isSwitching: false, choice: 'auto' as const }))
  const h = await apply($)
  $.ui.toast(!isOn ? 'Headroom turned off'
    : ok ? 'Headroom turned on'
    : `Headroom: the proxy did not start (${h.why}). Log: ~/.headroom/logs/headroom-session-proxy.log`)
}

// One-click setup: uv, then headroom-ai, then the proxy. Each step runs only if
// needed, so running it again upgrades or repairs.
async function runSetup($: EngineInterface): Promise<string> {
  if (!(await isMac($))) {
    await update($, headroom, h => ({ ...h, setup: 'unsupported' as const }))
    return 'headroom-session works on macOS only.'
  }
  const step = async (setupStep: string) => {
    await update($, headroom, h => ({ ...h, setup: 'installing' as const, setupStep, isBandOpen: true, isBandHidden: false }))
    showStatus($, await read($, headroom))
  }
  const fail = async (msg: string) => {
    await update($, headroom, h => ({ ...h, setup: 'missing' as const, setupStep: msg }))
    await apply($)
    $.ui.toast(`Headroom setup stopped: ${msg}`)
    return `Headroom setup stopped: ${msg}`
  }
  const tail = (s: string) => s.trim().split('\n').slice(-2).join(' ').slice(0, 200)
  try {
    const h = await homeDir($)
    let uv = await uvBin($)
    if (!uv) {
      const brew = await firstExisting($, ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'])
      if (brew) {
        await step('Installing uv with Homebrew…')
        const r = await $.process.run([brew, 'install', 'uv'], { timeoutMs: 600000 })
        if (r.exitCode !== 0) return fail(`brew install uv failed: ${tail(r.stderr || r.stdout)}`)
      } else {
        await step('Installing uv from astral.sh…')
        const r = await $.process.run(['/bin/sh', '-c', 'curl -LsSf https://astral.sh/uv/install.sh | UV_NO_MODIFY_PATH=1 sh'], { timeoutMs: 600000 })
        if (r.exitCode !== 0) return fail(`the uv installer failed: ${tail(r.stderr || r.stdout)}`)
      }
      uv = await uvBin($)
      if (!uv) return fail('uv installed but was not found in ~/.local/bin, /opt/homebrew/bin or /usr/local/bin')
    }
    const had = await headroomBin($)
    await step(had ? 'Upgrading headroom…' : 'Installing headroom (a few minutes the first time)…')
    const r = await $.process.run([uv, 'tool', had ? 'upgrade' : 'install', 'headroom-ai'], { timeoutMs: 600000 })
    if (r.exitCode !== 0) return fail(`uv tool ${had ? 'upgrade' : 'install'} headroom-ai failed: ${tail(r.stderr || r.stdout)}`)
    if (!(await headroomBin($))) return fail(`headroom installed but ${h}/.local/bin/headroom is missing`)
    await step('Starting the proxy (the first start can take a minute)…')
    await writeIsOn($, true)
    const up = await startProxy($, true)
    await update($, headroom, s => ({ ...s, setup: 'ready' as const, setupStep: '', choice: 'auto' as const }))
    const s = await apply($)
    const msg = up
      ? `Headroom is set up: this session ${s.route === 'proxy' ? 'now uses the proxy' : `goes direct (${s.why})`}.`
      : 'Headroom is installed, but the proxy did not get healthy. Log: ~/.headroom/logs/headroom-session-proxy.log'
    $.ui.toast(msg)
    return msg
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
}

// Mobile and the IDE have no SessionMode footer, so there the bar is open by
// default (once headroom is set up) to keep its buttons reachable; Hide sticks.
const hasNoFooter = (surface: string) => surface === 'mobile' || surface === 'vscode'

function isBandShown(st: Headroom, surface: string): boolean {
  if (st.isBandOpen) return true
  const isSetUp = st.setup === 'ready' || st.setup === 'installing'
  return hasNoFooter(surface) && isSetUp && st.isBandHidden !== true
}

// Flips the bar from what was showing: on a footerless surface a closed-by-default
// bar counts as open, so the first press hides it.
const toggleBand = ($: EngineInterface, surface = 'desktop') => update($, headroom, h => {
  const isOpen = !isBandShown(h, surface)
  return { ...h, isBandOpen: isOpen, isBandHidden: !isOpen }
})

const num = (n: unknown) => (typeof n === 'number' ? Math.round(n).toLocaleString('en-US') : 'n/a')
const usd = (n: unknown) => (typeof n === 'number' ? `$${n.toFixed(2)}` : 'n/a')
const pct = (w: { utilization_pct?: number | null } | undefined) =>
  w && typeof w.utilization_pct === 'number' ? `${Math.round(w.utilization_pct)}%` : 'n/a'

async function loadStats($: EngineInterface) {
  await update($, stats, s => ({ ...s, isLoading: true }))
  let text = 'The proxy is not running, so there are no stats.'
  const raw = await curl($, '/stats', 3)
  if (raw) {
    try {
      const d = JSON.parse(raw)
      const sum = d.summary ?? {}
      const life = d.persistent_savings?.lifetime ?? {}
      const sub = d.subscription_window?.latest
      text = [
        'Since the proxy started',
        `  requests          ${num(sum.api_requests)}`,
        `  tokens saved      ${num(sum.compression?.total_tokens_removed)}`,
        `  cost saved        ${usd(sum.cost?.total_saved_usd)} (${sum.cost?.savings_pct ?? 'n/a'}%)`,
        '',
        'All time',
        `  requests          ${num(life.requests)}`,
        `  tokens saved      ${num(life.tokens_saved)}`,
        `  compression saved ${usd(life.compression_savings_usd)}`,
        '',
        sub ? `Subscription: 5-hour window ${pct(sub.five_hour)} · 7-day ${pct(sub.seven_day)}`
          : 'Subscription usage appears after a few messages go through the proxy.',
        `Dashboard: ${PROXY}/dashboard`,
      ].join('\n')
    } catch {
      text = 'The proxy answered, but its stats could not be read.'
    }
  }
  const now = new Date()
  const updatedAt = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  await update($, stats, () => ({ isLoading: false, text, updatedAt }))
}

async function openStats($: EngineInterface) {
  await $.ui.open({ id: STATS_PANE, title: 'Headroom stats', focus: true, closeOnEscape: true, holdToasts: true })
  await loadStats($)
}

function footerLabel(st: Headroom): string {
  if (st.setup === 'installing') return 'Headroom (setting up…)'
  if (!st.isOn) return 'Headroom (Off)'
  if (st.route === 'proxy') return 'Headroom (On)'
  return `Headroom (On, ${st.isProxyDown ? 'proxy down' : 'direct'})`
}

// The status line under the prompt, shown on every surface (mobile and the IDE
// have no footer button). Quiet until headroom is set up.
function showStatus($: EngineInterface, st: Headroom) {
  const isSetUp = st.setup === 'ready' || st.setup === 'installing'
  $.ui.status(isSetUp ? footerLabel(st) : undefined)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'headroom',
      description: 'Headroom: /headroom (show or hide the bar), /headroom setup | on | off | stats | status',
    })
    // Quiet until set up: people who have not installed headroom see no button;
    // /headroom setup is how they opt in.
    void apply($).catch(() => undefined)
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await apply($).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'headroom' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === '') {
      await toggleBand($)
      return { text: 'Headroom bar toggled.' }
    }
    if (arg === 'stats') {
      await openStats($)
      return { text: 'Headroom stats opened.' }
    }
    if (arg === 'setup') return { text: await runSetup($) }
    if (arg === 'on' || arg === 'off') {
      await setGlobal($, arg === 'on')
    } else if (arg !== 'status') {
      return { text: 'Usage: /headroom, or /headroom setup | on | off | stats | status' }
    }
    const h = await apply($)
    if (h.setup === 'missing') return { text: `Headroom is not set up on this Mac. Run /headroom setup. ${SETUP_HELP}` }
    return { text: `Headroom (${h.isOn ? 'On' : 'Off'}) – this session ${h.route === 'proxy' ? 'uses the proxy' : 'goes direct'}: ${h.why}.` }
  })

  // Footer button: "Headroom (On)". Click shows or hides the bar.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const st = await read($, headroom)
    if (st.setup !== 'ready' && st.setup !== 'installing') return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" alignItems="center" columnGap={1}>
        {e.props.modes.length > 0 && <Text dimColor>{e.props.modes.join(' & ')}</Text>}
        <Button key="headroom" label={footerLabel(st)} plain onPress={() => toggleBand($, e.surface)} />
      </Box>
    )
  })

  // The bar above the prompt, only while toggled open.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const st = await read($, headroom)
    if (e.props.hasSurvey || !isBandShown(st, e.surface)) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    if (st.setup === 'missing' || st.setup === 'installing' || st.setup === 'unsupported') {
      return (
        <Box flexDirection="row" alignItems="center" columnGap={1} flexWrap="wrap">
          <Text weight="semibold">Headroom</Text>
          <Text dimColor>
            – {st.setup === 'installing' ? st.setupStep || 'setting up…'
              : st.setup === 'unsupported' ? 'works on macOS only'
              : st.setupStep ? st.setupStep : `saves tokens by compressing context locally. ${SETUP_HELP}`}
          </Text>
          {st.setup === 'missing' && <Button key="setup" label="Set up" plain onPress={() => { void runSetup($) }} />}
          <Button key="hide" label="Hide" plain onPress={() => toggleBand($, e.surface)} />
        </Box>
      )
    }

    const viaProxy = st.route === 'proxy'
    return (
      <Box flexDirection="row" alignItems="center" columnGap={1} flexWrap="wrap">
        <Text weight="semibold">Headroom</Text>
        <Text color={viaProxy ? 'text-accent' : 'text-muted'}>({st.isOn ? 'On' : 'Off'})</Text>
        <Text dimColor>– {st.isSwitching ? 'switching…' : viaProxy ? 'this session via proxy' : st.why || 'this session direct'}</Text>
        {st.isOn && !st.isSwitching && (
          viaProxy
            ? <Button key="direct" label="Go direct" plain onPress={() => setChoice($, 'off')} />
            : <Button key="proxy" label="Use proxy" plain onPress={() => setChoice($, 'auto')} />
        )}
        {!st.isSwitching && (
          st.isOn
            ? <Button key="off" label="Turn off" plain onPress={() => setGlobal($, false)} />
            : <Button key="on" label="Turn on" plain onPress={() => setGlobal($, true)} />
        )}
        <Button key="stats" label="Stats" plain onPress={() => openStats($)} />
        <Button key="hide" label="Hide" plain onPress={() => toggleBand($, e.surface)} />
      </Box>
    )
  })

  // The stats dialog (Escape closes it).
  on('ui.render', { component: 'Pane', requestId: STATS_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const s = await read($, stats)
    return (
      <Box flexDirection="column" rowGap={1} padding={1}>
        <Text weight="semibold">Headroom savings{s.updatedAt ? `  (updated ${s.updatedAt})` : ''}</Text>
        {s.isLoading && s.text === '' ? <Text dimColor>Loading…</Text> : <Text mono>{s.text}</Text>}
        <Box flexDirection="row" columnGap={2}>
          <Button key="refresh" label={s.isLoading ? 'Refreshing…' : 'Refresh'} onPress={() => loadStats($)} />
          <Button key="close" label="Close" role="dismiss" onPress={() => $.ui.close({ id: STATS_PANE })} />
        </Box>
      </Box>
    )
  })
}
