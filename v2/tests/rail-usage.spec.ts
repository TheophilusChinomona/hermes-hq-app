import { expect, jasper, test, type Fixture } from './support/fixture'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function counts(server: Fixture) {
  const calls = server.calls.filter((c) => c.profile === 'jasper')
  return [
    calls.filter((c) => c.method === 'model.options' && c.params.picker_usage === false).length,
    calls.filter((c) => c.method === 'model.options' && c.params.picker_usage === true).length,
    calls.filter((c) => c.method === 'session.stats').length,
  ]
}

function plan(used?: number, slug = 'studio') {
  const windows = used === undefined ? [] : [{ label: 'Weekly', used_percent: used }]
  return { providers: [{ slug, name: slug, usage: { on_demand: true, windows } }] }
}

test('the first warm catalog fills the rail while a separate provider is still loading', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const pending = deferred<unknown>()
  let reads = 0
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    if (params.picker_usage) return pending.promise
    const usage = ++reads === 1 ? undefined : { windows: [{ label: 'Session', used_percent: 28 }] }
    return { providers: [{ slug: 'openai-codex', name: 'Codex', models: ['demo'], usage }, ...plan().providers] }
  }
  await page.clock.install()
  await jasper(page)
  await expect.poll(() => counts(server)).toEqual([1, 1, 1])
  await page.clock.fastForward(1100)
  const rail = page.locator('.limit-stack')
  await expect(rail.getByRole('button', { name: /Codex.*72% left/ })).toBeVisible({ timeout: 2000 })
  expect(counts(server)).toEqual([2, 1, 1])
  pending.resolve(plan(33))
  await expect(rail.getByRole('button', { name: /studio.*67% left/ })).toBeVisible()
  await page.clock.fastForward(12_000)
  expect(counts(server)).toEqual([2, 1, 1])
})

test('a missing Claude reading and a key without a quota do not schedule extra reads', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    return { providers: [
      { slug: 'anthropic', name: 'Claude', authenticated: true, models: ['demo'] },
      { slug: 'openai', name: 'OpenAI', authenticated: true, models: ['demo'] },
    ] }
  }
  await page.clock.install()
  await jasper(page)
  await expect(page.locator('.limit-stack').getByRole('button', { name: /Claude.*Limits unavailable/ })).toBeVisible()
  await page.clock.fastForward(12_000)
  expect(counts(server)).toEqual([1, 0, 1])
})

test('rail joins pending reads and keeps a warm reading during chat resume', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const pending = deferred<unknown>()
  const resume = deferred<void>()
  let hold = false
  server.answer = (profile, method, params) => {
    if (profile === 'jasper' && method === 'model.options')
      return params.picker_usage ? pending.promise : plan()
    if (hold && profile === 'jasper' && method === 'session.resume')
      return resume.promise.then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  const meter = page.locator('.limit-stack').getByRole('button', { name: /studio.*67% left/ })
  const away = page.getByTitle('Atlas', { exact: true })
  await jasper(page)
  await expect.poll(() => counts(server)).toEqual([1, 1, 1])
  await expect(page.locator('.rail-limits .spin')).toBeVisible()
  await away.click()
  await jasper(page)
  expect(counts(server)).toEqual([1, 1, 1])
  pending.resolve(plan(33))
  await expect(meter).toBeVisible()
  await away.click()
  hold = true
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(meter).toBeVisible()
  resume.resolve()
  await expect(page.locator('.message')).toHaveCount(13)
  expect(counts(server)).toEqual([1, 1, 1])
})

test('an account replacement while away detaches a late response with identical slugs', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const old = deferred<unknown>()
  let first = true
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    if (!params.picker_usage) return plan()
    if (!first) return plan(89)
    first = false
    return old.promise
  }
  await jasper(page)
  await expect.poll(() => counts(server)).toEqual([1, 1, 1])
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  server.send('jasper', 'jasper-main', 'accounts.changed', {})
  await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
  await jasper(page)
  const meter = page.locator('.limit-stack button').first()
  await expect(meter).toHaveAccessibleName(/11% left/)
  old.resolve(plan(30))
  await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
  await page.getByTitle('Atlas', { exact: true }).click()
  await jasper(page)
  await expect(meter).toHaveAccessibleName(/11% left/)
  expect(counts(server)).toEqual([2, 2, 2])
})

