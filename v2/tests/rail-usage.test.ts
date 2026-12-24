import assert from 'node:assert/strict'
import test from 'node:test'
import {
  demandDeadline,
  demandLifetime,
  MeterRead,
  RailUsage,
  resetDeadline,
  usageIdentity,
  visitLifetime,
} from '../src/components/railUsage'
import type { HostInfo, Thread } from '../src/shared/types'

test('revisits respect the picker lifetime and earlier resets without polling', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-01T00:00:00Z') })
  const profile = new RailUsage().profile('jasper')
  let calls = 0
  const load = () =>
    profile.demand.load(async () => {
      calls++
      const resets_at = new Date(Date.now() + (calls === 1 ? 1000 : 2 * demandLifetime)).toISOString()
      return [
        {
          slug: 'studio',
          name: 'Studio',
          usage: { windows: [{ label: 'Daily', used_percent: 10, resets_at }] },
        },
      ]
    }, resetDeadline)
  await load()
  t.mock.timers.tick(999)
  await load()
  assert.equal(calls, 1)
  t.mock.timers.tick(1)
  await load()
  assert.equal(calls, 2)
  t.mock.timers.tick(demandLifetime - 1)
  await load()
  assert.equal(calls, 2)
  t.mock.timers.tick(1)
  await load()
  assert.equal(calls, 3)
  profile.refresh(true)
  await load()
  assert.equal(calls, 4)
})

test('pending reads coalesce, reconcile a newer event once, and permit retry after a failure', async () => {
  const read = new MeterRead<number>()
  let finish!: (value: number) => void
  const first = read.load(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  let calls = 0
  const later = () => read.load(async () => ++calls)
  await later()
  read.invalidate()
  read.invalidate()
  await later()
  assert.equal(calls, 0)
  finish(55)
  await first
  assert.equal(read.snapshot().value, undefined)
  assert.equal(read.pending, true)
  await Promise.all([later(), later()])
  assert.equal(read.snapshot().value, 1)
  read.invalidate()
  await read.load(async () => {
    throw Error('temporarily unavailable')
  })
  assert.equal(read.snapshot().error, true)
  await later()
  assert.equal(read.snapshot().value, 2)
})

test('profile, account and gateway lifetimes isolate session stats, bars and chat fallback gauges', () => {
  const cache = new RailUsage()
  const jasper = cache.profile('jasper')
  const atlas = cache.profile('atlas')
  assert.notEqual(jasper.session('main'), jasper.session('other'))
  assert.notEqual(jasper.session('main'), atlas.session('main'))
  const gauge = { used_bp: 2630 }
  cache.forget(
    { main: { profile: 'jasper', loading: true, usage: { plan_gauge: gauge } } as Thread },
    'jasper',
  )
  assert.equal(cache.valid(gauge), false)
  const late = { ...gauge }
  cache.resumed({ main: { profile: 'jasper', usage: { plan_gauge: late } } as Thread })
  assert.equal(cache.valid(late), false)
  assert.equal(cache.valid({ ...gauge }), true)
  assert.notEqual(cache.profile('jasper').bars, jasper.bars)
  assert.equal(cache.profile('atlas'), atlas)
  cache.forget({})
  assert.notEqual(cache.profile('atlas'), atlas)
  const host = { gatewayId: 'north', account: { provider: 'studio', user: 'one' } } as HostInfo
  for (const change of [
    { gatewayId: 'south' },
    { favoriteAccountDigest: 'new' },
    { account: { provider: 'studio', user: 'two' } },
    { readOnly: true },
    { deviceReadOnly: true },
    { forcedReadOnly: true },
    { engine: 'openclaw' as const },
  ])
    assert.notEqual(usageIdentity(host), usageIdentity({ ...host, ...change }))
})

test('a slow picker crossing reset expires on arrival and abandoned sessions stay bounded',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-10-01T00:00:00Z')})
  const profile=new RailUsage().profile('jasper')
  await profile.demand.load(async()=>{
    const resets_at = new Date(Date.now()+1000).toISOString()
    t.mock.timers.tick(2000)
    return [{slug:'studio',name:'Studio',usage:{windows:[{label:'Daily',used_percent:42,resets_at}]}}]
  },resetDeadline)
  assert.equal(profile.demand.expired,true)
  assert.equal(profile.demand.pending,true)
  assert.equal(profile.demand.snapshot().value,undefined)
  await profile.demand.load(async()=>{
    const resets_at = new Date(Date.now()+1000).toISOString()
    t.mock.timers.tick(2000)
    return [{slug:'studio',name:'Studio',usage:{windows:[{label:'Daily',used_percent:9,resets_at}]}}]
  },resetDeadline)
  assert.equal(profile.demand.pending,false, 'successive slow resets must not spin')
  assert.equal(profile.demand.expired,true)
  const first=profile.session('session-0')
  const reads=Array.from({length:100},(_,i)=>profile.session('session-'+i).load(async()=>({} as never)))
  await Promise.all(reads)
  assert.notEqual(profile.session('session-0'),first)
})

