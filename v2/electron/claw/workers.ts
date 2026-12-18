import { randomUUID } from 'node:crypto'
import { record } from '../../src/shared/identity'
import { optionalConfig, patch } from './config'
import {
  at,
  date,
  integer,
  label,
  numberField,
  parts,
  rows,
  strings,
  text,
  textField,
  type Data,
} from './fields'
import { row, screen, type Page } from './page'
import { environmentName, envParams } from './systems'
import { profileSettings, retention } from './workerProfiles'

async function images(p: Page) {
  const result = await p.call('crabbox.images.list', {}, 'admin')
  const settings = retention(p, await optionalConfig(p))
  const list = rows(result.images)
  p.group('Warm images', [
    settings && row('Retention policy', 'When to refresh images and retire unused ones', settings),
    ...list.map((d) => {
      const id = text(d.checkpointId)
      const previous = text(at(d, 'previous', 'checkpointId'))
      const retiring = !!id && at(d, 'retirement', 'checkpointId') === id
      const locked = d.held === true || Number(d.allocationCount) > 0 || retiring
      const selector = label(d, 'selector', 'profileId')
      const title = parts(d.projectLabel, selector) || id
      const change = (action: string, method: string, params: Data, detail: string, danger = false) =>
        p.edit(
          action,
          method,
          [],
          detail + ' for ' + title + ' (' + id + ').',
          async () => {
            const now = rows((await p.call('crabbox.images.list', {}, 'admin')).images).find(
              (img) => img.checkpointId === id,
            )
            if (
              !now ||
              now.selector !== d.selector ||
              now.pinned !== d.pinned ||
              now.held !== d.held ||
              now.allocationCount !== d.allocationCount ||
              at(now, 'previous', 'checkpointId') !== at(d, 'previous', 'checkpointId') ||
              at(now, 'retirement', 'checkpointId') !== at(d, 'retirement', 'checkpointId')
            )
              throw Error('The image changed. Refresh the list and try again.')
            await p.call(method, params, 'admin', 45000)
            return 'Snapshot request accepted.'
          },
          { danger },
        )
      return row(
        title,
        parts(
          retiring ? 'Retiring' : d.state,
          d.held ? 'In use' : '',
          d.pinned ? 'Pinned' : '',
          d.allocationCount ? d.allocationCount + ' allocations' : '',
          d.profileId,
          date(d.createdAtMs),
          d.lastDemandAtMs ? 'Last used ' + date(d.lastDemandAtMs) : '',
          d.baseCommit,
          text(at(d, 'runtimeIdentity', 'nodeBootstrapSha256')).slice(0, 12),
          at(d, 'capture', 'phase'),
          id,
          previous ? 'Previous ' + previous : '',
        ),
        !!id &&
          !locked &&
          change(
            d.pinned ? 'Unpin image' : 'Pin image',
            'crabbox.images.pin',
            { checkpointId: id, pinned: !d.pinned },
            d.pinned ? 'Allow image cleanup' : 'Keep this image',
          ),
        !!id &&
          !locked &&
          !!previous &&
          change(
            'Roll back',
            'crabbox.images.rollback',
            { checkpointId: previous },
            'Restore checkpoint ' + previous,
            true,
          ),
        !!id &&
          !locked &&
          change('Delete image', 'crabbox.images.delete', { checkpointId: id }, 'Delete this snapshot', true),
      )
    }),
    !list.length && row('No images'),
  ])
  p.group(
    'Interrupted captures',
    rows(result.legacyLeases).map((d) => {
      const selector = text(d.selector)
      return (
        !!selector &&
        row(
          selector,
          'Recovery may remove provider resources.',
          p.operation(
            'Recover capture',
            'crabbox.images.recover',
            [],
            'Recover ' + selector + ' and allow provider cleanup of interrupted resources.',
            { selector, acknowledgeProviderCleanup: true },
            { danger: true, timeout: 45000 },
          ),
        )
      )
    }),
  )
}

const attached = (d: Data) =>
  Array.isArray(record(d.worker).attachedSessionIds)
    ? (record(d.worker).attachedSessionIds as unknown[]).length
    : 0
const removable = (d: Data) =>
  !!text(d.id) &&
  d.type === 'worker' &&
  !attached(d) &&
  at(d, 'worker', 'state') !== 'destroyed' &&
  !at(d, 'worker', 'destroyRequestedAtMs') &&
  d.status !== 'stopping'
