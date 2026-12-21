import assert from 'node:assert/strict'
import test from 'node:test'
import { localMainBot } from '../src/shared/mainBot'
import { PortraitHistory } from '../src/shared/portraitHistory'
import { wallpaper, clearBackgrounds } from '../src/shared/wallpaper'
import { resetTheme } from '../src/shared/macTheme'
import { highlightsRelease, launchHighlights } from '../src/shared/whatsNew'
import { outgoing, adopt } from '../src/sync'
import { routines } from '../src/hq/heads/motion'
import { OFFERED_THEMES, defaultHead, themed } from '../src/hq/heads/head'
import { headMarkup } from '../src/hq/heads/render'
import type { Bot, HostInfo } from '../src/shared/types'
import type { Preferences } from '../src/store'

const primary = { id: 'default', primary: true } as Bot
const jasper = { id: 'jasper' } as Bot

test('the gateway star, Ask Every Time and wallpapers stay local through a synced shortcut change', () => {
  const prefs = {
    mainBots: { a: 'jasper', b: '' },
    newChatKey: { profile: 'default', mode: 'session', project: 'calendar' },
    wallpapers: { app: { photo: 'private' } },
    synced: ['settings'],
    appearance: { 'hqn.theme.topEdge': 'soft' },
    theme: 'dark',
    toolLayout: 'line',
    fileChanges: 'folded',
  } as unknown as Preferences
  const main = (gatewayId: string, bots = [primary, jasper]) =>
    localMainBot({ prefs, bots, host: { gatewayId } as HostInfo })
  assert.equal(main('a'), 'jasper')
  assert.equal(main('b'), '')
  assert.equal(main('c'), 'default')
  assert.equal(main('a', [primary, { ...jasper, hidden: true }]), '')
  assert.equal(main('a', [primary, { ...jasper, members: ['alex'] }]), '')
  assert.equal(main('c', [jasper]), 'jasper')
  const sent = outgoing(prefs)
  assert.ok(sent.settings && !Array.isArray(sent.settings))
  assert.equal(sent.settings['hqn.theme.topEdge'], 'soft')
  assert.equal(sent.settings['hqn.newChatKeyProject'], 'calendar')
  assert.doesNotMatch(JSON.stringify(sent), /jasper|private|mainBots|wallpapers/)
  const update = adopt(prefs, { settings: { ...sent.settings, 'hqn.newChatKeyBot': 'sage' } }, sent)
  assert.equal(update.newChatKey?.profile, 'sage')
  assert.equal(update.mainBots, undefined)
  assert.equal(update.wallpapers, undefined)
})

test('following app uses the picture but retains the chat dim, blur and independent source', () => {
  const settings = { app: { photo: 'morning' }, chat: { photo: 'dusk', dim: 15, blur: true }, cards: 'glass' }
  assert.equal(wallpaper({ wallpapers: settings }, 'chat').photo, 'dusk')
  assert.equal(wallpaper({ wallpapers: settings }, 'app').dim, 45)
  const follow = wallpaper({ wallpapers: { ...settings, follow: true } }, 'chat')
  assert.deepEqual(follow, { photo: 'morning', kind: 'photo', dim: 15, blur: true, follow: true })
  assert.equal(wallpaper({ wallpapers: { app: settings.app } }, 'chat').photo, 'morning')
  assert.equal(
    wallpaper({ wallpapers: { app: settings.app }, chatStyle: { background: 'grid' } }, 'chat').kind,
    'grid',
  )
  const chatReset = clearBackgrounds(false, settings)
  assert.equal(wallpaper({ wallpapers: chatReset }, 'chat').kind, 'plain')
  assert.equal(chatReset.app, settings.app)
  assert.equal(chatReset.cards, 'glass')
  assert.deepEqual(clearBackgrounds(true, settings), {})
  const old = { 'hqn.theme.topEdge': 'soft', 'hqn.theme.openClawSkin': 'custom' }
  assert.deepEqual(resetTheme(old, false), old)
  assert.deepEqual(resetTheme(old, false, true), { 'hqn.theme.openClawSkin': 'custom' })
})

