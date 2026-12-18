import assert from 'node:assert/strict'
import test from 'node:test'
import { addressURL, browserBounds, browserURL, isLocalModelAPI } from '../src/shared/browser'

test('the browser accepts web addresses and local previews without accepting embedded credentials', () => {
  assert.equal(browserURL('https://EXAMPLE.com:443/a b?q=1#part'), 'https://example.com/a%20b?q=1#part')
  assert.equal(browserURL('http://localhost:3000'), 'http://localhost:3000/')
  for (const value of [
    'file:///tmp/document',
    'data:text/plain,test',
    'javascript:void(0)',
    'chrome://settings',
    'mailto:test@example.com',
    '//example.com',
    'a search term',
    'https://user@example.com',
    'https://:password@example.com',
  ])
    assert.equal(browserURL(value), undefined)
})

test('automatic previews skip local model base URLs while manual navigation stays available', () => {
  for (const address of ['http://127.0.0.1:8094/v1', 'https://[::1]:8094/v1/?x=1#top',
    'http://localhost/api/%761/models', 'http://localhost:8094/v1/chat/completions']) {
    assert.equal(isLocalModelAPI(address), true)
    assert.equal(browserURL(address), address)
  }
  for (const address of ['https://example.com/v1', 'http://localhost/ui?q=/v1', 'http://localhost/v1/models.html'])
    assert.equal(isLocalModelAPI(address), false)
})

test('the browser view follows renderer zoom and stays within the window during layout changes', () => {
  const limit = { width: 1100, height: 700 }
  const box = { x: 450, y: 112, width: 300.5, height: 580 }
  assert.deepEqual(browserBounds(box, 1.25, limit), { x: 563, y: 140, width: 375, height: 560 })
  assert.deepEqual(browserBounds({ ...box, x: -5, y: -2 }, 1, limit), {
    x: 0,
    y: 0,
    width: 296,
    height: 578,
  })
  assert.equal(browserBounds({ ...box, width: 0 }, 1, limit), undefined)
  assert.equal(browserBounds({ ...box, x: limit.width }, 1, limit), undefined)
})

test('the address bar distinguishes domains, local previews, and searches without searching blocked links', () => {
  assert.equal(addressURL('  studio.test/review  '), 'https://studio.test/review')
  assert.equal(addressURL('localhost:5173/agenda'), 'http://localhost:5173/agenda')
  assert.equal(addressURL('127.0.0.1:8080'), 'http://127.0.0.1:8080/')
  assert.equal(
    addressURL('brushed brass & steel'),
    'https://www.google.com/search?q=brushed%20brass%20%26%20steel',
  )
  for (const raw of [
    'file:///tmp/page',
    'javascript:void(0)',
    'mailto:me@studio.test',
    'data:text/html,text',
    'ftp://studio.test/',
    'https://example:pass@studio.test/',
    '/tmp/agenda.md',
  ])
    assert.equal(addressURL(raw), undefined)
})
