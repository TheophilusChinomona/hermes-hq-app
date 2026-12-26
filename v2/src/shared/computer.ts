// The name people see for the device HQ is running on.
export const thisComputer = (platform?: string) => (platform === 'darwin' ? 'This Mac' : 'This computer')
/** The two desktop apps, as opposed to a browser or an unsupported system. */
export const macOrWindows = (platform?: string) => platform === 'darwin' || platform === 'win32'
/** The same rule inside a sentence written for the Mac. Only for words about the device HQ runs on, never a gateway's Mac. */
export const onThisComputer = (text: string, platform?: string) =>
  platform === 'darwin'
    ? text
    : text
        .replace(/\bthe Mac app\b/g, 'the desktop app')
        .replace(/\b(this|the|your|my) Mac\b/gi, '$1 computer')
        .replace(/\bon Mac…/g, 'on this computer…')
        .replace(' in macOS Keychain Access', ' on this computer')
        .replace('On Mac, allow HQ in System Settings → Privacy & Security → Local Network, and check your network or VPN.', 'Check your firewall, network or VPN.')
/** The keys that copy a part of the screen. */
export const copyScreenKeys = (platform?: string) => 
  platform === 'win32' ? 'Windows+Shift+S' : platform === 'linux' ? 'Print Screen' : '⌃⇧⌘4'
const keyNames: [string, string][] = [['⌘', 'Ctrl'], ['⌃', 'Alt'], ['⌥', 'Alt'], ['⇧', 'Shift']]
/** Mac shortcuts inside a label, in the keys this computer has. Control with Command is Alt with Ctrl, as in the menus. */
export const keysHere = (text: string, platform?: string) =>
  platform === 'darwin'
    ? text
    : text
        .replace(/[⌃⌥⇧⌘](?: ?[⌃⌥⇧⌘])* ?/g, (keys) =>
          [...new Set(keyNames.filter(([mark]) => keys.includes(mark)).map(([, name]) => name))].join('+') + '+')
        .replace(/\+(?:Return|↩)/g, '+Enter')
