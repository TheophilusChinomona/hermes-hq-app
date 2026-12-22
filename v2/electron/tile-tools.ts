// Optional, per-Bot stdio server. No paths, commands, credentials or pin writes
// are accepted from the model. A person reviews attachments before pinning.
import { createInterface } from 'node:readline'
import { isAbsolute } from 'node:path'
import { ManagedTiles } from './managedTiles'
import { emailInstructions, parseDashboard } from '../src/shared/dashboard'

const root = process.argv[2]
if (!root || !isAbsolute(root)) throw Error('Choose a tile directory.')
const store = new ManagedTiles(root)
const id = { type: 'string', description: 'ID returned by tiles_list or tiles_create' }
const revision = { type: 'string', description: 'Current revision from tiles_get' }
const dashboard = {
  type: 'object',
  description:
    '{cards:[{kind,title,...}],source?,asOf?,seconds?}. 1–12 cards. metric or trend: value, optional change, tone (good/bad/neutral), points (2–120 numbers). chart: points, labels, style (line/bar). progress: value,max,shape (ring/bar). list, metrics or status: items [{label,value,tone?}]. text: text. Optional caption. seconds is 0 for manual or 30–86400. ' +
    emailInstructions,
}
function tool(name: string, description: string, properties: Record<string, unknown>) {
  return {
    name: 'tiles_' + name,
    description,
    inputSchema: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  }
}
const tools = [
  tool('list', 'List managed tile files for this Bot, including unpinned files.', {}),
  tool('get', 'Read a managed dashboard and its current revision.', { id }),
  tool('create', 'Create a native HQ tile. Return the path as a MEDIA attachment for the user to review.', {
    dashboard,
  }),
  tool('update', 'Replace a managed dashboard in place at a known revision. Return the file as MEDIA.', {
    id,
    revision,
    dashboard,
  }),
  tool('refresh', 'Refresh data for the existing sections with the latest values.', {
    id,
    revision,
    dashboard,
  }),
]
async function call(name: string, args: Record<string, unknown>) {
  if (!tools.some((t) => t.name === name)) throw Error('Unknown tool.')
  if (name === 'tiles_list') return store.list()
  if (name === 'tiles_get') return store.get(String(args.id))
  const data = parseDashboard(JSON.stringify(args.dashboard ?? null))
  if (data.live) throw Error('Use Add Tile for live app sources.')
  if (name === 'tiles_create') return store.create(data, data.cards[0].title)
  return store.update(String(args.id), String(args.revision), data, name === 'tiles_refresh')
}
async function serve() {
  for await (const line of createInterface({ input: process.stdin })) {
    const respond = (response: unknown) => process.stdout.write(JSON.stringify(response) + '\n')
    let req
    try {
      req = JSON.parse(line)
    } catch {
      respond({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } })
      continue
    }
    if (req?.id === undefined) continue
    const base = { jsonrpc: '2.0', id: req.id }
    const send = (result: unknown) => respond({ ...base, result })
    if (req.method === 'initialize')
      send({
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'hq-tiles', version: '1.0.0' },
      })
    else if (req.method === 'ping') send({})
    else if (req.method === 'tools/list') send({ tools })
    else if (req.method === 'tools/call') {
      try {
        send({
          content: [
            { type: 'text', text: JSON.stringify(await call(req.params.name, req.params.arguments || {})) },
          ],
        })
      } catch (e) {
        send({
          isError: true,
          content: [{ type: 'text', text: e instanceof Error ? e.message : 'Tile operation failed.' }],
        })
      }
    } else respond({ ...base, error: { code: -32601, message: 'Unknown method' } })
  }
}
void serve()