test('gateway permission changes while away invalidate warm readings, even after restoring access', async ({
  hq: { page, server, app },
}) => {
  const answer = server.answer.bind(server)
  let used = 43
  server.answer = (profile, method, params) =>
    profile === 'jasper' && method === 'model.options'
      ? plan(params.picker_usage ? used : undefined)
      : answer(profile, method, params)
  await jasper(page)
  const meter = page.locator('.limit-stack button').first()
  await expect(meter).toHaveAccessibleName(/57% left/)
  await page.getByTitle('Atlas', { exact: true }).click()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Gateways', exact: true }).click()
  const access = page.getByRole('switch', { name: 'Read-only gateway' })
  await access.click()
  await expect(access).toHaveAttribute('aria-checked', 'true')
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await access.click()
  await expect(access).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  used = 91
  await jasper(page)
  await expect(meter).toHaveAccessibleName(/9% left/)
  expect(counts(server)).toEqual([2, 2, 2])
})

test('changing the provider set drops a late picker result and recovers from an empty catalog', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const late = deferred<unknown>()
  let slug = 'first'
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    if (!slug) return { providers: [] }
    if (params.picker_usage && slug === 'first') return late.promise
    return plan(params.picker_usage ? 13 : undefined, slug)
  }
  await jasper(page)
  await expect.poll(() => counts(server)).toEqual([1, 1, 1])
  const changed = () => server.send('jasper', 'jasper-main', 'model_catalog.changed', {})
  slug = 'second'
  changed()
  const meter = page.locator('.limit-stack button').first()
  await expect(meter).toHaveAccessibleName(/second.*87% left/)
  late.resolve(plan(98, 'second'))
  await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
  await expect(meter).toHaveAccessibleName(/second.*87% left/)
  slug = ''
  changed()
  await expect(page.locator('.rail-limits')).toHaveCount(0)
  slug = 'second'
  changed()
  await expect(meter).toHaveAccessibleName(/second.*87% left/)
  expect(counts(server)[1]).toBe(3)
})

