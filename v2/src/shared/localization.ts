import catalog from './chinese.json' with { type: 'json' }

export type InterfaceLanguage = 'en' | 'zh-Hans' | 'zh-Hant'

// Use the first supported system language. Explicit script beats region, e.g. zh-Hans-HK.
export function interfaceLanguage(languages: readonly string[]): InterfaceLanguage {
  for (const tag of languages) {
    try {
      const locale = new Intl.Locale(tag.replaceAll('_', '-'))
      if (locale.language === 'en') return 'en'
      if (locale.language === 'zh')
        return locale.maximize().script === 'Hant' ? 'zh-Hant' : 'zh-Hans'
    } catch {
      // Ignore malformed entries and try the next preference.
    }
  }
  return 'en'
}

export const language = interfaceLanguage(typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language])
const translations = new Map<string, string[]>(Object.entries(catalog))

// Only pass app-owned labels here. Conversation text, account names and wire values
// must stay verbatim even when they happen to match a label in the catalog.
export function uiText(key: string, locale = language): string {
  const pair = locale === 'en' ? undefined : translations.get(key)
  const text = pair?.[locale === 'zh-Hant' ? 1 : 0] ?? key
  return onMac ? text : forThisComputer(text)
}

// The labels are written for the Mac app. The Windows and Linux apps are not on "this Mac".
const system =
  (globalThis as { process?: { platform?: string } }).process?.platform ??
  (typeof navigator === 'undefined' ? '' : navigator.platform)
const onMac = !system || /^(?:mac|darwin|iphone|ipad)/i.test(system)
const onWindows = /^win/i.test(system)
const onLinux = /^linux/i.test(system)
// What Linux calls the parts of macOS that HQ's labels name.
const linuxNames: [RegExp, string][] = [
  [/\b(Unlock|in|to) Keychain\b/g, '$1 the keyring'],
  [/\bKeychain\b/g, 'keyring'],
  [/钥匙串/g, '密钥环'],
  [/鑰匙圈/g, '金鑰環'],
  [/\bShow in Finder\b/g, 'Show in File Manager'],
  [/\bin Finder\b/g, 'in your file manager'],
  [/\bFinder keeps\b/g, 'The file manager keeps'],
  [/访达/g, '文件管理器'],
  [/ ?Finder ?(?=[\u4e00-\u9fff])/g, '檔案管理員'],
  [/\bmacOS command\b/g, 'Linux command'],
  [/ macOS (?=命令|指令)/g, ' Linux '],
  [/Press ⌘ Space, open Terminal, paste the command and press Return\./g, 'Open a terminal, paste the command and press Enter.'],
  [/按 ⌘ 空格键打开终端，粘贴命令并按回车键。/g, '打开终端，粘贴命令并按回车键。'],
  [/按 ⌘ 空白鍵開啟終端機，貼上指令並按 Return。/g, '開啟終端機，貼上指令並按 Enter。'],
]
export function forThisComputer(text: string, windows = onWindows, linux = onLinux && !windows) {
  const said = text
    .replace(/\b([Tt]his) Mac\b/g, '$1 computer')
    .replace(/\bon Mac…/g, 'on this computer…')
    .replace(/^在 Mac 上(?=输入)/, '在这台电脑上')
    .replace(/^在 Mac 上(?=輸入)/, '在這台電腦上')
    .replace(/这台 Mac ?/g, '这台电脑')
    .replace(/這[台部] Mac ?/g, '這台電腦')
    .replace('what macOS reports', 'what this computer reports')
    .replace('Keeps your Dock icon and pins.', 'Keeps your pins.')
    .replace('保留 Dock 图标和固定项', '保留固定项')
    .replace('保留 Dock 圖示和釘選項目', '保留釘選項目')
  // Anything still about a Mac is about someone's gateway, whose settings and folders keep their Mac names.
  if (/\bMac\b/.test(said)) return said
  if (linux) return linuxNames.reduce((words, [mac, name]) => words.replace(mac, name), said)
  if (!windows) return said
  return said
    .replace(/ Finder (?=中)/g, '檔案總管')
    .replace(/\bFinder\b/g, 'File Explorer')
    .replace(/访达/g, '文件资源管理器')
    .replace(/\bSystem Settings\b/g, 'Windows Settings')
    .replace(/“?系统设置”?/g, 'Windows 设置')
    .replace(/「?系統設定」?/g, 'Windows 設定')
    .replace(/([\u4e00-\u9fff])(?=Windows )/g, '$1 ')
}

/** Whether HQ wrote these exact words. */
export const ownLabel = (text: string) => translations.has(text)

export function labelMatches(label: string, query: string) {
  const term = query.trim().toLowerCase()
  return label.toLowerCase().includes(term) || uiText(label).toLowerCase().includes(term)
}
