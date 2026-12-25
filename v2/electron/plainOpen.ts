import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'

// Open a file for reading without following a link in its place or waiting on a device.
// Windows has no flag for this, so check the entry itself once the file is open.
export async function openPlain(path: string) {
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
  try {
    if (!constants.O_NOFOLLOW && (await lstat(path)).isSymbolicLink()) throw Error('Choose the file itself, not a link to it.')
    return file
  } catch (e) {
    await file.close()
    throw e
  }
}
