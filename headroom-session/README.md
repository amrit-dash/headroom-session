# headroom-session

Sends your Claude Code sessions (desktop app Code tab, terminal, VS Code / Cursor) through [headroom](https://pypi.org/project/headroom-ai/), a proxy that runs on your own Mac at `127.0.0.1:8787` and compresses context before it reaches Anthropic. Fewer tokens per request means your plan's limits go further.

macOS only.

## Getting started

1. Get the plugin. If your admin has turned it on for your organization, you already have it. Otherwise run `/plugin install headroom-session --marketplace amrit-dash/headroom-session`.
2. In a new Claude Code session, type `/headroom setup`. Until you do, the plugin stays out of sight: no footer button, and your sessions go direct as before.
3. Setup runs these steps, skipping any that are already done:
   - installs [uv](https://docs.astral.sh/uv/), using Homebrew if you have it and the official installer otherwise;
   - runs `uv tool install headroom-ai`, which goes into `~/.local/bin`;
   - starts the proxy as a background job with headroom's telemetry turned off.

   The first install takes a few minutes. Running setup again upgrades headroom.
4. That's it. The footer button reads **Headroom (On)**, and every message in the session goes through the proxy.

## Day to day

- **Footer button** `Headroom (On)` shows or hides the bar.
- **Bar buttons**:
  - `Go direct` / `Use proxy` changes this session only.
  - `Turn off` / `Turn on` changes all sessions.
  - `Stats` opens a savings view.
  - `Hide` closes the bar.
- **Commands**: `/headroom`, `/headroom setup | on | off | stats | status`.
- **Savings dashboard**: http://127.0.0.1:8787/dashboard

If the proxy stops, the session goes direct so Claude keeps working. The mod restarts the proxy on a later message.

## Where things live

All files go in default locations in your home folder. The mod writes nothing to shell profiles or Claude settings files.

| What | Where |
| --- | --- |
| headroom | `~/.local/bin/headroom` (uv tool) |
| on/off setting | `~/.config/headroom-session/settings.json` |
| proxy log | `~/.headroom/logs/headroom-session-proxy.log` |
| headroom data and stats | `~/.headroom/` |
| background job | launchd `com.headroom-session.proxy` |

If you ran `headroom init` yourself, the mod starts and stops that deployment (profile `init-user`) instead of its own job.

## Troubleshooting

- **"this session cannot switch routes"**: the mod is installed as a personal plugin. Your organization's policy only lets an organization-installed plugin change where Claude sends requests. Ask your admin to install headroom-session for you from the organization library.
- **Proxy not healthy**: check the log above, or run `curl http://127.0.0.1:8787/health`.
- **Uninstall**:
  1. Run `/headroom off`.
  2. Remove the plugin.
  3. Optionally run `uv tool uninstall headroom-ai`.

## For admins

This mod changes `ANTHROPIC_BASE_URL` per session to `http://127.0.0.1:8787`, only for people who ran `/headroom setup`. Where an organization manages Claude Code, only a plugin that counts as the organization's may change it, so turning it on from the claude.ai plugin library is not enough. Add it to Claude Code managed settings (claude.ai admin settings, Claude Code, Managed settings):

```json
{
  "extraKnownMarketplaces": {
    "headroom-tools": {
      "source": { "source": "github", "repo": "amrit-dash/headroom-session", "ref": "v2.1.0" }
    }
  },
  "enabledPlugins": { "headroom-session@headroom-tools": true },
  "appendPlugins": ["headroom-session@headroom-tools"]
}
```

Merge these keys into any managed settings you already have. `appendPlugins` runs it after users' own mods and leaves the built-in guard as it is. People who never run `/headroom setup` see nothing and their requests go direct. Requests still go to Anthropic under each person's own login: headroom compresses the request on their Mac and forwards it. See [Manage mods for your organization](https://code.claude.com/docs/en/plugins/mods/admin).
