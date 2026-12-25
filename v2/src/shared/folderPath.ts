// Folders as Hermes reports them: /home/ivy/app on a Mac or Linux gateway, C:\Users\ivy\app on a Windows one.
const drive = /^[a-z]:[\\/]/i
const share = /^\\\\[^\\/]+[\\/][^\\/]+/

const windowsFolder = (path: string) => drive.test(path) || share.test(path)
export const absoluteFolder = (path?: string | null) =>
  typeof path === 'string' && (path.startsWith('/') || windowsFolder(path))

/** A path a Bot hands over: absolute, or in its home folder. */
export const handedPath = (path?: string | null): path is string =>
  typeof path === 'string' && (/^~?\//.test(path) || windowsFolder(path))

export const folderParts = (path: string) =>
  path.split(windowsFolder(path) ? /[\\/]/ : '/').filter(Boolean)
export const folderName = (path: string) => folderParts(path).at(-1) || path
export const climbs = (path: string) => folderParts(path).some((part) => part === '.' || part === '..')

/** One spelling for one folder: no slash at the end, and on Windows a capital drive letter and backslashes. */
export function plainFolder(path: string) {
  const text = path.trim()
  if (!windowsFolder(text)) return text.replace(/\/+$/, '') || (text ? '/' : '')
  const plain = text.replaceAll('/', '\\').replace(/^[a-z]:/, (letter) => letter.toUpperCase()).replace(/\\+$/, '')
  return /^[A-Z]:$/.test(plain) ? plain + '\\' : plain
}

/** `/`, or a drive such as `C:\`. Neither is a project's folder. */
export const wholeDisk = (path: string) => /^(?:\/|[A-Z]:\\)$/.test(plainFolder(path))

/** Windows ignores case in folder names. */
const compared = (path: string) => {
  const plain = plainFolder(path)
  return windowsFolder(plain) ? plain.toLowerCase() : plain
}
export function insideFolder(path: string, folder: string) {
  const inner = compared(path),
    outer = compared(folder)
  const separator = windowsFolder(outer) ? '\\' : '/'
  return inner === outer || inner.startsWith(outer.endsWith(separator) ? outer : outer + separator)
}

export const joinFolder = (folder: string, ...parts: string[]) => {
  const root = plainFolder(folder),
    separator = windowsFolder(root) ? '\\' : '/'
  return (root.endsWith(separator) ? root.slice(0, -1) : root) + separator + parts.join(separator)
}
