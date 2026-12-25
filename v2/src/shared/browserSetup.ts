import { atLeast } from './checkins'
import { record, string } from './identity'

// The requests a main bot gets to put in the browser add-on. They match the iPhone app
// word for word except for the device name, so both start the same work.
const source = 'mrcharlesiv/hermes-hq-plugins/hermes-hq-browser'
/** The add-on version whose popups, sign-in windows and page boxes this app can show. */
export const wantedVersion = '3.13.2'

export const browserInstallPrompt = `Please install Hermes HQ's browser plugin on this Hermes, so I can watch a bot's browser from my Mac and take it over when it needs me. Do it yourself with your terminal tools; ask me only for what you can't do.

1. This plugin used to be called dispatch-browser. If hermes plugins list shows dispatch-browser for the main profile, remove it first so two copies never both run: note which platform_toolsets lists in the main config.yaml include browser, run hermes plugins remove dispatch-browser, and if that took browser out of any of those lists, put it back. Leave its copies in other profiles alone: the new plugin switches them off itself and keeps each bot's browser.

2. Install it once, for the main profile: run hermes plugins install ${source} --enable. Once the server restarts, the plugin adds itself to every other bot profile (and to bots made later) and gives each bot a Chrome of its own, so don't install it per profile. If it says hermes-hq-browser is already installed, run the same command again with --force added, to replace the older copy. If Hermes's security scan blocks the install, stop and show me what it found. Don't work around the scan.

3. An older test version of this plugin replaced the bots' browser tools with a Chrome extension. If any config.yaml on this computer (the main one and each profile's) has plugins.entries.dispatch-browser.granted_capabilities, remove that entry, and if its browser.backend is 'off', ask me what it was before changing it. Leave everything else in those files alone.

4. Check it: hermes plugins list --enabled must list hermes-hq-browser, version 3.4 or newer, and not dispatch-browser. Each bot's browser is a headless Google Chrome (or Chromium): if neither is installed on this computer, tell me.

5. Hermes loads a plugin's web routes only when its web server starts, and its hooks when a gateway starts, so restart the server Hermes HQ connects to (hermes dashboard or hermes serve) and the messaging gateway if one runs. Find how each runs first (whether a launchd, systemd or other service manages it), then restart it the same way, keeping its arguments and profile. Restarting ends this chat's connection for a moment, so tell me before you do it, and schedule the restart in the background to start about 15 seconds after your reply, so it survives this chat (for example nohup sh -c 'sleep 15; <restart command>' >/dev/null 2>&1 &). It must run exactly once: never schedule it with launchctl submit, a LaunchAgent, cron, a systemd timer or anything else that starts it again, because a restart that repeats keeps Hermes down and locks me out. Don't restart anything else.

When you're done, tell me in a sentence or two what you did.`

export const browserUpdatePrompt = `Please update Hermes HQ's browser plugin (hermes-hq-browser) on this Hermes to version ${wantedVersion} or newer, so popups, sign-in windows and boxes a page shows reach my Mac when I take over a bot's browser. Do it yourself with your terminal tools; ask me only for what you can't do.

1. Update it for the main profile only: run hermes plugins update hermes-hq-browser. If that can't update it, run hermes plugins install ${source} --enable --force instead. Once the server restarts, the plugin copies itself to every other bot profile, so don't update it per profile. If Hermes's security scan blocks it, stop and show me what it found. Don't work around the scan.

2. Check it: hermes plugins list --enabled must list hermes-hq-browser, version ${wantedVersion} or newer.

3. Hermes loads a plugin's web routes only when its web server starts, so restart the server Hermes HQ connects to (hermes dashboard or hermes serve). Find how it runs first (whether a launchd, systemd or other service manages it), then restart it the same way, keeping its arguments and profile. Restarting ends this chat's connection for a moment, so tell me before you do it, and schedule the restart in the background to start about 15 seconds after your reply, so it survives this chat (for example nohup sh -c 'sleep 15; <restart command>' >/dev/null 2>&1 &). It must run exactly once: never schedule it with launchctl submit, a LaunchAgent, cron, a systemd timer or anything else that starts it again, because a restart that repeats keeps Hermes down and locks me out. Don't restart anything else.

When you're done, tell me in a sentence or two what you did.`

/** Hermes Cloud runs each bot's browser somewhere this app can't show live. */
export function isHermesCloud(address: string | undefined) {
  const url = address ? URL.parse(address) : null
  return url?.protocol === 'https:' && url.hostname.toLowerCase().endsWith('.agents.nousresearch.com')
}

/** The host name that tells which Hermes Cloud agent a gateway is. */
export function cloudAgentHost(address: string | undefined) {
  return isHermesCloud(address) ? new URL(address!).hostname.toLowerCase() : undefined
}

export type BrowserHealth =
  { setup: 'missing' | 'old' | 'ready' } | { setup: 'off'; fixable: boolean; reason?: string }

/** What the add-on's /health says. An add-on switches itself off when Hermes changed something it reads. */
export function browserHealth(health: Record<string, unknown>): BrowserHealth {
  const current = health.protocol === 3
  if (health.installed === true)
    return { setup: current && record(health.features).control === true ? 'ready' : 'old' }
  const drift = Array.isArray(health.drift) ? health.drift : []
  const lacks =
    typeof health.missing === 'string'
      ? health.missing.trim()
      : Array.isArray(health.missing)
        ? health.missing.length
        : health.missing
  if (current && !lacks && drift.length) {
    // A Python error's name in brackets says nothing to a person.
    const reason = drift
      .map((item) =>
        string(item)
          .replace(/[\x00-\x1f\x7f]/g, ' ')
          .replace(/\s*\((?:[A-Za-z_][\w.]*)?(?:Error|Exception|Warning)\b[^()]*\)/g, '')
          .trim(),
      )
      .filter(Boolean)
      .join('; ')
      .replace(/\.+$/, '')
    return {
      setup: 'off',
      fixable: !atLeast(string(health.version).trim(), wantedVersion),
      ...(reason ? { reason: reason.length > 240 ? reason.slice(0, 239).trim() + '…' : reason } : {}),
    }
  }
  return { setup: typeof health.protocol === 'number' ? 'old' : 'missing' }
}
