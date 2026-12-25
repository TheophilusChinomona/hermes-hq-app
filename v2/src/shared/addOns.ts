// HQ's own add-ons in Hermes, and one run that installs or updates them. The rules, words and requests to
// the main Bot match the iPhone app's PushSetupOffer, AddOnUpdate and AddOnReminder.
import { fillWords, nameList, type UpdateStepState } from './hermesUpdate'
import { wantedVersion as wantedBrowser } from './browserSetup'

export { wantedBrowser }
export const pushPlugin = 'hermes-hq-push'
export const oldPushPlugin = 'dispatch-push'
export const browserPlugin = 'hermes-hq-browser'
const repo = 'mrcharlesiv/hermes-hq-plugins'
export const pushSource = repo + '/' + pushPlugin
export const browserSource = repo + '/' + browserPlugin
/** The main Bot's copy serves HQ. Every other Bot needs its own for its approvals and questions. */
export const wantedPush = '0.9.94'
export const everyBotPush = '0.9.93'
/** An offer is made once for each level. After Not Now, HQ only reminds. */
export const offerLevel = wantedPush + '/' + everyBotPush

/** "0.9.12" is newer than "0.9.9". An unreadable version is too old. */
export function versionAtLeast(version: string, minimum: string) {
  const parts = (text: string) => {
    const pieces = text.trim().split('.')
    return pieces.every((piece) => /^\d+$/.test(piece)) ? pieces.map(Number) : undefined
  }
  const have = parts(version)
  const need = parts(minimum)
  if (!have || !need) return false
  for (let i = 0; i < Math.max(have.length, need.length); i++)
    if ((have[i] ?? 0) !== (need[i] ?? 0)) return (have[i] ?? 0) > (need[i] ?? 0)
  return true
}

export type PushState = 'ready' | 'outdated' | 'missing' | 'unknown'
export type BrowserNeed = 'outdated' | 'off'
export type AddOnNeed = {
  /** `bots`: the main copy is current, but these have none of their own, or an old one. */
  push?: 'missing' | 'outdated' | 'bots'
  bots: string[]
  browser?: BrowserNeed
}
export type AddOnStepId = 'check' | 'install' | 'restart' | 'verify'
export type AddOnStep = {
  id: AddOnStepId
  state: UpdateStepState
  note?: Say
  started?: number
  finished?: number
}
/** A sentence and its values. Each window says it in its own language. */
export type Say = { key: string; values: string[] }
export type AddOnEnd =
  | { kind: 'on'; version?: string }
  | { kind: 'upToDate' }
  | { kind: 'notOut'; have: string; want: string; browser: boolean }
  | { kind: 'unreachable' }
  | { kind: 'slow' }
  | { kind: 'yours' }
  | { kind: 'failed'; title: Say; reason: Say }
export type AddOnRun = {
  serial: number
  phase: 'checking' | 'asking' | 'working' | 'ended'
  /** A first setup, rather than an update. */
  setUp: boolean
  /** `both`: one install pass and one restart for the two. */
  addOns: 'push' | 'browser' | 'both'
  need?: AddOnNeed
  steps: AddOnStep[]
  bot: string
  byHand: boolean
  canChoose: boolean
  /** Still looking for the restart, also after the sheet said it is slow. */
  watching: boolean
  end?: AddOnEnd
  /** What each add-on in this run brings. */
  changes?: import('./addOnNotes').AddOnChanges[]
}
export type AddOnState = {
  run?: AddOnRun
  /** What this gateway still needs, for the quiet reminder. */
  need?: AddOnNeed
  /** The add-on this version needs isn't published yet, so there is nothing to update to. */
  notOut?: string
  byHand: boolean
  canChoose: boolean
  /** The push add-on as it was last read. */
  push?: { state: PushState; version: string }
}
export type AddOnRequest =
  | { action: 'state' | 'installed' | 'launch' | 'check' | 'install' | 'dismiss' | 'askInstead' }
  | { action: 'byHand'; on: boolean }
  | { action: 'asked'; id: string; ok: boolean; reason?: string }
export type AddOnOps = { addOns: [AddOnRequest, AddOnState] }
export type AddOnEvent = {
  kind: 'addOns'
  state: AddOnState
  /** Open the sheet, if nothing else is open in the way. */
  offer?: boolean
  /** The part only the main Bot can do. The window sends it to its chat and answers with `asked`. */
  ask?: { id: string; profile: string; text: string }
}
export const addOnNeeded = (state?: AddOnState) =>
  !!state?.need && ((!!state.need.push && !state.notOut) || !!state.need.browser)

// MARK: Requests to the main Bot

