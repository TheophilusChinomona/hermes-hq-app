/** Windows Settings › Notifications, or on the Mac the app's own page in System Settings › Notifications, or the list when the id is unknown. */
export function notificationPane(app?: string, platform = process.platform) {
  if (platform === 'win32') return 'ms-settings:notifications'
  const pane = 'x-apple.systempreferences:com.apple.Notifications-Settings.extension'
  return app && /^[A-Za-z0-9.-]{1,155}$/.test(app) ? pane + '?id=' + app : pane
}
