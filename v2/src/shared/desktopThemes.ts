// The Hermes HQ look for the Hermes desktop app: one file in a gateway's Hermes folder. The desktop app finds it by
// itself, and its own theme never changes. The words match the iPhone app's.
export const desktopThemeLink =
  'https://github.com/mrcharlesiv/hermes-hq/tree/main/desktop-plugin/hermes-hq-theme'
/** `status`: 0 for no answer, -1 for something that isn't Hermes. */
export type DesktopThemeResult = { added: true } | { added: false; status: number }
export type DesktopThemeOps = { desktopTheme: [{ gateway: string }, DesktopThemeResult] }
export function desktopThemeFailure(status: number) {
  switch (status) {
    case -1:
      return 'Something answered, but it wasn’t Hermes. Check this gateway’s address in Gateways, then try again.'
    case 0:
      return 'The gateway didn’t answer. Check that it’s on and connected, then try again.'
    case 401:
    case 403:
      return 'This Mac isn’t signed in to that Hermes anymore. Sign in again in Gateways.'
    case 404:
      return 'This Hermes is too old to take files from the Mac. Update Hermes, then try again.'
    default:
      return 'Its Hermes refused the file (HTTP %@).'
  }
}