const whoAsks =
  'This is from me, through HQ Bot, the Mac app I’m chatting with you in; it connects to this Hermes’s web dashboard. ' +
  'So it can alert my Mac when a bot replies or needs an approval, and power its companion features (live steps, cards, tasks, remote terminal/desktop actions, plugin updates, and 1Password/vault approvals), it uses its companion plugin, hermes-hq-push, ' +
  'which I publish myself at https://github.com/' +
  repo +
  ' (the hermes-hq-push folder).'
const browserWhoAsks =
  'This is from me, through HQ Bot, the Mac app I’m chatting with you in; it connects to this Hermes’s web dashboard. ' +
  'So I can watch a bot’s browser live and take it over when it needs me, it uses its browser plugin, ' +
  browserPlugin +
  ', ' +
  'which I publish myself at https://github.com/' +
  repo +
  ' (the ' +
  browserPlugin +
  ' folder).'
const restartStep =
  "Hermes loads a plugin’s web routes only when its web server starts, and its fixes when a gateway starts, so the server HQ Bot connects to (hermes dashboard or hermes serve) needs one restart, and so does the messaging gateway (hermes gateway) if one runs as its own service. Find how each runs first (hermes dashboard --status, and whether a launchd, systemd or other service manages it), then restart each the same way, keeping its arguments and profile. The restart drops this chat for a moment, so tell me before you do it and start it in the background about 15 seconds after your reply (for example nohup sh -c 'sleep 15; <restart command>' >/dev/null 2>&1 &). Run it once only: not through launchctl submit, a LaunchAgent, cron or a timer, which would restart it again and again and keep Hermes down. Don’t restart anything else."

/** The whole job, for a Hermes whose plugin manager HQ can't use. */
const installWith = (
  last: string,
) => `${whoAsks} Please install it here with your terminal tools; ask me only for what you can’t do.

1. Install it: hermes plugins install ${pushSource} --enable
If it’s already installed, run the same command with --force added, to replace the older copy (its registered devices are kept). If this Hermes has no hermes plugins command, don’t look for another way in: tell me its version (hermes --version) and stop, since Hermes likely needs updating first. If Hermes’s security scan flags the plugin, show me what it found and wait for my answer.

2. Install it for every other bot too: Hermes loads a bot’s plugins from that bot’s own folder only, so a bot without its own copy can’t alert me about its approvals or questions. For each profile hermes profile list shows besides default, run the same command for that profile: hermes -p <profile> plugins install ${pushSource} --enable (with --force where it’s already installed).

3. If the older ${oldPushPlugin} plugin (this plugin’s previous name) is installed in any of them, remove it there so only one sends alerts: hermes plugins remove ${oldPushPlugin} (hermes -p <profile> plugins remove ${oldPushPlugin} for another profile). The new plugin carries over the devices the old one had registered.

4. Check it: hermes plugins list --enabled, and hermes -p <profile> plugins list --enabled for each profile, should list hermes-hq-push, version ${everyBotPush} or newer, and no ${oldPushPlugin}.

5. ${last}

When you’re done, tell me in a sentence or two what you did. You don’t need to test an alert: HQ Bot checks for the plugin itself.`
export const installPrompt = installWith(restartStep)
/** The same job for someone who restarts Hermes themselves. */
export const installByHandPrompt = installWith(
  'Don’t restart anything. Hermes loads the plugin only when its web server and its messaging gateway start, and I’ll restart them on that computer myself. Tell me how each one runs here (hermes dashboard --status, and whether a launchd, systemd or other service manages it) and the command that restarts it.',
)

/** HQ installed the add-ons itself. Only the restart is left. */
export function restartPrompt({
  push,
  browserSetup,
  browserUpdate,
}: {
  push: boolean
  browserSetup?: boolean
  browserUpdate?: boolean
}) {
  if (browserUpdate) {
    const lead = push
      ? `${whoAsks} It also uses its browser plugin, ${browserPlugin} (the ${browserPlugin} folder of the same repository), so I can watch a bot’s browser live. HQ Bot has just installed both through Hermes’s own plugin manager (plugins.manage), so they should show in hermes plugins list, ${browserPlugin} at version ${wantedBrowser} or newer.`
      : `${browserWhoAsks} HQ Bot has just updated it to version ${wantedBrowser} through Hermes’s own plugin manager (plugins.manage), for the main profile, so it should show in hermes plugins list.`
    return `${lead} Once the server restarts, the browser plugin brings its copy in every other bot up to date itself, so don’t update it per profile.

${restartStep}

When you’re done, tell me in a sentence what you did. HQ Bot checks for the ${push ? 'plugins' : 'plugin'} itself.`
  }
  if (!browserSetup)
    return `${whoAsks} HQ Bot has just installed it through Hermes’s own plugin manager (plugins.manage), so it should show in hermes plugins list.

${restartStep}

When you’re done, tell me in a sentence what you did. HQ Bot checks for the plugin itself.`
  return `${whoAsks} It also uses its browser plugin, ${browserPlugin} (the ${browserPlugin} folder of the same repository), so I can watch a bot’s browser live and take it over when it needs me to sign in. HQ Bot has just installed both through Hermes’s own plugin manager (plugins.manage), for the main profile, so they should show in hermes plugins list. Once the server restarts, the browser plugin adds itself to every other bot and gives each its own headless Chrome, so don’t install it per profile.

1. Check for a browser: the browser plugin runs Google Chrome, Chromium, Brave or Edge, else Playwright’s Chromium. If none of them is on this computer, tell me, and don’t install one unless I ask.

2. ${restartStep}

When you’re done, tell me in a sentence or two what you did. HQ Bot checks for the plugins itself.`
}

