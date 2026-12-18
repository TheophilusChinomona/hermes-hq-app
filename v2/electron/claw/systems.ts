import { record } from '../../src/shared/identity'
import { optionalConfig, patch } from './config'
import { at, date, label, parts, rows, safe, strings, text, type Data } from './fields'
import { row, screen, type Page } from './page'

export const envParams = { includeDesktopSetup: true, includePreparedDetails: true }
export const environmentName = (d: Data) => label(d, 'displayName', 'label', 'name', 'id')
export const bytes = (n: unknown) => {
  if (typeof n !== 'number' || n < 0 || !Number.isFinite(n)) return ''
  const order = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)))
  return Number((n / 1024 ** order).toFixed(1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][order]
}
const duration = (n: unknown) => {
  if (typeof n !== 'number' || n < 0) return ''
  const minutes = Math.floor(n / 60000)
  return [Math.floor(minutes / 1440) + 'd', (Math.floor(minutes / 60) % 24) + 'h', (minutes % 60) + 'm']
    .filter((v, i) => i === 2 || v[0] !== '0')
    .join(' ')
}
function ratio(total: unknown, free: unknown) {
  if (typeof total !== 'number' || total <= 0 || typeof free !== 'number' || free < 0 || free > total) return
  return 100 * (1 - free / total)
}
function meters(p: Page, key: string, d: Data) {
  const total = d.memoryTotalBytes ?? d.memTotal
  const free = d.memoryFreeBytes ?? d.memFree
  const loads = d.loadAverage ?? d.loadAvg
  const load = Array.isArray(loads) ? loads.filter((n) => Number.isFinite(n)).slice(0, 3) : []
  const cpu = d.cpuPercent ?? d.cpu
  const disks = rows(d.disks)
  if (!disks.length && d.diskTotalBytes)
    disks.push({ totalBytes: d.diskTotalBytes, availableBytes: d.diskAvailableBytes })
  function meter(name: string, n: unknown, description: string, suffix = '%') {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0)
      return description ? row(name, description) : undefined
    const value = Number((suffix === '%' ? Math.min(100, n) : n).toFixed(1))
    const id = key + '\n' + name
    const points = [...(p.samples.get(id) || []), { label: new Date().toLocaleTimeString(), value }].slice(
      -120,
    )
    if (p.samples.has(id) || p.samples.size < 256) p.samples.set(id, points)
    return {
      ...row(name, parts(value + suffix, description)),
      chart: points.length > 1 ? { points, line: true } : undefined,
    }
  }
  return [
    meter(
      'CPU',
      cpu,
      parts(
        d.cpuCount ? d.cpuCount + ' cores' : '',
        load.length ? 'Load ' + load.map((n) => n.toFixed(2)).join(' / ') : '',
      ),
    ),
    cpu === undefined && load.length > 0 ? meter('One-minute load', load[0], '', '') : undefined,
    meter(
      'Memory',
      ratio(total, free),
      parts(bytes(free) ? bytes(free) + ' free' : '', bytes(total) ? bytes(total) + ' total' : ''),
    ),
    ...disks.map((m) =>
      meter(
        parts('Disk', m.mount || m.path),
        m.usedPercent ?? ratio(m.totalBytes, m.freeBytes ?? m.availableBytes),
        parts(
          bytes(m.freeBytes ?? m.availableBytes) ? bytes(m.freeBytes ?? m.availableBytes) + ' free' : '',
          bytes(m.totalBytes) ? bytes(m.totalBytes) + ' total' : '',
        ),
      ),
    ),
  ]
}
async function backups(p: Page) {
  let locations: Data[] = []
  await p.part('Backups', async () => {
    const snapshot = await p.optional('backup.status')
    if (!snapshot) return
    const targets = rows(snapshot.targets)
    locations = rows(snapshot.locations)
    p.group(
      'Backups',
      targets.length
        ? targets.map((t) => {
            const last = record(t.latest)
            const stored = bytes(at(last, 'location', 'storedBytes') ?? last.storedBytes)
            return row(
              parts(t.target, t.namespace),
              parts(
                t.kind,
                last.status,
                date(last.createdAt),
                last.pushFailed ? 'Push failed' : '',
                last.error,
                bytes(last.bytes),
                stored ? stored + ' stored' : '',
                at(t, 'latestOk', 'createdAt')
                  ? 'Last successful backup ' + date(at(t, 'latestOk', 'createdAt'))
                  : '',
              ),
            )
          })
        : [row('No backup targets')],
    )
    p.group(
      'Backup schedules',
      rows(snapshot.schedules).map((s) =>
        row(
          parts(s.target, s.namespace),
          parts(
            s.mode,
            s.enabled ? 'Enabled' : 'Disabled',
            s.everyMs ? 'Every ' + duration(s.everyMs) : '',
            s.nextRunAtMs ? 'Next ' + date(s.nextRunAtMs) : '',
          ),
        ),
      ),
    )
  })
  await p.part('Storage locations', async () => {
    if (!locations.length) locations = rows((await p.optional('storage.locations.list'))?.locations)
    p.group(
      'Storage',
      locations.map((l) => {
        const name = text(l.name)
        return (
          !!name &&
          row(
            name,
            parts(l.provider, l.displayTarget, l.encrypted === true ? 'Encrypted' : ''),
            p.operation(
              'Check storage',
              'storage.locations.probe',
              [],
              'Test access to ' + name + ' from the gateway.',
              { name },
              {
                done: (d) =>
                  parts(name, d.state, bytes(d.freeBytes) ? bytes(d.freeBytes) + ' free' : '', d.message) ||
                  'Storage checked.',
              },
            ),
          )
        )
      }),
    )
  })
}
function machine(type: 'node' | 'worker', id: string) {
  return screen(type === 'node' ? 'Connected node' : 'Worker', async (p) => {
    p.refreshAfter = 6000
    p.watch('node.hostStats', 'node.presence')
    const node = type === 'node'
    const data = node ? await p.call('node.list') : await p.call('environments.list', envParams)
    const device = rows(node ? data.nodes : data.environments).find((d) => (node ? d.nodeId : d.id) === id)
    if (!device) {
      p.group('Systems', [row('Machine no longer listed')])
      return
    }
    const stats = record(device.hostStats ?? at(device, 'worker', 'hostStats'))
    p.group(node ? 'Paired node' : 'Worker', [
      row(
        environmentName(device) || id,
        parts(
          device.platform,
          device.version,
          node ? (device.connected ? 'Connected' : 'Offline') : device.status,
          id,
          date(stats.updatedAtMs),
        ),
      ),
      ...meters(p, id, stats),
      row('Capabilities', strings(device.capabilities ?? device.caps).join(', ') || 'None reported'),
      !!strings(device.commands).length && row('Commands', strings(device.commands).join(', ')),
    ])
  })
}
export async function systems(p: Page) {
  p.watch('node.hostStats', 'node.presence')
  p.refreshAfter = 8000
  await p.part('Gateway host', async () => {
    const info = await p.optional('system.info')
    if (!info) return
    p.group('Gateway host', [
      row(
        label(info, 'machineName', 'hostname') || 'Host',
        parts(
          info.osLabel || info.platform,
          info.arch,
          info.lanAddress,
          info.nodeVersion ? 'Node ' + info.nodeVersion : '',
          info.uptimeMs !== undefined ? 'Uptime ' + duration(info.uptimeMs) : '',
        ),
      ),
      ...meters(p, 'host', info),
    ])
  })
  await p.part('Environments', async () => {
    const response = await p.optional('environments.list', envParams)
    const list = rows(response?.environments)
    const local = list.find((e) => e.type === 'local')
    const setup = record(local?.desktopSetup)
    if (local && local.desktopSetup && setup.supported !== false) {
      const base = setup.enabled ? undefined : await optionalConfig(p)
      p.group('Desktop', [
        row(
          setup.enabled ? 'Desktop access on' : 'Desktop access off',
          parts(local.platform, setup.state),
          !setup.enabled &&
            patch(
              p,
              base,
              'Enable host desktop',
              'Allow desktop access to the gateway machine.',
              [],
              () => ({ desktop: { host: { enabled: true } } }),
              undefined,
              true,
            ),
        ),
      ])
    }
    p.group(
      'Workers',
      list
        .filter((d) => d.type === 'worker' && text(d.id))
        .map((d) =>
          row(
            environmentName(d),
            parts(d.status, d.platform),
            p.link('Worker details', machine('worker', text(d.id))),
          ),
        ),
    )
  })
  await p.part('Nodes', async () => {
    const response = await p.optional('node.list')
    const list = rows(response?.nodes)
    if (response)
      p.group(
        'Paired nodes',
        list.length
          ? list.map(
              (d) =>
                !!text(d.nodeId) &&
                row(
                  label(d, 'displayName', 'nodeId'),
                  parts(
                    d.connected ? 'Connected' : 'Offline',
                    d.platform,
                    at(d, 'hostStats', 'cpuPercent') !== undefined
                      ? 'CPU ' + safe(at(d, 'hostStats', 'cpuPercent')) + '%'
                      : '',
                  ),
                  p.link('Node details', machine('node', text(d.nodeId))),
                ),
            )
          : [row('No paired nodes')],
      )
  })
  if (p.can('backup.status') || p.can('storage.locations.list'))
    p.group('Data protection', [
      row(
        'Backups and storage',
        'Targets, schedules, encryption and storage checks',
        p.link('Backups and storage', screen('Backups and storage', backups)),
      ),
    ])
}