function worker(p: Page, d: Data, reservations: Set<string>) {
  const worker = record(d.worker)
  const name = environmentName(d)
  const id = text(d.id)
  const details = record(at(d, 'preparation', 'details'))
  const expires = Number(details.expiresAtMs)
  const reserved = reservations.has(id)
  const prepared =
    reserved || (!!at(d, 'preparation', 'details') && details.consumedAtMs == null && !attached(d))
  const status =
    expires > 0 && expires < Date.now()
      ? 'Expired'
      : d.status === 'error'
        ? 'Needs attention'
        : worker.destroyRequestedAtMs
          ? 'Releasing'
          : worker.state || d.status
  return row(
    name,
    parts(
      id,
      worker.profileId,
      status,
      d.platform,
      reserved ? 'Reserved' : prepared ? 'Prepared' : '',
      at(details, 'project', 'label'),
      at(d, 'preparation', 'purpose'),
      expires ? 'Expires ' + date(expires) : '',
      attached(d) ? attached(d) + ' attached sessions' : '',
      worker.error,
    ),
    removable(d) &&
      p.edit(
        'Destroy worker',
        'environments.destroy',
        [],
        'Permanently remove ' +
          name +
          ' (' +
          id +
          ') and its temporary files. Attached sessions prevent removal.',
        async () => {
          const matches = rows((await p.call('environments.list', envParams)).environments).filter(
            (item) => item.id === id,
          )
          const current = matches[0]
          if (
            matches.length !== 1 ||
            !removable(current) ||
            environmentName(current) !== name ||
            at(current, 'worker', 'profileId') !== worker.profileId ||
            at(current, 'worker', 'createdAtMs') !== worker.createdAtMs
          )
            throw Error('The worker changed or has attached sessions. Refresh before removing it.')
          await p.call('environments.destroy', { environmentId: id }, 'admin', 45000)
          return 'Worker removal requested.'
        },
        { danger: true },
      ),
  )
}

async function pool(p: Page) {
  p.refreshAfter = 10000
  const data = await p.call('environments.list', envParams, 'admin')
  const prepared = record(data.preparedPool)
  const reserved = new Set(strings(prepared.reservedEnvironmentIds))
  const workers = rows(data.environments).filter(
    (d) => d.type === 'worker' && at(d, 'worker', 'state') !== 'destroyed',
  )
  p.group('Ready pool', [
    row(
      workers.length + ' workers',
      parts(
        prepared.maxTotal != null ? 'Limit ' + prepared.maxTotal : '',
        reserved.size + ' reserved',
        'Refreshes every 10 seconds',
      ),
    ),
    ...workers.map((d) => worker(p, d, reserved)),
  ])
}
export async function cloudWorkers(p: Page) {
  const base = await optionalConfig(p)
  let profiles: Data[] = []
  await p.part('Workers', async () => {
    profiles = rows((await p.optional('environments.list', envParams))?.profiles)
  })
  p.group('Cloud workers', [
    p.can('environments.list', 'admin') &&
      row('Ready pool', 'Prepared and running workers', p.link('Ready pool', screen('Ready pool', pool))),
    p.can('crabbox.images.list', 'admin') &&
      row(
        'Warm snapshots',
        'Images, retention and recovery',
        p.link('Warm snapshots', screen('Warm snapshots', images)),
      ),
  ])
  const settings = patch(
    p,
    base,
    'Set pool limit',
    'Limit the total number of prepared cloud workers.',
    [
      numberField(
        'max',
        'Maximum prepared workers',
        at(base?.value, 'cloudWorkers', 'preparedPool', 'maxTotal'),
        true,
      ),
    ],
    (v) => ({ cloudWorkers: { preparedPool: { maxTotal: v.max ? integer(v.max) : null } } }),
  )
  if (settings)
    p.group('Prepared pool', [
      row(
        'Maximum workers',
        text(at(base?.value, 'cloudWorkers', 'preparedPool', 'maxTotal')) || 'Gateway default',
        settings,
      ),
    ])
  profileSettings(p, base, profiles, (profileId) => [
    p.operation(
      'Create worker',
      'environments.create',
      [],
      'Start a cloud worker using ' + profileId + '. Your provider may charge for compute and storage.',
      { profileId, idempotencyKey: randomUUID() },
      { timeout: 45000, sensitive: true, done: 'Worker creation requested.' },
    ),
    p.operation(
      'Prepare snapshot',
      'environments.prepare',
      [textField('path', 'Project path', undefined, false, 'Repository folder on the gateway machine.')],
      'Prepare a warm snapshot for ' + profileId + '. This may incur compute and storage charges.',
      (v) => ({ profileId, projectPath: v.path }),
      { timeout: 45000, sensitive: true, done: 'Snapshot preparation requested.' },
    ),
  ])
}
