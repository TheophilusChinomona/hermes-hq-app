import { session } from 'electron'

/** Squares of OpenStreetMap's map, asked for only while someone looks at that place. Its tile policy wants the app's
 * own name on each request and repeat views served from the cache, which this session keeps on disk. */
export function mapTiles(version: string) {
  const agent = `HermesHQ/${version} (+https://gethqapp.com)`
  return async (path: string) => {
    const own = session.fromPartition('persist:hq-maps')
    own.setUserAgent(agent)
    const reply = await own.fetch(`https://tile.openstreetmap.org/${path}.png`, {
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15_000),
    })
    if (!reply.ok) throw Error('The map is unavailable.')
    return Buffer.from(await reply.arrayBuffer())
  }
}