test('equal-sized catalog revisions detach late provider reads and keep same-session counters', async () => {
  const profile = new RailUsage().profile('jasper')
  const update = async (slug: string, name: string) => {
    profile.catalog.invalidate()
    await profile.catalog.load(
      async () => ({ providers: [{ slug, name, usage: { on_demand: true } }] }),
      (result, now) => profile.acceptCatalog(result, now),
    )
  }
  await update('studio', 'Original')
  const { demand, bars } = profile
  const session = profile.session('main')
  let finish!: () => void
  const slow = new Promise<void>((resolve) => {
    finish = resolve
  })
  const pending = [
    demand.load(async () => {
      await slow
      return [{ slug: 'studio', name: 'Original' }]
    }),
    bars.load(async () => {
      await slow
      return { available: true, plan_name: 'Original plan' }
    }),
  ]
  await update('studio', 'Renamed')
  assert.equal(profile.demand, demand)
  assert.equal(profile.catalog.snapshot().value?.providers[0].name, 'Renamed')
  await update('other', 'Other')
  await update('studio', 'Replacement')
  assert.notEqual(profile.demand, demand)
  assert.notEqual(profile.bars, bars)
  assert.equal(profile.session('main'), session)
  await profile.demand.load(async () => [{ slug: 'studio', name: 'Replacement' }])
  await profile.bars.load(async () => ({ available: false }))
  finish()
  await Promise.all(pending)
  assert.equal(profile.demand.snapshot().value?.[0].name, 'Replacement')
  assert.equal(profile.bars.snapshot().value?.available, false)
})

test('OpenRouter balances stay with their session and detach on a switch to a pool', async () => {
  const profile = new RailUsage().profile('otto')
  const row = { slug: 'openrouter', name: 'OpenRouter' }
  profile.acceptCatalog({ providers: [row] }, Date.now())
  const session = profile.session('main')
  const before = session.openRouter
  assert.notEqual(before, profile.session('other').openRouter)
  const late = before.load(async () => ({ balance: '$12.00', spend: undefined }))
  const usage = { accounts: [{ id: 'one', state: 'unknown' as const }] }
  profile.acceptCatalog({ providers: [{ ...row, usage }] }, Date.now())
  profile.acceptCatalog({ providers: [row] }, Date.now())
  await late
  assert.notEqual(before, session.openRouter)
  assert.equal(session.openRouter.snapshot().value, undefined)
})

test('a reset seen by the rail and an open panel invalidates one generation only', async () => {
  const profile = new RailUsage().profile('jasper')
  const now = Date.now()
  profile.resetAt(now)
  const reading = profile.catalog.load(async () => ({ providers: [] }))
  profile.resetAt(now)
  await reading
  assert.deepEqual(profile.catalog.snapshot().value, { providers: [] })
  assert.equal(profile.catalog.pending, false)
  profile.resetAt(now + 1000)
  assert.equal(profile.catalog.pending, true)
})

test('a matching unscoped picker joins the raw catalog only in flight and within its login', async () => {
  const cache = new RailUsage()
  const profile = cache.profile('jasper')
  let calls = 0
  const fetch = async () => ({ providers: [{ slug: 'studio', name: 'Studio', models: [String(++calls)] }] })
  const original = profile.readCatalog(fetch)
  assert.equal(profile.readCatalog(fetch), original)
  cache.forget({}, 'jasper')
  const newer = cache.profile('jasper')
  assert.notEqual(newer.readCatalog(fetch), original)
  assert.equal(calls, 2)
  await original
  const fresh = await newer.readCatalog(fetch)
  assert.deepEqual(fresh.providers[0].models, ['3'])
})

test('transient refresh failures preserve settled data, empty on-demand reads use visitLifetime, and offline profiles recover', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-01T00:00:00Z') })
  const read = new MeterRead<string>()
  await read.load(async () => 'settled')
  assert.equal(read.snapshot().value, 'settled')
  read.invalidate()
  await read.load(async () => {
    throw Error('network glitch')
  })
  assert.equal(read.snapshot().value, 'settled')
  assert.equal(read.snapshot().error, true)
  assert.equal(read.expired, true)

  const cache = new RailUsage()
  const jasper = cache.profile('jasper')
  let demandCalls = 0
  const loadEmpty = () =>
    jasper.demand.load(async () => {
      demandCalls++
      return [{ slug: 'studio', name: 'Studio', usage: { on_demand: true, windows: [] } }]
    }, demandDeadline)
  await loadEmpty()
  assert.equal(demandCalls, 1)
  t.mock.timers.tick(visitLifetime - 1)
  await loadEmpty()
  assert.equal(demandCalls, 1)
  t.mock.timers.tick(1)
  await loadEmpty()
  assert.equal(demandCalls, 2)

  assert.equal(cache.setOffline('jasper', true), true)
  cache.forget({}, 'jasper')
  assert.equal(cache.profile('jasper').offline, true)
  assert.equal(cache.setOffline('jasper', false), true)
  cache.forget({}, 'jasper')
  assert.equal(cache.profile('jasper').offline, false)
})
