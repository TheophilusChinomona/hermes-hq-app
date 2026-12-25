import { handedPath } from './folderPath'
import type { Message } from './types'

/** The dashboard pages a finished reply handed over. */
export function tileFiles(message: Message) {
  const paths = (message.files ?? []).flatMap((file) =>
    handedPath(file.path) &&
    !file.missing &&
    !file.cached &&
    !file.roomFile &&
    /\.(?:html?|tile\.json)$/i.test(file.path)
      ? [file.path]
      : [],
  )
  return [...new Set(paths)]
}
