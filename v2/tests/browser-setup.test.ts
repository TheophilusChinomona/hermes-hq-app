import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  browserInstallPrompt,
  browserUpdatePrompt,
  browserHealth,
  isHermesCloud,
} from '../src/shared/browserSetup'
import { WatchBrowser } from '../electron/watch'
import { GatewayHttpError, type GatewayHttp } from '../electron/gatewayHttp'
import { oldWatchBase } from '../src/shared/watch'

test('the setup requests name the add-on and this device', () => {
  for (const text of [browserInstallPrompt, browserUpdatePrompt]) {
    assert.match(text, /mrcharlesiv\/hermes-hq-plugins\/hermes-hq-browser --enable/)
    assert.match(text, /my Mac/)
    assert.doesNotMatch(text, /iPhone|\$\{|\\\(/)
  }
  assert.match(browserUpdatePrompt, /version 3\.13\.2 or newer/)
})

test('only a hosted Hermes address counts as Hermes Cloud', () => {
  assert.equal(isHermesCloud('https://demo.agents.nousresearch.com/'), true)
  for (const address of [
    undefined,
    '',
    'nope',
    'https://agents.nousresearch.com.example.com/',
    'https://studio.example.com/',
    'http://demo.agents.nousresearch.com/',
  ])
    assert.equal(isHermesCloud(address), false)
})

test('a missing add-on reports a cloud host, and a test build counts as old', async () => {
  const watcher = (request: GatewayHttp, cloud = false) =>
    new WatchBrowser(
      request,
      async () => {
        throw Error('unused')
      },
      () => {},
      () => false,
      () => 'owner',
      () => cloud,
    )
  const missing: GatewayHttp = async () => {
    throw new GatewayHttpError(404)
  }
  assert.deepEqual(await watcher(missing).config('otto'), { setup: 'missing', cloudHost: false })
  assert.deepEqual(await watcher(missing, true).config('otto'), { setup: 'missing', cloudHost: true })
  const health =
    (base: string): GatewayHttp =>
    async (q) => {
      if (!q.path.startsWith(base)) throw new GatewayHttpError(404)
      return { installed: true, version: '1.0' }
    }
  assert.equal((await watcher(health(oldWatchBase)).config('otto')).setup, 'old')
})

test('an add-on that switched itself off is told apart from an old or broken one', () => {
  const off = {
    installed: false,
    protocol: 3,
    version: '3.7.0',
    drift: ['browser tools unavailable (ImportError).', 7, 'hooks moved.'],
  }
  assert.deepEqual(browserHealth({ ...off, drift: ['browser tools unavailable (ImportError)'] }), {
    setup: 'off',
    fixable: true,
    reason: 'browser tools unavailable',
  })
  assert.deepEqual(browserHealth({ ...off, version: '3.13.2', drift: [{}] }), {
    setup: 'off',
    fixable: false,
  })
  assert.equal((browserHealth({ ...off, drift: ['x'.repeat(500)] }) as { reason: string }).reason.length, 240)
  for (const old of [
    { ...off, missing: ['websockets'] },
    { ...off, drift: [] },
    { ...off, protocol: 1 },
    { installed: true, protocol: 1 },
    { installed: true, protocol: 3, features: {} },
  ])
    assert.deepEqual(browserHealth(old), { setup: 'old' })
  assert.deepEqual(browserHealth({ installed: true, protocol: 3, features: { control: true } }), {
    setup: 'ready',
  })
  assert.deepEqual(browserHealth({}), { setup: 'missing' })
})

test('Hermes Cloud is explained instead of asking for an install straight away', async () => {
  const page = Object.assign(globalThis, {
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    hq: { call: async () => undefined, windowAction: async () => undefined },
    innerWidth: 1280,
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      activeElement: null,
      addEventListener() {},
      documentElement: { dataset: {}, style: {} },
    },
  })
  Object.assign(page, { window: page })
  const { BrowserSetup } = await import('../src/components/BrowserSetup')
  const cloud = renderToStaticMarkup(
    createElement(BrowserSetup, { data: { setup: 'missing', cloudHost: true } }),
  )
  assert.match(cloud, /Bots Browse in the Cloud Here/)
  assert.match(cloud, /Browser settings<\/button>/)
  assert.doesNotMatch(cloud, /Watch Your Bots Browse/)
  const off = (fixable: boolean) =>
    renderToStaticMarkup(
      createElement(BrowserSetup, { data: { setup: 'off', fixable, reason: 'hooks moved' } }),
    )
  assert.match(off(true), /Browser Add-on Is Off.*needs: hooks moved\. Add-on 3\.13\.2 fixes this/s)
  assert.match(off(false), /Reinstalling won’t help/)
  assert.match(
    renderToStaticMarkup(createElement(BrowserSetup, { data: { setup: 'missing' } })),
    /Watch Your Bots Browse/,
  )
})