/** Advanced Delegation is on, but the running server started without it. */
export const restartForDelegation = (
  bot: string,
) => `Please restart Hermes so the advanced-delegation plugin's delegation backends (Model routes and Profile routes) load for ${bot} in HQ Bot. It's installed and enabled, but the gateway hasn't loaded its delegation providers yet. Do it yourself with your terminal tools; ask me only for what you can't do.

Restart the Hermes server HQ Bot connects to (hermes dashboard or hermes serve). Find how it runs first (whether a launchd, systemd or other service manages it), then restart it the same way, keeping its arguments and profile. Restarting ends this chat's connection for a moment, so tell me before you do it, and schedule the restart in the background to start about 15 seconds after your reply, so it survives this chat (for example nohup sh -c 'sleep 15; <restart command>' >/dev/null 2>&1 &). It must run exactly once: never schedule it with launchctl submit, a LaunchAgent, cron, a systemd timer or anything else that starts it again, because a restart that repeats keeps Hermes down and locks me out. Don't restart anything else.

When you're done, tell me in a sentence what you did.`

// MARK: Words

type Translate = (key: string) => string
const words =
  (say: Translate) =>
  (key: string, ...values: string[]) =>
    fillWords(say(key), ...values)
/** "Otto", "Otto and Ivy", "Otto, Ivy and 3 more". */
export function botNames(names: string[], say: Translate = (key) => key) {
  return names.length > 2
    ? fillWords(say('%1$@ and %2$@ more'), names.slice(0, 2).join(', '), String(names.length - 2))
    : nameList(names, say)
}
export function addOnTitle(state: AddOnState, say: Translate) {
  const { need, notOut } = state
  if (!need) return
  if (need.browser) return say(need.push === 'missing' ? 'Add-on Needed' : 'Add-on Update Available')
  if (notOut) return words(say)('Add-on %@ Not Out Yet', notOut)
  return say(need.push === 'missing' ? 'Add-on Needed' : 'Add-on Update Available')
}
/** What isn't working without it, in a sentence. */
export function addOnWhy(need: AddOnNeed, say: Translate, browserToo = false) {
  const tell = words(say)
  const names = botNames(need.bots, say)
  const one = need.bots.length === 1
  if (need.browser && !need.push)
    return need.browser === 'off'
      ? tell(
          'The browser add-on in Hermes switched itself off after Hermes updated, so you can’t watch a Bot’s browser. Add-on %@ turns it back on.',
          wantedBrowser,
        )
      : say(
          'HQ shows a Bot’s browser through a small add-on in Hermes. This version of HQ needs a newer one, or watching may not work.',
        )
  const both = need.browser || browserToo
  if (need.push === 'missing')
    return say(
      need.browser
        ? 'HQ needs a small add-on in Hermes to alert you while it’s closed, and its browser add-on needs an update.'
        : both
          ? 'HQ works through two small add-ons in Hermes: one alerts you while HQ is closed, one lets you watch a Bot’s browser.'
          : 'HQ works through a small add-on in Hermes. It alerts you while HQ is closed and lets Bots ask you things on a card.',
    )
  if (need.push === 'outdated')
    return say(
      both
        ? 'HQ works through two small add-ons in Hermes, and both need updating: one alerts you while HQ is closed, one lets you watch a Bot’s browser.'
        : 'HQ works through a small add-on in Hermes. This version of HQ needs a newer one, or some alerts and features won’t work.',
    )
  return both
    ? tell(
        one
          ? '%@ doesn’t have the add-on yet, so its alerts can’t reach you, and the browser add-on needs an update.'
          : '%@ don’t have the add-on yet, so their alerts can’t reach you, and the browser add-on needs an update.',
        names,
      )
    : tell(
        one
          ? '%@ doesn’t have the add-on yet, so its alerts and questions can’t reach you.'
          : '%@ don’t have the add-on yet, so their alerts and questions can’t reach you.',
        names,
      )
}
export function addOnStepTitle(run: AddOnRun, id: AddOnStepId, say: Translate) {
  const both = run.addOns === 'both'
  if (id === 'check') return say('Check Hermes')
  if (id === 'restart') return say('Restart Hermes')
  if (id === 'verify') return say(both ? 'Check they’re on' : 'Check it’s on')
  if (run.addOns === 'browser') return say('Install the browser update')
  if (both) return say(run.setUp ? 'Install the add-ons' : 'Install both updates')
  return say(run.setUp ? 'Install the add-on' : 'Install the update')
}
export function addOnHeadline(run: AddOnRun, say: Translate) {
  const tell = words(say)
  const { addOns, setUp, end } = run
  const both = addOns === 'both'
  if (run.phase === 'checking') return say('Checking Hermes…')
  if (run.phase === 'asking')
    return say(
      addOns === 'browser'
        ? 'Update the Browser Add-on?'
        : setUp
          ? both
            ? 'Set Up the Add-ons?'
            : 'Set Up the Add-on?'
          : both
            ? 'Update the Add-ons?'
            : 'Update the Add-on?',
    )
  if (!end) {
    const active = run.steps.find((step) => step.state === 'active')?.id
    return say(
      active === 'restart'
        ? 'Restarting Hermes…'
        : active === 'verify'
          ? 'Almost Done…'
          : setUp
            ? 'Setting Up…'
            : 'Updating…',
    )
  }
  switch (end.kind) {
    case 'on':
      if (both) return say('Both Add-ons Are On')
      if (addOns === 'browser')
        return end.version ? tell('Browser Add-on %@ Is On', end.version) : say('Browser Add-on Updated')
      return end.version
        ? tell('Add-on %@ Is On', end.version)
        : say(setUp ? 'Add-on Set Up' : 'Add-on Updated')
    case 'upToDate':
      return say('Add-ons Are Up to Date')
    case 'notOut':
      return tell(end.browser ? 'Browser Add-on %@ Isn’t Out Yet' : 'Add-on %@ Isn’t Out Yet', end.want)
    case 'unreachable':
      return say('Couldn’t Reach Hermes')
    case 'slow':
      return say('Hermes Hasn’t Restarted Yet')
    case 'yours':
      return say('Restart Hermes to Finish')
    case 'failed':
      return tell(end.title.key, ...end.title.values)
  }
}
export function addOnLine(run: AddOnRun, say: Translate) {
  const tell = words(say)
  const { end, addOns } = run
  if (run.phase === 'checking') return
  if (run.phase === 'asking') return run.need && addOnWhy(run.need, say, addOns === 'both')
  if (!end) return say('You can close this. The update keeps going, and More shows how it’s doing.')
  switch (end.kind) {
    case 'on':
      return say(
        addOns === 'browser'
          ? 'Hermes has the browser add-on HQ needs, so you can watch your Bots’ browsers.'
          : addOns === 'both'
            ? 'Hermes has the newest add-ons for HQ, and every Bot has its own copy.'
            : 'Hermes has the newest add-on for HQ, and every Bot has its own copy.',
      )
    case 'upToDate':
      return say('Hermes and every Bot have the add-ons HQ needs. Nothing to do.')
    case 'notOut':
      return tell(
        end.browser
          ? 'This version of HQ needs browser add-on %1$@, but the newest one out is %2$@, and Hermes has it now. Nothing needs restarting.'
          : 'This version of HQ needs add-on %1$@, but the newest one out is %2$@, and Hermes has it now. Nothing needs restarting. Some new features won’t work until it’s out.',
        end.want,
        end.have,
      )
    case 'unreachable':
      return say('Hermes didn’t answer. It may be restarting. Try again in a moment.')
    case 'slow':
      return tell(
        '%@ may still be working on it, or waiting for an answer from you in its chat. HQ keeps watching for 15 minutes and finishes the update once Hermes is back.',
        run.bot,
      )
    case 'yours':
      return say(
        addOns === 'both'
          ? 'Both add-ons are installed. Now restart Hermes on its computer (hermes dashboard or hermes serve, and the gateway if it runs on its own). HQ finishes once it’s back.'
          : 'The add-on is installed. Now restart Hermes on its computer (hermes dashboard or hermes serve, and the gateway if it runs on its own). HQ finishes once it’s back.',
      )
    case 'failed':
      return tell(end.reason.key, ...end.reason.values)
  }
}
