import { onThisComputer } from './computer'
import { ownLabel, uiText, language } from './localization'

// Written for the Mac and also shown on Windows and Linux. Messages about a gateway’s own Mac stay out of this list.
export const deviceMessages = [
  'This feature needs the local Hermes Agent source installation and a matching profile on this Mac.',
  'Connect the gateway’s project on this Mac first.',
  'Forgot the key on this Mac. Bot access and connected apps are unchanged.',
  'Give this project a short name on this Mac.',
  'This Mac can no longer read that folder. Choose it again in Edit.',
  'Choose two to six different Bots from this Mac.',
  'Select a language supported on this Mac.',
  'Cannot start the sign-in callback on this Mac.',
  'This Mac couldn’t save the call update. Keep HQ open and check secure storage.',
  'This Mac is read-only.',
  'Could not read this account. Unlock secure storage on this Mac and try again.',
  'Unlock secure storage on this Mac and try again.',
  'Could not open this Mac’s SSH key.',
  'A sync record exceeds 60 KB. Changes are saved on this Mac.',
  'Couldn’t verify the HTTPS gateway certificate because its hostname does not match this address. Check the address or certificate in macOS Keychain Access.',
  'Couldn’t verify the HTTPS gateway certificate. Trust its certificate or CA in macOS Keychain Access, then try again.',
  'Could not verify the OpenClaw TLS certificate. Use Check certificate to pin it, or trust its CA in macOS Keychain Access.',
  ...['Couldn’t reach the HTTPS gateway.', 'Couldn’t reach the gateway.', 'Could not reach the OpenClaw gateway.', 'Could not reach the SSH service.'].map(
    (problem) => problem + ' On Mac, allow HQ in System Settings → Privacy & Security → Local Network, and check your network or VPN.',
  ),
]
const system = typeof navigator === 'undefined' || /Mac/.test(navigator.platform) ? 'darwin' : 'other'

