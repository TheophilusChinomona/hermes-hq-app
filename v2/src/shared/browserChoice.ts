import { fill } from './modelFallback'
import { uiText } from './localization'
import type { BrowserChoice } from './watch'

/** The value beside "Profile and Window" in Bot info, in the iPhone app's words. */
export function browserSummary(choice: BrowserChoice) {
  if (choice.changeable) return choice.source ? fill('Copy of %@', choice.source.name) : uiText('Its Own')
  switch (choice.reason) {
    case 'cloud':
      return uiText('Browser Use Cloud')
    case 'hosted':
      return uiText('Hermes Cloud')
    case 'real_profile':
      return uiText('Real Chrome')
    case 'released':
    case 'off':
      return uiText('Off')
    case 'no_browser':
      return uiText('No Browser')
    case 'external':
    case 'fixed':
      return uiText('Your Chrome')
    case 'remote':
      return uiText('Another Computer')
    case 'camofox':
      return 'Camofox'
    case 'starting':
      return uiText('Starting')
    default:
      return uiText('Not Set Up')
  }
}

/** Why this Bot's browser can't be changed here. Undefined when it can. */
export function browserBlocked(choice: BrowserChoice, name: string) {
  if (choice.changeable || choice.reason === 'cloud' || (choice.hosted && choice.reason === 'hosted')) return
  switch (choice.reason) {
    case 'real_profile':
      return fill(
        '%@ is set to use your real Chrome profile through Hermes’s own setting, so HQ doesn’t run its browser.',
        name,
      )
    case 'released':
      return fill('%@’s browser was turned off in its Hermes settings.', name)
    case 'external':
    case 'fixed':
      return fill('%@ is connected to a Chrome you started yourself, so HQ doesn’t run its browser.', name)
    case 'remote':
      return fill('%@ uses a browser on another computer, so HQ leaves it alone.', name)
    case 'camofox':
      return fill('%@ browses through Camofox, so HQ leaves it alone.', name)
    case 'off':
      return fill('HQ’s browser add-on is switched off for %@, so its browser can’t be changed here.', name)
    case 'no_browser':
      return fill('%@ doesn’t use a browser. Its browser tools are turned off in Hermes.', name)
    case 'starting':
      return fill('HQ is still starting %@’s browser. This takes a moment.', name)
    default:
      return fill('HQ doesn’t run %@’s browser, so its profile and window can’t be changed here.', name)
  }
}

/** Why there is no Chrome profile to copy, with the steps that fix it. */
export function chromeProfilesHelp(reason?: string, program?: string) {
  switch (reason) {
    case 'no_chrome':
      return uiText('Google Chrome isn’t installed on the computer running Hermes.')
    case 'no_access':
      return fill(
        'Your Mac is blocking Hermes from reading Chrome’s profiles. On the Mac, open System Settings › Privacy & Security › Full Disk Access, click +, press Command-Shift-G and add %@, then quit and reopen Hermes.',
        program ? '“' + program + '”' : uiText('Hermes’s Python'),
      )
    default:
      return uiText(
        'No Chrome profiles were found on the computer running Hermes. Open Chrome there once, then come back.',
      )
  }
}