test('repeated reveals reuse fresh readings and a hidden account change still wins',async({hq:{page,server}})=>{
  const answer=server.answer.bind(server)
  let used=23
  server.answer=(profile,method,params)=>profile==='jasper'&&method==='model.options'
    ? plan(params.picker_usage?used:undefined):answer(profile,method,params)
  await jasper(page)
  const meter=page.locator('.limit-stack').getByRole('button',{name:/studio/i})
  await expect(meter).toHaveAccessibleName(/77% left/)
  const before=counts(server)
  const reveal=()=>page.evaluate(()=>{
    Reflect.deleteProperty(document,'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hide=()=>page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  for(let i=0;i<10;i++){await hide();await reveal()}
  await page.evaluate(()=>window.hq.rpc('jasper','model.options',{}))
  expect(counts(server)).toEqual(before)
  await hide()
  used=64
  server.send('jasper','jasper-main','accounts.changed',{})
  await expect(meter).toHaveCount(0)
  expect(counts(server)).toEqual(before)
  await reveal()
  await expect(meter).toHaveAccessibleName(/36% left/)
  expect(counts(server)).toEqual(before.map(n=>n+1))
})

test.describe('shared usage reads', () => {
  test.use({ withAgent: true })

  test('Quick thinking, details and Settings join the rail even when stats finish last', async ({
    hq: { page, server },
  }) => {
    const answer = server.answer.bind(server)
    const stats = deferred<unknown>()
    const demand = deferred<unknown>()
    const bars = deferred<unknown>()
    const reads = { catalog: 0, demand: 0, bars: 0, stats: 0 }
    let name = 'Studio plan'
    server.answer = (profile, method, params) => {
      if (profile !== 'jasper') return answer(profile, method, params)
      if (method === 'session.stats') {
        reads.stats++
        return stats.promise
      }
      if (method === 'usage.bars') {
        reads.bars++
        return bars.promise
      }
      if (method !== 'model.options') return answer(profile, method, params)
      if (params.picker_usage) {
        reads.demand++
        return demand.promise
      }
      // Only the model picker needs the larger session-specific catalog.
      if (params.session_id) return answer(profile, method, params)
      reads.catalog++
      return {
        providers: [
          { slug: 'fixture', name, usage: { on_demand: true } },
          { slug: 'nous', name: 'Nous', usage: { windows: [] } },
        ],
      }
    }
    await jasper(page)
    const once = { catalog: 1, demand: 1, bars: 1, stats: 1 }
    await expect.poll(() => ({ ...reads })).toEqual(once)
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
    const quick = page.locator('.quick-thinking')
    await expect(quick).toBeVisible()
    demand.resolve(plan(27, 'fixture'))
    await expect(quick).toContainText('73% left')
    await quick.getByRole('button', { name: 'More', exact: true }).click()
    const details = page.locator('.chat-model-panel')
    await expect(details).toContainText('73% left')
    bars.resolve({ available: true, plan_name: 'Studio credits', plan_bar: { fill_fraction: 0.56 } })
    await expect(details).toContainText('56% left')
    stats.resolve({ context_tokens: 327, context_length: 128000 })
    await expect(details).toContainText('327')
    expect(reads).toEqual(once)
    name = 'Revised plan'
    server.send('jasper', 'jasper-main', 'model_catalog.changed', {})
    await expect(details).toContainText(name)
    await expect(details).not.toContainText('Studio plan')
    await expect(details).toContainText('73% left')
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Usage', exact: true }).click()
    await expect(settings).toContainText('Studio credits')
    await expect(settings).toContainText('73% left')
    expect(reads).toEqual({ catalog: 2, demand: 1, bars: 2, stats: 2 })
    await settings.getByRole('button', { name: 'Refresh usage' }).click()
    await expect.poll(() => ({ ...reads })).toEqual({ catalog: 3, demand: 2, bars: 3, stats: 3 })
  })

  test('an open model panel cannot revive a replaced login from a late picker or provider', async ({
    hq: { page, server },
  }) => {
    const answer = server.answer.bind(server)
    const oldCatalog = deferred<unknown>()
    const oldDemand = deferred<unknown>()
    let replaced = false
    server.answer = (profile, method, params) => {
      if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
      if (params.session_id) return replaced ? answer(profile, method, params) : oldCatalog.promise
      if (params.picker_usage) return replaced ? plan(92, 'fixture') : oldDemand.promise
      return plan(undefined, 'fixture')
    }
    await jasper(page)
    await expect.poll(() => counts(server)).toEqual([1, 1, 1])
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
    await page.locator('.quick-thinking').getByRole('button', { name: 'More', exact: true }).click()
    await expect.poll(() => counts(server)[0]).toBe(2)
    replaced = true
    server.send('jasper', 'jasper-main', 'accounts.changed', {})
    const panel = page.locator('.chat-model-panel')
    await expect(panel).toContainText('8% left')
    oldDemand.resolve(plan(12, 'fixture'))
    oldCatalog.resolve({
      providers: [
        {
          slug: 'fixture',
          name: 'Old login',
          models: ['obsolete'],
          usage: {
            windows: [{ label: 'Old allowance', used_percent: 20 }],
          },
        },
      ],
    })
    await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
    await expect(panel).not.toContainText('Old login')
    await expect(panel).not.toContainText('88% left')
    await expect(panel).toContainText('8% left')
    await page.getByRole('group', { name: 'Model views' }).getByRole('button', { name: 'Models', exact: true }).click()
    await expect(page.locator('.model-list')).toContainText(/studio/i)
    await expect(page.locator('.model-list')).not.toContainText('obsolete')
    // Each login gets one profile usage read and one session-specific model picker.
    const catalogs = server.calls.filter((call) =>
      call.profile === 'jasper' && call.method === 'model.options' && call.params.picker_usage === false,
    )
    expect(catalogs.filter((call) => call.params.session_id)).toHaveLength(2)
    expect(counts(server)).toEqual([4, 2, 2])
  })

  test('a settled model list disappears while the replacement login is loading', async ({
    hq: { page, server },
  }) => {
    const answer = server.answer.bind(server)
    const next = deferred<unknown>()
    let reads = 0
    server.answer = (profile, method, params) => {
      if (profile !== 'jasper' || method !== 'model.options' || !params.session_id)
        return answer(profile, method, params)
      return ++reads > 1 ? next.promise : {
        providers: [{ slug: 'fixture', name: 'Fixture', models: ['previous-model'] }],
      }
    }
    await jasper(page)
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
    await page.locator('.quick-thinking').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('group', { name: 'Model views' }).getByRole('button', { name: 'Models', exact: true }).click()
    const list = page.locator('.model-list')
    await expect(list).toContainText('previous-model')
    server.send('jasper', 'jasper-main', 'accounts.changed', {})
    await expect.poll(() => reads).toBe(2)
    await expect(list).not.toContainText('previous-model')
    next.resolve({ providers: [{ slug: 'fixture', name: 'Fixture', models: ['replacement-model'] }] })
    await expect(list).toContainText('replacement-model')
  })

  test('a renewal removes expired plan credits while the replacement balance is still pending', async ({
    hq: { page, server },
  }) => {
    await page.clock.install()
    const answer = server.answer.bind(server)
    const next = deferred<unknown>()
    let reads = 0
    server.answer = (profile, method, params) => {
      if (profile !== 'jasper' || method !== 'usage.bars') return answer(profile,method,params)
      return ++reads > 1 ? next.promise : {
        available: true, renews_at: new Date(Date.now() + 30_000).toISOString(),
        total_spendable_display: '48 credits', renews_display: 'In thirty seconds',
        topup_remaining_display: '9 extra credits',
      }
    }
    await jasper(page)
    await page.getByRole('button',{name:'Settings',exact:true}).click()
    const settings = page.getByRole('dialog',{name:'Settings',exact:true})
    await settings.getByRole('button',{name:'Usage',exact:true}).click()
    await expect(settings).toContainText('48 credits')
    await page.clock.fastForward(35_000)
    await expect.poll(() => reads).toBe(2)
    await expect(settings).not.toContainText('48 credits')
    await expect(settings).not.toContainText('In thirty seconds')
    next.resolve({available:true,total_spendable_display:'75 credits'})
    await expect(settings).toContainText('75 credits')
  })

  test('Settings discards late credits after a login changes while hidden', async ({
    hq: { page, server },
  }) => {
    const answer = server.answer.bind(server)
    const first = deferred<unknown>()
    let reads = 0
    server.answer = (profile, method, params) => {
      if (profile === 'jasper' && method === 'usage.bars')
        return ++reads === 1 ? first.promise : { available: true, plan_name: 'Replacement plan' }
      return answer(profile, method, params)
    }
    await jasper(page)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('button', { name: 'Usage', exact: true }).click()
    await expect.poll(() => reads).toBe(1)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    server.send('jasper', 'jasper-main', 'accounts.changed', {})
    await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
    expect(reads).toBe(1)
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await expect(settings).toContainText('Replacement plan')
    first.resolve({ available: true, plan_name: 'Obsolete plan' })
    await page.evaluate(() => window.hq.rpc('jasper', 'model.options', {}))
    await expect(settings).not.toContainText('Obsolete plan')
    await expect(settings).toContainText('Replacement plan')
    expect(reads).toBe(2)
  })
})

for (const leave of [false, true]) test('retrying empty usage while ' +
  (leave ? 'returning to a draft' : 'waiting for the first available meter'), async ({ hq: { page, server } }) => {
  const answer = server.answer.bind(server)
  const gate = deferred<void>()
  let reads = 0
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    if (!params.picker_usage) return plan()
    if (++reads === 1) return plan()
    return gate.promise.then(() => plan(8))
  }
  await jasper(page)
  const retry = page.locator('.rail-limits').getByRole('button', { name: 'Refresh usage limits' })
  await expect(retry).toBeEnabled()
  await retry.press('Enter')
  await expect(retry).toHaveAttribute('aria-busy', 'true')
  await expect(retry).toBeFocused()
  await page.keyboard.press('Enter')
  const composer = page.locator('#composer')
  if (leave) await composer.fill('Stay here')
  gate.resolve()
  const meter = page.locator('.limit-meter').first()
  await expect(meter).toHaveAccessibleName(/92% left/)
  await expect(leave ? composer : meter).toBeFocused()
  expect(reads).toBe(2)
})

test('a provider switched off leaves the rail and comes back with its switch', async ({ hq: { page, server } }) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (profile !== 'jasper' || method !== 'model.options') return answer(profile, method, params)
    const usage = (used_percent: number) => ({ windows: [{ label: 'Session', used_percent }] })
    return { providers: [
      { slug: 'openai-codex', name: 'Codex', models: ['demo'], usage: usage(28) },
      { slug: 'anthropic', name: 'Claude', models: ['demo'], usage: usage(40) },
    ] }
  }
  const hide = async (hidden: string[]) => {
    await page.evaluate((hidden) => {
      const settings = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem('hq.settings', JSON.stringify({ ...settings, providerPrefs: { ...settings.providerPrefs, hidden } }))
    }, hidden)
    await page.reload()
  }
  await jasper(page)
  const rail = page.locator('.rail-limits')
  await expect(rail.getByRole('button', { name: /Codex.*72% left/ })).toBeVisible()
  await expect(rail.getByRole('button', { name: /Claude.*60% left/ })).toBeVisible()
  await hide(['openai-codex::*'])
  await expect(rail.getByRole('button', { name: /Claude.*60% left/ })).toBeVisible()
  await expect(rail.getByRole('button', { name: /Codex/ })).toHaveCount(0)
  await hide(['openai-codex::*', 'anthropic::*'])
  await expect(page.locator('#composer')).toBeVisible()
  await expect(rail).toHaveCount(0)
  await hide([])
  await expect(rail.getByRole('button', { name: /Codex.*72% left/ })).toBeVisible()
})