test('only two negative reads remove a portrait, and a local save supersedes inflight reads', () => {
  const history = new PortraitHistory()
  const photo = { ...jasper, image: 'portrait', photo: true, avatarRevision: '1:1', hasAvatar: true }
  const absent = { ...jasper, hasAvatar: false }
  const read = history.begin('home')
  const receive = (old: Bot[], next: Bot[]) => history.roster(old, next, read)
  const first = receive([photo], [absent])
  assert.equal(first[0].image, photo.image)
  const unknown = receive(first, [jasper])
  assert.equal(unknown[0].image, photo.image)
  const back = receive(unknown, [{ ...jasper, hasAvatar: true, avatarRevision: '2:1' }])
  assert.equal(back[0].image, photo.image)
  const second = receive(back, [absent])
  assert.equal(second[0].image, photo.image)
  assert.equal(receive(second, [absent])[0].image, undefined)
  receive([photo], [])
  assert.equal(receive([], [{ ...jasper, hasAvatar: true }])[0].image, photo.image)
  receive([photo], [])
  receive([], [])
  assert.equal(receive([], [jasper])[0].image, undefined)
  history.written(jasper.id)
  assert.equal(receive([absent], [photo])[0].image, undefined)
  history.roster([photo], [], history.begin('home'))
  assert.equal(history.roster([], [jasper], history.begin('work'))[0].image, undefined)
})

test('each non-HQ theme uses stable moving activity tracks and keeps still markup', () => {
  const themes = OFFERED_THEMES.filter((theme) => theme !== 'hq')
  assert.equal(themes.length, 7)
  for (const theme of themes) {
    const head = themed(defaultHead('jasper'), theme)
    for (const pose of [
      'thinking',
      'reading',
      'writing',
      'searching',
      'messaging',
      'creating',
      'running',
      'browsing',
      'replying',
      'asking',
      'success',
      'failure',
    ] as const) {
      const svg = headMarkup(head, 'example', { pose })
      assert.match(svg, /class="dh-body"/)
      if (theme === 'matrix') assert.match(svg, /dh-glint/)
      const { tracks } = routines(pose, head.seed, theme)()
      assert.equal(routines(pose, head.seed, theme)().tracks, tracks)
      assert.ok(new Set(tracks[0].map((key) => key.transform)).size > 1, theme + ' ' + pose)
      assert.doesNotMatch(JSON.stringify(tracks), /NaN|Infinity/)
      if (theme === 'pixel') assert.equal(tracks[0][0].easing, 'steps(1)')
    }
  }
})

test('release highlights skip first install, repeat launches and occupied conversations', () => {
  assert.equal(launchHighlights(undefined, false, false), 'stamp')
  assert.equal(launchHighlights(undefined, true, false), 'show')
  assert.equal(launchHighlights('1.0', true, true), 'skip')
  assert.equal(launchHighlights(highlightsRelease, true, false), 'skip')
})

test('the face player stops for reduced motion, hidden windows and unmounted portraits', async (t) => {
  const { playHQFace } = await import('../src/components/hqFaceMotion')
  const media = Object.assign(new EventTarget(), { matches: true })
  const doc = Object.assign(new EventTarget(), { hidden: false })
  let visibility!: (entries: { isIntersecting: boolean }[]) => void
  let disconnected = 0
  const globals = {
    document: doc,
    matchMedia: () => media,
    IntersectionObserver: class {
      constructor(callback: typeof visibility) {
        visibility = callback
      }
      observe() {
        visibility([{ isIntersecting: true }])
      }
      disconnect() {
        disconnected++
      }
    },
    MutationObserver: class {
      observe() {}
      disconnect() {
        disconnected++
      }
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const states: string[] = []
  const part = {
    animate() {
      const index = states.push('running') - 1
      return {
        get playState() {
          return states[index]
        },
        pause() {
          states[index] = 'paused'
        },
        play() {
          states[index] = 'running'
        },
        cancel() {
          states[index] = 'cancelled'
        },
      }
    },
  }
  const face = {
    querySelectorAll: () => [part, part],
    closest: () => null,
    toggleAttribute() {},
    removeAttribute() {},
  }
  const stop = playHQFace(face as unknown as SVGSVGElement, 'reading', 77, 'matrix')
  assert.deepEqual(states, [])
  media.matches = false
  media.dispatchEvent(new Event('change'))
  assert.deepEqual(states, ['running', 'running'])
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(states, ['paused', 'paused'])
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(states, ['running', 'running'])
  media.matches = true
  media.dispatchEvent(new Event('change'))
  assert.deepEqual(states, ['cancelled', 'cancelled'])
  stop()
  assert.equal(disconnected, 2)
})
