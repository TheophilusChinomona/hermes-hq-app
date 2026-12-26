// Chromium only selects libsecret automatically on recognised GNOME/KDE
// desktops. Hyprland, Sway, XFCE and plain window managers fall back to the
// insecure basic_text backend, which HQ deliberately refuses to use for
// credentials. Use the system keyring by default on Linux (KDE keeps its own
// automatic choice). Users can still pass --password-store=basic explicitly.

export type LinuxKeyringOptions = {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  hasPasswordStoreSwitch?: boolean
}

export function linuxKeyringSwitch(options: LinuxKeyringOptions = {}): string | undefined {
  const platform = options.platform ?? process.platform
  if (platform !== 'linux') return undefined
  const env = options.env ?? process.env
  if (env.HQ_BOT_TEST_KEYRING) return env.HQ_BOT_TEST_KEYRING
  if (options.hasPasswordStoreSwitch) return undefined
  const desktop = String(
    env.XDG_CURRENT_DESKTOP || env.XDG_SESSION_DESKTOP || env.DESKTOP_SESSION || '',
  ).toLowerCase()
  if (desktop.includes('kde') || desktop.includes('plasma')) return undefined
  return 'gnome-libsecret'
}
