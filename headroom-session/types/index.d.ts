export type Headroom = {
  /** headroom is on for all sessions (kept in ~/.config/headroom-session/settings.json) */
  isOn: boolean
  /** where this session's requests go right now */
  route: 'proxy' | 'direct'
  /** this session's override: follow the global setting, or go direct */
  choice: 'auto' | 'off'
  /** one line: why the route is what it is */
  why: string
  /** a start, stop or setup is running */
  isSwitching: boolean
  /** the band above the prompt is shown */
  isBandOpen: boolean
  /** the person hid the band; keeps it closed on surfaces where it opens by default (mobile, IDE) */
  isBandHidden?: boolean
  /** headroom is on but the proxy is not healthy, so this session went direct */
  isProxyDown?: boolean
  /** ready: headroom installed; missing: not installed; installing: setup running; unsupported: not macOS */
  setup?: 'ready' | 'missing' | 'installing' | 'unsupported'
  /** the setup step running now, or the last setup error */
  setupStep?: string
}

export type Stats = {
  isLoading: boolean
  text: string
  updatedAt: string
}

declare module 'claude-code' {
  interface PluginState {
    'headroom-session': { headroom: Headroom; stats: Stats }
  }
}
