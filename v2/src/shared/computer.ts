// The name people see for the device HQ is running on.
export const thisComputer = (platform?: string) => (platform === 'darwin' ? 'This Mac' : 'This computer')
/** The same rule inside a sentence written for the Mac. Only for words about the device HQ runs on, never a gateway's Mac. */
export const onThisComputer = (text: string, platform?: string) =>
  platform === 'darwin'
    ? text
    : text
        .replace(/\bthe Mac app\b/g, 'the desktop app')
        .replace(/\b(this|the|your|my) Mac\b/gi, '$1 computer')