// Messages the main process builds around a name or a number. Each %@ is that value,
// and it shows as it came. The more exact lines go first.
export const valueMessages = [
  'Finish pending replies and requests in %@ first.',
  'Remove %@ bytes to save.',
  'Enter a whole number from %@ to %@.',
  'Choose a listed answer or enter your own for %@.',
  'Answer %@ before submitting.',
  'Check the name and value on line %@.',
  'Close the quotes on line %@.',
  '%@ occurs more than once. Keep the intended value.',
  'The new key is saved, but could not be updated for %@. Review it in Vault & keys.',
  'Bot access failed or could not be confirmed. %@. Try again.',
  'Bot access failed or could not be confirmed. %@. Try again in 30 seconds to finish.',
  'Hermes took too long to respond for %@. Check that Hermes Agent is running.',
  'Hermes didn’t start for %@. Run "hermes doctor" in Terminal and try again.',
  'Hermes isn’t running for %@. Click Start Hermes to launch it.',
  '%@ changed or is missing. Choose it again.',
  '%@ has changed. Attach it again.',
  '%@ changed. Choose it again.',
  'Attach %@ again before sending.',
  'Hermes could not confirm the upload of %@.',
  'The gateway couldn’t confirm the upload of %@.',
  'Hermes could not attach %@',
  'Enter up to %@ characters without a leading dash.',
  'Use a bot name between 1 and %@ characters.',
  'Allow %@ access in System Settings, then try again.',
  'Choose up to %@ more files.',
  '%@ is too large for this OpenClaw gateway.',
  'Wait %@ seconds before checking again.',
  'This profile does not allow calls to %@.',
  'Choose %@ again.',
  'Saved for @%@',
  'Removed for @%@',
  'Signed in to %@.',
  'Signed in as %@',
  'Refresh %@ before continuing.',
  '%@ doesn’t take arguments.',
  'Approval mode updated for %@',
  'Filled %@ field.',
  'Filled %@ fields.',
  'Sent to %@',
  'Imported %@ setting.',
  'Imported %@ settings.',
  'Reset %@ setting.',
  'Reset %@ settings.',
  '%@ of %@ confirmed. Check the remaining records before retrying.',
  '%@ of %@ confirmed · Check %@',
  '%@ of %@ confirmed',
  '%@ of %@ saved. Check %@ on the gateway before retrying.',
]
// These end with another error, which reads in the same language.
export const chainedMessages = [
  'Imported %@ of %@. Review the rest and try again. %@',
  'Job created. Check the first run in Jobs. %@',
  'Stopped at step %@ · %@',
  '%@. The gateway is limiting key checks. Try again in 30 seconds. The Composio key remains in Vault & keys.',
  '%@. The gateway did not confirm the new Bot access. The Composio key remains in Vault & keys.',
  '%@. The Composio key remains in Vault & keys.',
  '%@. This Bot has a different project key. Review it in Vault & keys.',
  '%@. The Composio key could not be checked. Check Vault & keys.',
]
// These name a field of one of HQ’s own forms, so the name reads as it does on the form.
// A form’s names start with a capital, which keeps a server’s sentence such as “Check your key.” out.
export const fieldMessages = [
  'Check the value for %@.',
  'Check the range for %@.',
  'Enter valid JSON for %@.',
  'Invalid value for %@.',
  '%@ must be a whole number from %@ to %@.',
  'Check %@.',
  'Enter %@.',
  'Choose %@.',
]
const plain = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const shape = (key: string, value: string) => ({
  key,
  shape: RegExp('^' + key.split('%@').map(plain).join(value) + '$', 'su'),
})
function bulkValue(value: string, locale: typeof language, platform: string) {
  const join = (parts: string[]) =>
    parts.reduce((text, part) => (text ? text + (/[.!?。！？…]$/.test(text) ? ' ' : '; ') + part : part), '')
  return join(
    value.split(/(?<=; |[.!?。！？…] )(?=@\S+ )/u).map((part) => {
      const clean = part.replace(/;\s*$/, '').trimEnd()
      const more = / \(\+\d+ more\)$/.exec(clean)?.[0] ?? ''
      const core = more ? clean.slice(0, -more.length) : clean
      if (/^@\S+(?:, @\S+)* not attempted$/.test(core))
        return core.replace(' not attempted', ' ' + uiText('not attempted', locale)) + more
      const match = /^(@\S+) (failed|could not be confirmed)(?:: (.*))?$/.exec(core)
      if (!match) return clean
      const reason = match[3] ?? ''
      let words = reason ? errorWords(reason, locale, platform) : ''
      if (reason && words === reason && locale !== 'en') {
        const dotted = errorWords(reason + '.', locale, platform)
        if (dotted !== reason + '.') words = dotted
      }
      return match[1] + ' ' + uiText(match[2] === 'failed' ? 'Failed' : match[2], locale) + (reason ? ': ' + words : '') + more
    }),
  ).replace(/[.。]$/, '')
}
const shapes = [
  ...chainedMessages.map((key) => shape(key, '(.+?)')),
  ...valueMessages.map((key) => shape(key, '(.+)')),
  ...fieldMessages.map((key) => shape(key, '([\\p{Lu}\\d](?:(?![.!?] ).){0,119})')),
]

/** An error or a status line from the main process, in the language of the interface.
 *  Text that is not HQ’s own, such as a server’s answer, stays as it came. */
export function errorWords(text: string | undefined, locale = language, platform = system): string {
  if (text && deviceMessages.includes(text)) text = onThisComputer(text, platform)
  if (!text) return ''
  if (locale === 'en') return platform === system && /System Settings|Keychain|Finder/.test(text) && ownLabel(text) ? uiText(text, 'en') : text
  const words = uiText(text, locale)
  // Away from a Mac the English line may already read "this computer". That is not a translation.
  if (words !== uiText(text, 'en')) return words
  for (const { key, shape } of shapes) {
    const values = shape.exec(text)?.slice(1)
    if (values && chainedMessages.includes(key)) values.push(errorWords(values.pop(), locale, platform))
    else if (values && fieldMessages.includes(key))
      values.forEach((value, i) => {
        values[i] = uiText(value, locale)
      })
    else if (values && key.startsWith('Bot access failed')) values[0] = bulkValue(values[0], locale, platform)
    if (values) return uiText(key, locale).replace(/%@/g, () => values.shift() ?? '')
  }
  return text
}
