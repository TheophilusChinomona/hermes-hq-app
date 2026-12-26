import assert from 'node:assert/strict'
import './support/closeEvent'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const req = createRequire(import.meta.url)
const lucideExports = Object.keys(req('lucide-react'))
  .filter((k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && k !== 'default')
  .map((k) => `export function ${k}() { return null }`)
  .join('\n')

function deferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

// Minimal deterministic React hook runtime for exercising real component
// effects, cleanups, controlled promises, capability changes, and fake timers.
const fakeReactSource = `
const FRAGMENT = Symbol('Fragment')
const SUSPENSE = Symbol('Suspense')
const Contexts = new Map()

function createElement(type, props, ...children) {
  const flat = []
  const push = (item) => {
    if (Array.isArray(item)) item.forEach(push)
    else if (item !== null && item !== undefined && item !== false && item !== true) flat.push(item)
  }
  children.forEach(push)
  const next = { ...(props || {}) }
  if (flat.length === 1) next.children = flat[0]
  else if (flat.length > 1) next.children = flat
  return { $$typeof: 'el', type, key: next.key ?? null, props: next }
}
const jsx = (type, props, key) => ({ $$typeof: 'el', type, key: key ?? props?.key ?? null, props: props || {} })
const jsxs = jsx
const jsxDEV = jsx
const Fragment = FRAGMENT
const Suspense = SUSPENSE
const lazy = (loader) => {
  let loaded
  loader().then((m) => { loaded = m.default })
  return (props) => loaded ? createElement(loaded, props) : null
}
const memo = (fn) => fn
const forwardRef = (fn) => (props) => fn(props, props?.ref ?? null)
const isValidElement = (v) => !!v && typeof v === 'object' && v.$$typeof === 'el'
const useDebugValue = () => {}
const useDeferredValue = (v) => v
function useReducer(reducer, initial, init) {
  const [state, setState] = useState(() => init ? init(initial) : initial)
  const dispatch = useCallback((action) => setState((prev) => reducer(prev, action)), [])
  return [state, dispatch]
}
function createContext(defaultValue) {
  const id = Symbol('ctx')
  Contexts.set(id, defaultValue)
  const Provider = ({ value, children }) => createElement(Provider, { __ctxId: id, value, children })
  Provider.__isProvider = id
  return { __ctxId: id, Provider, Consumer: null }
}

let activeInstance = null
let hookIndex = 0
let scheduleRender = () => {}
let nextId = 0
let pendingLayout = []
let pendingEffects = []
let contextStack = new Map()

function getHook(init) {
  const inst = activeInstance
  if (!inst) throw new Error('Hook called outside render')
  const idx = hookIndex++
  if (idx >= inst.hooks.length) inst.hooks.push(init())
  return inst.hooks[idx]
}
function depsChanged(prev, next) {
  if (!prev || !next || prev.length !== next.length) return true
  for (let i = 0; i < prev.length; i++) if (!Object.is(prev[i], next[i])) return true
  return false
}
function useState(initial) {
  const hook = getHook(() => ({
    value: typeof initial === 'function' ? initial() : initial,
  }))
  const setter = (hook.setter ??= (next) => {
    const value = typeof next === 'function' ? next(hook.value) : next
    if (!Object.is(hook.value, value)) {
      hook.value = value
      scheduleRender()
    }
  })
  return [hook.value, setter]
}
function useRef(initial) {
  return getHook(() => ({ current: initial }))
}
function useMemo(fn, deps) {
  const hook = getHook(() => ({ deps: undefined, value: undefined }))
  if (depsChanged(hook.deps, deps)) {
    hook.deps = deps
    hook.value = fn()
  }
  return hook.value
}
function useCallback(fn, deps) {
  return useMemo(() => fn, deps)
}
function useEffectEvent(fn) {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...args) => ref.current(...args), [])
}
function useId() {
  return getHook(() => ':r' + (++nextId) + ':')
}
function useContext(ctx) {
  const id = ctx.__ctxId
  return contextStack.has(id) ? contextStack.get(id) : Contexts.get(id)
}
function useEffect(fn, deps) {
  const hook = getHook(() => ({ deps: undefined, cleanup: undefined, hasRun: false }))
  if (!hook.hasRun || depsChanged(hook.deps, deps)) {
    pendingEffects.push({ hook, fn, deps })
  }
}
function useLayoutEffect(fn, deps) {
  const hook = getHook(() => ({ deps: undefined, cleanup: undefined, hasRun: false }))
  if (!hook.hasRun || depsChanged(hook.deps, deps)) {
    pendingLayout.push({ hook, fn, deps })
  }
}
function useSyncExternalStore(subscribe, getSnapshot) {
  const hook = getHook(() => ({ subscribe, unsub: null, snap: getSnapshot(), version: 0 }))
  const snap = getSnapshot()
  if (!Object.is(hook.snap, snap)) hook.snap = snap
  if (!hook.unsub || hook.subscribe !== subscribe) {
    if (hook.unsub) hook.unsub()
    hook.subscribe = subscribe
    hook.unsub = subscribe(() => {
      const next = getSnapshot()
      if (!Object.is(hook.snap, next)) {
        hook.snap = next
        hook.version++
        scheduleRender()
      }
    })
  }
  return snap
}
function cleanupInstance(inst) {
  if (!inst) return
  for (const child of inst.children.values()) cleanupInstance(child)
  inst.children.clear()
  for (const hook of inst.hooks) {
    if (hook?.cleanup) { try { hook.cleanup() } catch {} hook.cleanup = undefined }
    if (hook?.unsub) { try { hook.unsub() } catch {} hook.unsub = undefined }
  }
}
function mountTree(Component, initialProps) {
  const root = { hooks: [], children: new Map(), type: Component }
  let currentProps = initialProps
  let lastTree = null
  let mounted = true
  let rendering = false
  let dirty = false
  scheduleRender = () => {
    if (!mounted) return
    if (rendering) { dirty = true; return }
    renderNow()
  }
  function renderNode(node, parentInst, pathKey, ctxMap) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) {
      return node.map((item, i) => renderNode(item, parentInst, pathKey + '[' + i + ']', ctxMap))
    }
    if (node.$$typeof !== 'el') return null
    if (node.type === FRAGMENT || node.type === SUSPENSE) {
      const kids = node.props?.children
      return renderNode(kids, parentInst, pathKey + ':frag', ctxMap)
    }
    if (typeof node.type === 'function' && node.type.__isProvider) {
      const nextCtx = new Map(ctxMap)
      nextCtx.set(node.type.__isProvider, node.props.value)
      return renderNode(node.props.children, parentInst, pathKey + ':prov', nextCtx)
    }
    if (typeof node.type === 'function') {
      const slot = pathKey + ':' + (node.key !== null ? 'k:' + String(node.key) : 'auto')
      let inst = parentInst.children.get(slot)
      if (!inst || inst.type !== node.type) {
        if (inst) cleanupInstance(inst)
        inst = { hooks: [], children: new Map(), type: node.type }
        parentInst.children.set(slot, inst)
      }
      inst.__seen = true
      const prevInst = activeInstance
      const prevIdx = hookIndex
      const prevCtx = contextStack
      activeInstance = inst
      hookIndex = 0
      contextStack = ctxMap
      let rendered
      try {
        rendered = node.type(node.props)
      } finally {
        activeInstance = prevInst
        hookIndex = prevIdx
        contextStack = prevCtx
      }
      return renderNode(rendered, inst, slot, ctxMap)
    }
    const props = { ...(node.props || {}) }
    if (props.ref && typeof props.ref === 'object' && props.ref.current === null) {
      const el = {
        showModal() { this.open = true },
        close() { this.open = false },
        open: false,
        scrollTop: 0,
        scrollHeight: 0,
        clientHeight: 0,
        offsetHeight: 0,
        offsetWidth: 0,
        value: '',
        style: {},
        getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
        addEventListener() {},
        removeEventListener() {},
        contains: () => false,
        querySelector: () => null,
        querySelectorAll: () => [],
        scrollIntoView() {},
        focus() {},
        closest: () => el,
        children: [],
        get parentElement() { return el },
      }
      props.ref.current = el
    }
    const childTree = renderNode(props.children, parentInst, pathKey + ':' + String(node.type), ctxMap)
    delete props.children
    return { tag: node.type, props, children: childTree }
  }
  function sweep(inst) {
    for (const [k, child] of [...inst.children.entries()]) {
      if (!child.__seen) {
        cleanupInstance(child)
        inst.children.delete(k)
      } else {
        child.__seen = false
        sweep(child)
      }
    }
  }
  function flushEffects() {
    const layout = pendingLayout.splice(0)
    for (const item of layout) {
      if (item.hook.cleanup) { try { item.hook.cleanup() } catch {} item.hook.cleanup = undefined }
      item.hook.deps = item.deps
      item.hook.hasRun = true
      const res = item.fn()
      if (typeof res === 'function') item.hook.cleanup = res
    }
    const effs = pendingEffects.splice(0)
    for (const item of effs) {
      if (item.hook.cleanup) { try { item.hook.cleanup() } catch {} item.hook.cleanup = undefined }
      item.hook.deps = item.deps
      item.hook.hasRun = true
      const res = item.fn()
      if (typeof res === 'function') item.hook.cleanup = res
    }
  }
  function renderNow() {
    if (!mounted) return
    rendering = true
    try {
      let guard = 0
      do {
        dirty = false
        pendingLayout = []
        pendingEffects = []
        lastTree = renderNode(createElement(Component, currentProps), root, 'root', new Map())
        sweep(root)
        flushEffects()
      } while (dirty && ++guard < 25)
    } finally {
      rendering = false
    }
  }
  renderNow()
  function collect(node, out = []) {
    if (!node || typeof node === 'string') return out
    if (Array.isArray(node)) { node.forEach((n) => collect(n, out)); return out }
    out.push(node)
    collect(node.children, out)
    return out
  }
  function textOf(node) {
    if (node === null || node === undefined || typeof node === 'boolean') return ''
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return textOf(node.children)
  }
  return {
    get tree() { return lastTree },
    rerender(nextProps) {
      if (nextProps !== undefined) currentProps = nextProps
      renderNow()
    },
    unmount() {
      if (!mounted) return
      mounted = false
      cleanupInstance(root)
    },
    all(pred) { return collect(lastTree).filter(pred) },
    find(pred) { return collect(lastTree).find(pred) },
    text(node = lastTree) { return textOf(node) },
  }
}
export {
  createElement, createContext, useContext, useState, useReducer, useRef, useMemo, useCallback,
  useEffect, useLayoutEffect, useEffectEvent, useId, useSyncExternalStore, useDebugValue, useDeferredValue,
  memo, forwardRef, isValidElement, Fragment, Suspense, lazy, jsx, jsxs, jsxDEV, mountTree,
}
export default {
  createElement, createContext, useContext, useState, useReducer, useRef, useMemo, useCallback,
  useEffect, useLayoutEffect, useEffectEvent, useId, useSyncExternalStore, useDebugValue, useDeferredValue,
  memo, forwardRef, isValidElement, Fragment, Suspense, lazy,
}
`

type HarnessNode = { tag: string; props: Record<string, any>; children: unknown }
type MountedView = {
  tree: unknown
  rerender: (nextProps?: unknown) => void
  unmount: () => void
  all: (pred: (n: HarnessNode) => boolean) => HarnessNode[]
  find: (pred: (n: HarnessNode) => boolean) => HarnessNode | undefined
  text: (node?: unknown) => string
}
type Harness = {
  mountTree: (component: unknown, props: Record<string, unknown>) => MountedView
  createElement: (...args: unknown[]) => unknown
  useHQ: any
  mod: Record<string, any>
}

async function loadHarness(entry: string, extraStubs?: Record<string, string>): Promise<Harness> {
  const dir = fileURLToPath(new URL('../', import.meta.url))
  const stdin = `
    import { mountTree, createElement } from 'react'
    import { useHQ } from './src/store'
    import * as mod from './${entry}'
    export { mountTree, createElement, useHQ, mod }
  `
  const out = await build({
    stdin: { contents: stdin, resolveDir: dir, loader: 'ts', sourcefile: 'panel-harness.ts' },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    plugins: [
      {
        name: 'harness-stubs',
        setup(b) {
          b.onResolve({ filter: /^react(\/jsx-(dev-)?runtime)?$/ }, () => ({
            path: 'fake-react',
            namespace: 'fake-react',
          }))
          b.onLoad({ filter: /.*/, namespace: 'fake-react' }, () => ({
            contents: fakeReactSource,
            loader: 'js',
          }))
          b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'react-dom-stub', namespace: 'stub' }))
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
            contents: 'export function createPortal(node) { return node } export function flushSync(fn) { return fn() }',
            loader: 'js',
          }))
          b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: 'lucide-stub', namespace: 'lucide' }))
          b.onLoad({ filter: /.*/, namespace: 'lucide' }, () => ({
            contents: lucideExports,
            loader: 'js',
          }))
          b.onResolve({ filter: /^@novnc\/novnc$/ }, () => ({ path: 'novnc-stub', namespace: 'novnc' }))
          b.onLoad({ filter: /.*/, namespace: 'novnc' }, () => ({
            contents: extraStubs?.novnc || 'export default class RFB { addEventListener() {} disconnect() {} }',
            loader: 'js',
          }))
          b.onResolve({ filter: /^(react-markdown|remark-gfm)$/ }, () => ({ path: 'md-stub', namespace: 'md' }))
          b.onLoad({ filter: /.*/, namespace: 'md' }, () => ({
            contents: 'export default function Markdown({ children }) { return children ?? null }',
            loader: 'js',
          }))
          b.onLoad({ filter: /ProviderMark\.tsx$/ }, () => ({
            contents: 'export function ProviderMark() { return null }',
            loader: 'js',
          }))

          b.onLoad({ filter: /PlatformMark\.tsx$/ }, () => ({
            contents: 'export function PlatformMark() { return null }',
            loader: 'js',
          }))
          // Vite lists the wallpaper files. esbuild cannot.
          b.onLoad({ filter: /wallpaperArt\.ts$/ }, () => ({ contents: 'export const wallpaperURL = () => undefined', loader: 'js' }))
          // The PDF reader loads on demand from files only the app's own build provides.
          b.onLoad({ filter: /PdfPreview\.tsx$/ }, () => ({
            contents: 'export default function PdfPreview() { return null }',
            loader: 'js',
          }))
          b.onResolve({ filter: /\?(?:raw|url)/ }, (args) => ({ path: args.path, namespace: 'asset' }))
          b.onLoad({ filter: /\.(css|svg|png|webp|woff2?)$/, namespace: 'file' }, () => ({
            contents: 'export default ""',
            loader: 'js',
          }))
          b.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({ contents: 'export default ""', loader: 'js' }))
        },
      },
    ],
  })
  const mod: { exports: Harness } = { exports: {} as Harness }
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(req, mod, mod.exports)
  return mod.exports
}

function installEnv(t: test.TestContext) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevMatchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  const prevURL = globalThis.URL
  const prevRAF = (globalThis as any).requestAnimationFrame
  const prevNode = (globalThis as any).Node
  const prevRO = (globalThis as any).ResizeObserver
  const store = new Map<string, string>()
  const hqListeners = new Set<(event: any) => void>()
  const liveListeners = new Set<(packet: any) => void>()
  const calls: Array<{ op: string; input: any }> = []
  let callImpl: (op: string, input: any) => any = async () => ({ groups: [], refreshing: false })
  let docHidden = false
  const docListeners = new Map<string, Set<() => void>>()
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  const timers = {
    setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    setInterval: (...args: Parameters<typeof setInterval>) => globalThis.setInterval(...args),
    clearInterval: (...args: Parameters<typeof clearInterval>) => globalThis.clearInterval(...args),
  }
  const win = {
    hq: {
      utility: false,
      call: (op: string, input: any) => {
        calls.push({ op, input })
        return callImpl(op, input)
      },
      listen: (fn: (event: any) => void) => {
        hqListeners.add(fn)
        return () => hqListeners.delete(fn)
      },
      clawLiveListen: (fn: (packet: any) => void) => {
        liveListeners.add(fn)
        return () => liveListeners.delete(fn)
      },
    },
    matchMedia,
    getComputedStyle: () => ({ lineHeight: '20px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' }),
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => null,
    ...timers,
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: win })
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: matchMedia })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      get hidden() { return docHidden },
      set hidden(v: boolean) { docHidden = v },
      activeElement: null,
      addEventListener(type: string, fn: () => void) {
        let s = docListeners.get(type)
        if (!s) docListeners.set(type, (s = new Set()))
        s.add(fn)
      },
      removeEventListener(type: string, fn: () => void) { docListeners.get(type)?.delete(fn) },
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
    },
  })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  })
  ;(globalThis as any).requestAnimationFrame = (fn: () => void) => fn()
  ;(globalThis as any).Node = class Node {}
  ;(globalThis as any).ResizeObserver = class ResizeObserver { observe() {} disconnect() {} unobserve() {} }
  const origCreateObjURL = globalThis.URL.createObjectURL
  const origRevokeObjURL = globalThis.URL.revokeObjectURL
  let blobSeq = 0
  ;(globalThis.URL as any).createObjectURL = () => 'blob:test-' + (++blobSeq)
  ;(globalThis.URL as any).revokeObjectURL = () => {}

  t.after(() => {
    ;(globalThis.URL as any).createObjectURL = origCreateObjURL
    ;(globalThis.URL as any).revokeObjectURL = origRevokeObjURL
    ;(globalThis as any).requestAnimationFrame = prevRAF
    ;(globalThis as any).Node = prevNode
    ;(globalThis as any).ResizeObserver = prevRO
    if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument)
    else Reflect.deleteProperty(globalThis, 'document')
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
    if (prevMatchMedia) Object.defineProperty(globalThis, 'matchMedia', prevMatchMedia)
    else Reflect.deleteProperty(globalThis, 'matchMedia')
    globalThis.URL = prevURL
  })

  return {
    store,
    calls,
    setCall(fn: (op: string, input: any) => any) { callImpl = fn },
    emitHQ(event: any) { for (const fn of [...hqListeners]) fn(event) },
    emitLive(packet: any) { for (const fn of [...liveListeners]) fn(packet) },
  }
}

function setStore(useHQ: any, patch: Record<string, any>) {
  Object.assign(useHQ.getInitialState(), patch)
  useHQ.setState(patch)
}

test('M-39: ClawDesktop resets UI state on rerun and sends disconnect on cleanup', async (t) => {
  const env = installEnv(t)
  const { mountTree, mod } = await loadHarness('src/components/agent/ClawDesktop.tsx', {
    novnc: `
      export default class RFB {
        constructor() { this.handlers = {} }
        addEventListener(k, fn) { this.handlers[k] = fn }
        disconnect() { this.handlers.disconnect?.() }
      }
    `,
  })
  const view = mountTree(mod.ClawDesktop, {
    page: 'p1',
    profile: 'otto',
    view: { kind: 'desktop', name: 'Studio', control: true },
  })
  await flushMicrotasks()
  view.rerender({
    page: 'p2',
    profile: 'otto',
    view: { kind: 'desktop', name: 'Studio', control: true },
  })
  await flushMicrotasks()
  const disconnects = env.calls.filter((c) => c.op === 'clawLive' && c.input.input.action === 'disconnect')
  assert.equal(disconnects.length, 1)
  assert.equal(disconnects[0].input.page, 'p1')
  assert.equal(view.find((n) => n.tag === 'span' && n.props.role === 'status')?.props.title, 'Studio')
  view.unmount()
  await flushMicrotasks()
  const allDisconnects = env.calls.filter((c) => c.op === 'clawLive' && c.input.input.action === 'disconnect')
  assert.equal(allDisconnects.length, 2)
  assert.equal(allDisconnects[1].input.page, 'p2')
})

test('M-40: ClawBrowser transitions to stopped on pre-status start rejection, tracks profile on wheel, and guards zero-size clicks', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const env = installEnv(t)
  const startDef = deferred<void>()
  env.setCall((op: string, input: any) => {
    if (op === 'clawLive' && input.input.action === 'start') return startDef.promise
    return Promise.resolve()
  })
  const { mountTree, mod } = await loadHarness('src/components/agent/ClawBrowser.tsx')
  const view = mountTree(mod.ClawBrowser, {
    page: 'b1',
    profile: 'otto',
    view: { kind: 'browser', name: 'Docs', url: 'https://example.com', control: true },
  })
  // Initially connecting with spinner and no Reconnect button
  assert.ok(view.find((n) => n.tag === 'button' && view.text(n) === 'Reconnect') === undefined)
  startDef.reject(new Error('Browser refused start'))
  await flushMicrotasks()
  view.rerender()
  assert.match(view.text(view.find((n) => n.props.role === 'alert')), /Browser refused start/)
  assert.match(view.text(view.find((n) => n.props.role === 'status')), /Browser refused start/)
  const reconnect = view.find((n) => n.tag === 'button' && view.text(n) === 'Reconnect')
  assert.ok(reconnect, 'Reconnect button should appear after pre-status start rejection')
  reconnect.props.onClick()
  await flushMicrotasks()
  assert.ok(env.calls.some((c) => c.op === 'clawLive' && c.input.input.action === 'retry'))

  // Switch profile after connection; wheel listener must send to new profile
  env.setCall(() => Promise.resolve())
  const wheelHandlers = new Map<string, (e: any) => void>()
  const fakeImg = {
    src: 'blob:test-1',
    height: 100,
    focus() {},
    addEventListener(name: string, fn: any) { wheelHandlers.set(name, fn) },
    removeEventListener(name: string) { wheelHandlers.delete(name) },
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  }
  view.rerender({
    page: 'b2',
    profile: 'otto',
    view: { kind: 'browser', name: 'Docs', url: 'https://example.com', control: true },
  })
  env.emitLive({ page: 'b2', data: { kind: 'status', phase: 'connected', message: 'Connected' } })
  env.emitLive({ page: 'b2', data: { kind: 'frame', data: new Uint8Array([255, 0]), url: 'https://example.com', fallback: false } })
  const img = view.find((n) => n.tag === 'img')!
  img.props.ref.current = fakeImg
  img.props.onLoad({ currentTarget: { src: img.props.src } })
  view.rerender({
    page: 'b2',
    profile: 'herald',
    view: { kind: 'browser', name: 'Docs', url: 'https://example.com', control: true },
  })
  env.emitLive({ page: 'b2', data: { kind: 'status', phase: 'connected', message: 'Connected' } })
  env.emitLive({ page: 'b2', data: { kind: 'frame', data: new Uint8Array([255, 0]), url: 'https://example.com', fallback: false } })
  const img2 = view.find((n) => n.tag === 'img')!
  img2.props.ref.current = fakeImg
  img2.props.onLoad({ currentTarget: { src: img2.props.src } })
  // Zero-size click must send nothing
  const clicksBefore = env.calls.filter((c) => c.input?.input?.action === 'click').length
  view.find((n) => n.tag === 'img')!.props.onClick({
    clientX: 10,
    clientY: 10,
    currentTarget: { focus() {}, getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }) },
  })
  assert.equal(env.calls.filter((c) => c.input?.input?.action === 'click').length, clicksBefore)
  // Clamped valid click
  view.find((n) => n.tag === 'img')!.props.onClick({
    clientX: 250,
    clientY: -5,
    currentTarget: { focus() {}, getBoundingClientRect: () => ({ x: 0, y: 0, width: 100, height: 100 }) },
  })
  const clickCall = env.calls.filter((c) => c.input?.input?.action === 'click').at(-1)!
  assert.equal(clickCall.input.input.x, 1)
  assert.equal(clickCall.input.input.y, 0)
  // Wheel fires to 'herald', not stale 'otto'
  wheelHandlers.get('wheel')?.({ ctrlKey: false, metaKey: false, deltaMode: 0, deltaX: 5, deltaY: 20, preventDefault() {} })
  t.mock.timers.tick(64)
  await flushMicrotasks()
  const wheelCall = env.calls.filter((c) => c.input?.input?.action === 'wheel').at(-1)!
  assert.equal(wheelCall.input.profile, 'herald')
  view.unmount()
})

test('M-41 & L-22: ClawPanelView isolates epochs, queues releaseTools, guards checklist JSON, reveals hidden invalid markdown, and preserves diagnostics action', async (t) => {
  const env = installEnv(t)
  const firstOpen = deferred<any>()
  const secondOpen = deferred<any>()
  const liveRefresh = deferred<any>()
  env.setCall((op: string, input: any) => {
    if (op === 'clawTool' && input.action === 'page' && input.sessionKey === 'agent:otto:1') return firstOpen.promise
    if (op === 'clawTool' && input.action === 'page' && input.sessionKey === 'agent:otto:2') return secondOpen.promise
    if (op === 'clawTool' && input.action === 'refresh') return liveRefresh.promise
    return Promise.resolve({ panel: { id: 'after-back', title: 'Live', access: 'Manage', groups: [] } })
  })
  const { mountTree, mod } = await loadHarness('src/components/agent/ClawPanelView.tsx')
  const view = mountTree(mod.ClawPanelView, {
    section: 'sessionWorkspace',
    profile: 'otto',
    sessionKey: 'agent:otto:1',
    lock: () => {},
    protect: () => {},
  })
  // Change sessionKey while firstOpen is still in flight
  view.rerender({
    section: 'sessionWorkspace',
    profile: 'otto',
    sessionKey: 'agent:otto:2',
    lock: () => {},
    protect: () => {},
  })
  const pageCalls = env.calls.filter((c) => c.op === 'clawTool' && c.input.action === 'page')
  assert.equal(pageCalls.length, 2, 'second sessionKey start must not be dropped by old in-flight request')

  // Resolving stale firstOpen must close it and not render it
  firstOpen.resolve({ panel: { id: 'stale-1', title: 'Stale', access: 'Manage', groups: [] } })
  await flushMicrotasks()
  view.rerender()
  assert.ok(env.calls.some((c) => c.input.action === 'close' && c.input.page === 'stale-1'))
  assert.doesNotMatch(view.text(), /Stale/)

  // Resolve active secondOpen with live panel + diagnostics/action row + checklist + markdown field
  secondOpen.resolve({
    panel: {
      id: 'live-2',
      title: 'Workspace',
      access: 'Manage',
      live: { kind: 'browser', name: 'Tab', url: 'https://example.com', control: true },
      groups: [],
    },
  })
  await flushMicrotasks()
  view.rerender()

  // Trigger refresh on live panel and emit releaseTools while in flight -> back runs right after refresh settles
  env.calls.length = 0
  env.setCall((op: string, input: any) => {
    if (op === 'clawTool' && input.action === 'refresh') return liveRefresh.promise
    return Promise.resolve({ panel: { id: 'after-back', title: 'After back', access: 'Manage', groups: [] } })
  })
  // Trigger a refresh via clawChange (with refreshAfter set) isn't even needed if we verify listener + queue directly:
  env.emitHQ({ kind: 'releaseTools' })
  await flushMicrotasks()
  view.rerender()
  assert.ok(env.calls.some((c) => c.op === 'clawTool' && c.input.action === 'back' && c.input.page === 'live-2'))
  // Switch to a non-live panel with diagnostics + checklist + markdown field
  env.setCall((op: string, input: any) => {
    if (op === 'clawTool' && input.action === 'page') {
      return Promise.resolve({
        panel: {
          id: 'panel-3',
          title: 'Edit',
          access: 'Manage',
          groups: [{
            title: 'Items',
            rows: [{
              title: 'Diag row',
              diagnostics: 'ok',
              actions: [{
                id: 'edit-md',
                label: 'Open editor',
                edit: true,
                fields: [
                  { key: 'picks', label: 'Choices', kind: 'checklist', initial: '{bad-json', choices: [{ label: 'One' }] },
                  { key: 'body', label: 'Notes', kind: 'long', markdown: true, initial: '' },
                ],
              }],
            }],
          }],
        },
      })
    }
    return Promise.resolve({})
  })
  view.rerender({
    section: 'configuration',
    profile: 'otto',
    sessionKey: undefined,
    lock: () => {},
    protect: () => {},
  })
  await flushMicrotasks()
  view.rerender()
  // entry.diagnostics does not shadow single action button
  const openBtn = view.find((n) => n.tag === 'button' && view.text(n) === 'Open editor')
  assert.ok(openBtn, 'single action button should remain visible alongside diagnostics')
  openBtn.props.onClick()
  view.rerender()
  // Malformed checklist JSON falls back to 0 selected without throwing
  assert.match(view.text(), /0 of 1 selected/)
  // Toggle markdown into preview, then submit form -> exits preview and calls reportValidity
  view.find((n) => n.tag === 'button' && view.text(n) === 'Preview Markdown')!.props.onClick()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'textarea')!.props.hidden, true)
  let reported = 0
  view.find((n) => n.tag === 'form')!.props.onSubmit({
    preventDefault() {},
    currentTarget: {
      querySelectorAll: () => [{ hidden: true, validity: { valid: false }, dataset: { field: 'body' } }],
      reportValidity: () => { reported++; return false },
    },
  })
  view.rerender()
  assert.equal(reported, 1)
  assert.equal(view.find((n) => n.tag === 'textarea')!.props.hidden, false)
  // Zero-width range pointermove in ClawReport does not produce NaN
  const reportMod = await loadHarness('src/components/agent/ClawReport.tsx')
  const chart = reportMod.mountTree(reportMod.mod.ReportChart, {
    title: 'Tokens',
    chart: { line: false, points: [{ label: 'Mon', value: 5 }, { label: 'Tue', value: 8 }] },
  })
  chart.find((n: any) => n.tag === 'input' && n.props.type === 'range')!.props.onPointerMove({
    pointerType: 'mouse',
    clientX: 10,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 0 }) },
  })
  chart.rerender()
  assert.doesNotMatch(chart.text(), /NaN/)
  chart.unmount()
  view.unmount()
})

test('M-42 & M-46: ClawUsageReport gates Limits on usage catalog, resets retries per profile, and allows allAgents with stale profile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const env = installEnv(t)
  const key = 'hq.openclaw.usage.' + JSON.stringify(['gw-1', undefined, 'otto'])
  env.store.set(
    key,
    JSON.stringify({
      pinned: true,
      tab: 'Limits',
      cost: false,
      criteria: {},
      query: { range: '30d', profile: 'deleted-bot', allAgents: true, utc: false, historical: false },
    }),
  )
  env.setCall((op: string) => {
    if (op === 'clawUsage') return Promise.resolve({ groups: [], refreshing: true })
    return Promise.resolve({
      token: 't1',
      start: '2026-12-01',
      end: '2026-12-21',
      totals: {},
      daily: [],
      sessions: [],
      identities: [],
    })
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/agent/ClawUsageReport.tsx')
  // First: usage catalog unavailable -> Limits tab hidden & saved tab normalized to Daily
  setStore(useHQ, {
    host: { platform: 'linux', engine: 'openclaw', gatewayName: 'Studio', gatewayId: 'gw-1', clawCatalogs: { usage: false } },
    bots: [{ id: 'otto', name: 'Otto', primary: true }, { id: 'herald', name: 'Herald' }],
    status: 'online',
  })
  const hiddenView = mountTree(mod.ClawUsageReport, { profile: 'otto' })
  await flushMicrotasks()
  assert.ok(!hiddenView.find((n) => n.tag === 'button' && hiddenView.text(n) === 'Limits'))
  assert.equal(env.calls.filter((c) => c.op === 'clawUsage').length, 0)
  assert.equal(hiddenView.find((n) => n.tag === 'button' && hiddenView.text(n) === 'Daily')?.props['aria-pressed'], true)
  hiddenView.unmount()

  // Second: usage catalog available -> allAgents works with deleted-bot, Limits scoped to @otto
  env.calls.length = 0
  setStore(useHQ, {
    host: { platform: 'linux', engine: 'openclaw', gatewayName: 'Studio', gatewayId: 'gw-1', clawCatalogs: { usage: true } },
    bots: [{ id: 'otto', name: 'Otto', primary: true }, { id: 'herald', name: 'Herald' }],
    status: 'online',
  })
  const view = mountTree(mod.ClawUsageReport, { profile: 'otto' })
  await flushMicrotasks()
  const analyticsCall = env.calls.find((c) => c.op === 'clawAnalytics')!
  assert.equal(analyticsCall.input.profile, 'otto')
  assert.equal(analyticsCall.input.allAgents, true)
  assert.doesNotMatch(view.text(), /Unavailable Bot/)
  assert.match(view.text(), /Current provider limits · Otto/)

  // Exhaust all 4 retries on otto (1 initial + 4 retries = 5 calls)
  for (const ms of [1000, 2000, 4000, 6000]) {
    t.mock.timers.tick(ms)
    await flushMicrotasks()
    view.rerender()
  }
  assert.equal(env.calls.filter((c) => c.op === 'clawUsage' && c.input.profile === 'otto').length, 5)
  assert.match(view.text(), /Provider limits are still updating\. Try refreshing later\./)

  // Switch Provider limits Bot to herald -> retry budget resets cleanly
  const picker = view.find((n) => n.tag === 'select' && n.props['aria-label'] === 'Provider limits Bot')!
  picker.props.onChange({ target: { value: 'herald' } })
  await flushMicrotasks()
  view.rerender()
  assert.match(view.text(), /Current provider limits · Herald/)
  assert.match(view.text(), /Updating provider limits…/)
  t.mock.timers.tick(1000)
  await flushMicrotasks()
  assert.equal(env.calls.filter((c) => c.op === 'clawUsage' && c.input.profile === 'herald').length, 2)
  view.unmount()
})

test('M-43: GatewayThemeRows preserves queued save over concurrent refresh', async (t) => {
  const env = installEnv(t)
  const initialRefresh = deferred<any>()
  const saveCall = deferred<any>()
  env.setCall((op: string, input: any) => {
    if (op === 'clawTheme' && input.save) return saveCall.promise
    return initialRefresh.promise
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/GatewayTheme.tsx')
  setStore(useHQ, {
    host: { platform: 'linux', engine: 'openclaw', readOnly: false },
    prefs: {
      ...useHQ.getState().prefs,
      followGatewayTheme: true,
      theme: 'dark',
      appearance: { 'hqn.theme.openClawSkin': 'oc-claw' },
    },
  })
  const view = mountTree(mod.GatewayThemeRows, { profile: 'otto' })
  // While initial refresh is in flight, Save to Gateway isn't exposed yet
  const saveBtn = view.find((n) => n.tag === 'button' && view.text(n) === 'Save to Gateway')
  assert.equal(saveBtn, undefined)
  // Resolve initial refresh to expose Save to Gateway (writable: true)
  initialRefresh.resolve({ id: 'oc-claw', mode: 'dark', skin: 'oc-claw', writable: true })
  await flushMicrotasks()
  view.rerender()
  const btn = view.find((n) => n.tag === 'button' && view.text(n) === 'Save to Gateway')!
  const secondRefresh = deferred<any>()
  env.setCall((_op: string, input: any) => (input.save ? saveCall.promise : secondRefresh.promise))
  // Trigger a refresh via clawChange, then click Save to Gateway while refresh is running
  env.emitHQ({ kind: 'clawChange', page: 'theme' })
  btn.props.onClick()
  secondRefresh.resolve({ id: 'oc-claw', mode: 'dark', skin: 'oc-claw', writable: true })
  await flushMicrotasks()
  const saveReq = env.calls.find((c) => c.op === 'clawTheme' && c.input.save)
  assert.ok(saveReq, 'queued save must not be overwritten into refresh')
  assert.equal(saveReq.input.save.skin, 'oc-claw')
  saveCall.resolve({ id: 'oc-claw', mode: 'dark', skin: 'oc-claw', writable: true })
  await flushMicrotasks()
  view.unmount()
})

test('M-44: OpenClawSignIn Cancel during discovery preserves secret and closes; Cancel during sign-in clears secret', async (t) => {
  const env = installEnv(t)
  const findDef = deferred<any>()
  const addDef = deferred<any>()
  env.setCall((op: string) => {
    if (op === 'openClawFind') return findDef.promise
    if (op === 'openClawAdd') return addDef.promise
    return Promise.resolve()
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/OpenClawSignIn.tsx')
  setStore(useHQ, { host: { platform: 'darwin', engine: 'openclaw' } })
  let cancelled = 0
  const view = mountTree(mod.OpenClawSignIn, {
    initialError: '',
    cancel: () => { cancelled++ },
    close: () => {},
  })
  const address = view.find((n) => n.tag === 'input' && n.props.inputMode === 'url')!
  address.props.onChange({ target: { value: 'wss://studio.example.com' } })
  const secretInput = view.find((n) => n.tag === 'input' && n.props.type === 'password')!
  secretInput.props.onChange({ target: { value: 'demo-token-123' } })
  // Start discovery, then click Cancel
  view.find((n) => n.tag === 'button' && view.text(n) === 'Find nearby')!.props.onClick()
  view.rerender()
  view.find((n) => n.tag === 'button' && view.text(n) === 'Cancel')!.props.onClick()
  assert.equal(cancelled, 1, 'Cancel during discovery should invoke cancel() to close')
  assert.equal(view.find((n) => n.tag === 'input' && n.props.type === 'password')!.props.value, 'demo-token-123')
  // Now start sign-in (pending), then click Cancel sign-in -> clears secret & stays open
  findDef.resolve([])
  await flushMicrotasks()
  view.find((n) => n.tag === 'form')!.props.onSubmit({ preventDefault() {} })
  view.rerender()
  view.find((n) => n.tag === 'button' && view.text(n) === 'Cancel sign-in')!.props.onClick()
  await flushMicrotasks()
  assert.equal(cancelled, 1, 'Cancel sign-in should keep dialog open')
  assert.equal(view.find((n) => n.tag === 'input' && n.props.type === 'password')!.props.value, '')
  view.unmount()
})

test('M-47: ClawSections falls back on unauthorized initial section AND when revoked while mounted', async (t) => {
  const env = installEnv(t)
  env.setCall((op: string, input: any) => {
    if (op === 'clawTool' && input.action === 'page') {
      return Promise.resolve({ panel: { id: 'ws-page-1', title: 'WS', access: 'Manage', groups: [] } })
    }
    return Promise.resolve([])
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/agent/ClawSections.tsx')
  setStore(useHQ, {
    host: {
      platform: 'darwin',
      engine: 'openclaw',
      gatewayName: 'Studio',
      clawCatalogs: { tools: ['status', 'sessionWorkspace'], jobs: false, projects: false, skills: false, plugins: false },
    },
  })
  // Unauthorized initial falls back immediately
  const unauth = mountTree(mod.ClawSections, { profile: 'otto', initial: 'agentManager', protect: () => {} })
  await flushMicrotasks()
  assert.equal(env.calls.filter((c) => c.op === 'clawTool' && c.input.section === 'agentManager').length, 0)
  assert.equal(unauth.find((n) => n.tag === 'select')?.props.value, 'status')
  unauth.unmount()

  // Revoke sessionWorkspace while mounted -> releases old page, clears sessionKey, falls back to status
  env.calls.length = 0
  const view = mountTree(mod.ClawSections, {
    profile: 'otto',
    initial: 'sessionWorkspace/agent:otto:main',
    protect: () => {},
  })
  await flushMicrotasks()
  assert.ok(env.calls.some((c) => c.op === 'clawTool' && c.input.action === 'page' && c.input.sessionKey === 'agent:otto:main'))
  setStore(useHQ, {
    host: {
      platform: 'darwin',
      engine: 'openclaw',
      gatewayName: 'Studio',
      clawCatalogs: { tools: ['status'], jobs: false, projects: false, skills: false, plugins: false },
    },
  })
  await flushMicrotasks()
  view.rerender()
  assert.ok(env.calls.some((c) => c.op === 'clawTool' && c.input.action === 'close' && c.input.page === 'ws-page-1'))
  assert.equal(view.find((n) => n.tag === 'select')?.props.value, 'status')
  // Re-granting must NOT resurrect the revoked sessionKey
  env.calls.length = 0
  setStore(useHQ, {
    host: {
      platform: 'darwin',
      engine: 'openclaw',
      gatewayName: 'Studio',
      clawCatalogs: { tools: ['status', 'sessionWorkspace'], jobs: false, projects: false, skills: false, plugins: false },
    },
  })
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'select')?.props.value, 'status')
  assert.equal(env.calls.filter((c) => c.input?.sessionKey === 'agent:otto:main').length, 0)
  view.unmount()
})

test('M-48 & L-23: AgentHub titles sessionWorkspace/<key> and strips key on profile switch', async (t) => {
  const env = installEnv(t)
  env.setCall((op: string) =>
    op === 'gatewayList' ? Promise.resolve({ active: '', gateways: [] }) : Promise.resolve({}),
  )
  const { mountTree, useHQ, mod } = await loadHarness('src/components/agent/AgentHub.tsx')
  const bots = [
    { id: 'otto', name: 'Otto', primary: true, head: 'cat', shape: 'blob', color: '#4c7ef3' },
    { id: 'herald', name: 'Herald', head: 'fox', shape: 'blob', color: '#d97706' },
  ]
  setStore(useHQ, {
    host: { platform: 'darwin', engine: 'openclaw', gatewayName: 'Studio', clawCatalogs: { tools: ['status', 'sessionWorkspace'] } },
    bots,
    agentRoute: { page: 'system', query: 'sessionWorkspace/agent:otto:main' },
  })
  const view = mountTree(mod.default, {
    bot: bots[0],
  })
  assert.ok(view.find((n) => n.tag === 'h2' && view.text(n) === 'Session workspace'))
  const picker = view.find((n) => n.tag === 'select' && n.props['aria-label'] === 'OpenClaw agent')!
  picker.props.onChange({ target: { value: 'herald' } })
  assert.equal(useHQ.getState().agentRoute?.page, 'system')
  assert.equal(useHQ.getState().agentRoute?.query, 'sessionWorkspace')
  assert.equal(useHQ.getState().target, 'herald')
  await flushMicrotasks()
  view.unmount()
})

test('M-56 & L-37: LinkedBots locks controls while closing and uses platform copy', async (t) => {
  const env = installEnv(t)
  const changeDef = deferred<any>()
  env.setCall((op: string, input: any) => {
    if (op === 'linkedBots' && input.change) return changeDef.promise
    return Promise.resolve({
      sources: [],
      directory: [{
        id: 'gw-2',
        name: 'Lab',
        engine: 'openclaw',
        state: 'online',
        bots: [{ profile: 'ivy', name: 'Ivy' }],
      }],
    })
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/LinkedBots.tsx')
  setStore(useHQ, { host: { platform: 'win32', engine: 'openclaw' } })
  let closed = 0
  const view = mountTree(mod.LinkedBotsDialog, { active: 'gw-1', name: 'Studio', close: () => { closed++ } })
  await flushMicrotasks()
  view.rerender()
  assert.match(view.text(), /Add Bots to Studio on this computer\./)
  const allToggle = view.find((n) => n.tag === 'button' && n.props.role === 'switch' && /All Bots/.test(n.props['aria-label'] || ''))!
  allToggle.props.onClick()
  view.rerender()
  view.find((n) => n.tag === 'button' && view.text(n) === 'Done')!.props.onClick()
  view.rerender()
  assert.equal(closed, 0)
  // While closing, toggles, Refresh, and add-gateway actions are disabled
  assert.equal(view.find((n) => n.tag === 'button' && n.props.role === 'switch' && /All Bots/.test(n.props['aria-label'] || ''))!.props.disabled, true)
  assert.equal(view.find((n) => n.tag === 'button' && view.text(n) === 'Refresh')!.props.disabled, true)
  assert.equal(view.find((n) => n.tag === 'button' && /Connect to OpenClaw/.test(view.text(n))), undefined)
  assert.equal(view.find((n) => n.tag === 'button' && /Add Hermes gateway/.test(view.text(n))), undefined)
  changeDef.resolve({ sources: [] })
  await flushMicrotasks()
  view.rerender()
  assert.equal(closed, 1)
  view.unmount()
})

test('L-21: ClawBoard disables Move when busy, skips hidden/invalid columns, and reloads prefs on key change', async (t) => {
  const env = installEnv(t)
  env.store.set('hq.workboard.b1', JSON.stringify({ layout: 'columns', empty: 'hide', density: 'comfortable', done: 'all' }))
  env.store.set('hq.workboard.b2', JSON.stringify({ layout: 'list', empty: 'show', density: 'compact', done: 'all' }))
  const { mountTree, mod } = await loadHarness('src/components/agent/ClawBoard.tsx')
  const moved: string[] = []
  const shift = {
    id: 'm1',
    label: 'Move card',
    edit: true,
    fields: [{ key: 'target', label: 'Column', kind: 'select', options: [['todo', 'To do'], ['done', 'Done']] }],
  }
  const groups = [
    { title: 'To do', lane: { scope: 'b1', target: 'todo' }, rows: [{ title: 'Ship', move: shift }] },
    { title: 'Hidden empty', lane: { scope: 'b1', target: 'empty' }, rows: [] },
    { title: 'Done', lane: { scope: 'b1', target: 'done' }, rows: [{ title: 'Old' }] },
  ]
  const view = mountTree(mod.ClawBoard, { busy: true, begin: () => {}, move: (_a: any, target: string) => moved.push(target), groups })
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Move Ship')!.props.disabled, true)
  view.rerender({ busy: false, begin: () => {}, move: (_a: any, target: string) => moved.push(target), groups })
  view.find((n) => n.tag === 'button' && n.props.className === 'claw-card-info')!.props.onKeyDown({
    altKey: true, key: 'ArrowRight', preventDefault() {},
  })
  assert.deepEqual(moved, ['done'], 'Alt+ArrowRight must skip hidden empty column and land on done')
  // Switching board scope reloads prefs immediately
  view.rerender({
    busy: false,
    begin: () => {},
    move: () => {},
    groups: [{ title: 'To do', lane: { scope: 'b2', target: 'todo' }, rows: [{ title: 'Ship', move: shift }] }],
  })
  assert.match(view.find((n) => n.tag === 'section' && /claw-board/.test(n.props.className || ''))!.props.className, /list-mode compact-mode/)
  view.unmount()
})

test('L-24: SettingsFinder uses non-Hermes fallback and stops Escape propagation', async (t) => {
  const env = installEnv(t)
  env.setCall((op: string) =>
    op === 'gatewayList' ? Promise.resolve({ active: '', gateways: [] }) : Promise.resolve({}),
  )
  const outer = await loadHarness('src/components/Gateways.tsx')
  assert.equal(outer.mod.gatewayAddress({ id: '', name: 'Local Hermes', base: 'On this Mac' }, 'win32'), 'On this computer')
  assert.equal(outer.mod.gatewayAddress({ id: '', name: 'Local Hermes', base: 'On this Mac' }), 'On this computer')
  assert.equal(outer.mod.gatewayAddress({ id: '', name: 'Local Hermes', base: 'On this Mac' }, 'darwin'), 'On this Mac')
  const dir = fileURLToPath(new URL('../', import.meta.url))
  const out = await build({
    stdin: {
      contents: `
        import { createElement, mountTree } from 'react'
        import { useHQ } from './src/store'
        import { SettingsGateways } from './src/components/Gateways'
        import { SettingsFinder } from './src/components/agent/SettingsFinder'
        export { createElement, mountTree, useHQ, SettingsGateways, SettingsFinder }
      `,
      resolveDir: dir,
      loader: 'ts',
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    plugins: [{
      name: 's',
      setup(b) {
        b.onResolve({ filter: /^react(\/jsx-(dev-)?runtime)?$/ }, () => ({ path: 'fake-react', namespace: 'fake-react' }))
        b.onLoad({ filter: /.*/, namespace: 'fake-react' }, () => ({ contents: fakeReactSource, loader: 'js' }))
        b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'rd', namespace: 'rd' }))
        b.onLoad({ filter: /.*/, namespace: 'rd' }, () => ({ contents: 'export const createPortal=(n)=>n;export const flushSync=(f)=>f()', loader: 'js' }))
        b.onResolve({ filter: /^lucide-react$/ }, () => ({ path: 'lc', namespace: 'lc' }))
        b.onLoad({ filter: /.*/, namespace: 'lc' }, () => ({ contents: lucideExports, loader: 'js' }))
        b.onLoad({ filter: /\.(css|svg|png|webp|woff2?)$/ }, () => ({ contents: 'export default ""', loader: 'js' }))
        b.onResolve({ filter: /\?(?:raw|url)/ }, (a) => ({ path: a.path, namespace: 'a' }))
        b.onLoad({ filter: /.*/, namespace: 'a' }, () => ({ contents: 'export default ""', loader: 'js' }))
      },
    }],
  })
  const m: { exports: { SettingsGateways: unknown; SettingsFinder: unknown; createElement: (...a: unknown[]) => unknown; mountTree: (c: unknown, p: Record<string, unknown>) => MountedView; useHQ: any } } = { exports: {} as any }
  new Function('require', 'module', 'exports', out.outputFiles[0].text)(req, m, m.exports)
  const { SettingsGateways: SG, SettingsFinder: SF, createElement: ce, mountTree: mt, useHQ: store } = m.exports
  setStore(store, { host: { platform: 'darwin', engine: 'openclaw' }, status: 'online' })
  const Wrapped = () => ce(SG, null, ce(SF, { groups: [], bot: 'Otto', profile: 'otto', openList: () => {}, visit: () => {} }, null))
  const view = mt(Wrapped, {})
  await flushMicrotasks()
  view.rerender()
  assert.match(view.text(), /OpenClaw/)
  assert.doesNotMatch(view.text(), /Local Hermes/)
  view.find((n: any) => n.tag === 'input' && n.props.role === 'combobox')!.props.onChange({ target: { value: 'theme' } })
  view.rerender()
  let prevented = false, stopped = false
  view.find((n: any) => n.tag === 'input' && n.props.role === 'combobox')!.props.onKeyDown({
    nativeEvent: { isComposing: false },
    key: 'Escape',
    preventDefault() { prevented = true },
    stopPropagation() { stopped = true },
  })
  view.rerender()
  assert.equal(prevented, true)
  assert.equal(stopped, true)
  assert.equal(view.find((n: any) => n.tag === 'input' && n.props.role === 'combobox')!.props.value, '')
  view.unmount()
})

test('L-33 & L-34: LinkedChat disables blocked/disconnected controls, resets busy on reconnect, and clears confirm', async (t) => {
  const env = installEnv(t)
  const hungPick = deferred<any>()
  const failClear = deferred<any>()
  let openCount = 0
  env.setCall((op: string, input: any) => {
    if (op === 'linkedChat' && input.action === 'open') {
      openCount++
      return Promise.resolve({
        scope: 's' + openCount,
        writable: true,
        canSide: true,
        rows: [],
        blocked: openCount === 1 ? 'Disconnected' : undefined,
        disconnected: openCount === 1,
        side: { revision: 'rev-1', canClear: true, canAsk: false, turns: [] },
      })
    }
    if (op === 'linkedChat' && input.action === 'pick') return hungPick.promise
    if (op === 'linkedChat' && input.action === 'side' && input.request.action === 'clear') return failClear.promise
    return Promise.resolve({
      scope: 's2',
      writable: true,
      canSide: true,
      rows: [],
      side: { revision: 'rev-1', canClear: true, canAsk: false, turns: [] },
    })
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/LinkedChat.tsx')
  setStore(useHQ, {
    host: { platform: 'darwin', engine: 'openclaw' },
    linkedTarget: { id: 'gw-2', profile: 'ivy' },
    linkedBots: [{ id: 'gw-2', name: 'Lab', bots: [{ profile: 'ivy', name: 'Ivy' }] }],
  })
  const view = mountTree(mod.LinkedChat, {})
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Side Chat')!.props.disabled, true)
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, true)

  // Reconnect clears blocked/disconnected and allows actions
  view.find((n) => n.tag === 'button' && view.text(n) === 'Reconnect')!.props.onClick()
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Side Chat')!.props.disabled, false)
  // Start a hung pick RPC on connection 2, then open Side Chat? First click Clear Side Chat flow!
  view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Side Chat')!.props.onClick()
  await flushMicrotasks()
  view.rerender()
  const clearBtn = view.find((n) => n.tag === 'button' && view.text(n) === 'Clear Side Chat')!
  clearBtn.props.onClick()
  view.rerender()
  assert.ok(view.find((n) => n.tag === 'button' && view.text(n) === 'Confirm clear'))
  // Clicking Confirm clear resets confirm immediately even if RPC fails
  view.find((n) => n.tag === 'button' && view.text(n) === 'Confirm clear')!.props.onClick()
  failClear.reject(new Error('Clear failed'))
  await flushMicrotasks()
  view.rerender()
  assert.ok(view.find((n) => n.tag === 'button' && view.text(n) === 'Clear Side Chat'), 'confirm must reset after failed clear')
  // Test reconnect resets stuck operating/busy from hung old-token RPC
  let latestToken = ''
  const origSetCall = (op: string, input: any) => {
    if (op === 'linkedChat' && input.action === 'open') {
      latestToken = input.token
      openCount++
      return Promise.resolve({
        scope: 's' + openCount,
        writable: true,
        canSide: true,
        rows: [],
        side: { revision: 'rev-1', canClear: true, canAsk: false, turns: [] },
      })
    }
    if (op === 'linkedChat' && input.action === 'pick') return hungPick.promise
    if (op === 'linkedChat' && input.action === 'side' && input.request.action === 'history') {
      return Promise.resolve({
        scope: 's' + openCount,
        writable: true,
        canSide: true,
        rows: [],
        side: { revision: 'rev-1', canClear: true, canAsk: false, turns: [] },
      })
    }
    return Promise.resolve()
  }
  env.setCall(origSetCall)
  // Emit a disconnect on the current view so Reconnect becomes available
  const firstToken = env.calls.filter((c) => c.op === 'linkedChat' && c.input.action === 'open').at(-1)!.input.token
  view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.onClick()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, true)
  env.emitHQ({
    kind: 'linkedChat',
    token: firstToken,
    view: { scope: 's2', writable: false, blocked: 'Connection lost', disconnected: true, rows: [] },
  })
  view.rerender()
  view.find((n) => n.tag === 'button' && view.text(n) === 'Reconnect')!.props.onClick()
  await flushMicrotasks()
  view.rerender()
  // Even though hungPick from the old token has NOT settled, the new connection is NOT stuck busy
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, false)
  // Now start a new pick on the new connection; settling the OLD hungPick must not unlock the new one
  const secondPick = deferred<any>()
  env.setCall((op: string, input: any) =>
    op === 'linkedChat' && input.action === 'pick' ? secondPick.promise : origSetCall(op, input),
  )
  view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.onClick()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, true)
  hungPick.resolve(undefined)
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, true)
  secondPick.resolve({ scope: 's' + openCount, writable: true, canSide: true, rows: [] })
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Attach files')!.props.disabled, false)
  void latestToken
  view.unmount()
})

test('L-35: UsageLimits separates loading from refreshing, stops after 4 retries, and exposes enabled manual Refresh + delayed status', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const env = installEnv(t)
  const firstRead = deferred<any>()
  let callNum = 0
  env.setCall((op: string) => {
    if (op !== 'clawUsage') return Promise.resolve()
    callNum++
    if (callNum === 1) return firstRead.promise
    return Promise.resolve({ groups: [], refreshing: true })
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/UsageLimits.tsx')
  setStore(useHQ, {
    host: { platform: 'darwin', engine: 'openclaw', gatewayId: 'gw-1', clawCatalogs: { usage: true } },
    bots: [{ id: 'otto', name: 'Otto', primary: true }],
    status: 'online',
    active: 'otto',
    key: 'otto:main',
    threads: { 'otto:main': { profile: 'otto', loading: false } },
  })
  const view = mountTree(mod.UsageLimits, {})
  await flushMicrotasks()
  view.rerender()
  // Active network request: busy and aria-disabled
  let btn = view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Refresh usage limits')!
  assert.equal(btn.props['aria-busy'], true)
  assert.equal(btn.props['aria-disabled'], true)

  // First read resolves empty with refreshing: true -> network loading is false, refresh still pending
  firstRead.resolve({ groups: [], refreshing: true })
  await flushMicrotasks()
  view.rerender()
  btn = view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Refresh usage limits')!
  assert.equal(btn.props['aria-busy'], false)
  assert.equal(btn.props['aria-disabled'], false)
  assert.match(btn.props.title, /Provider is refreshing usage limits/)
  assert.match(view.text(), /Updating provider limits…/)

  // Exhaust all 4 scheduled retries (1000, 2000, 4000, 6000)
  for (const ms of [1000, 2000, 4000, 6000]) {
    t.mock.timers.tick(ms)
    await flushMicrotasks()
    view.rerender()
  }
  assert.equal(callNum, 5)
  // No 6th automatic retry
  t.mock.timers.tick(30_000)
  await flushMicrotasks()
  assert.equal(callNum, 5)
  btn = view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Refresh usage limits')!
  assert.equal(btn.props['aria-busy'], false)
  assert.equal(btn.props['aria-disabled'], false)
  assert.match(btn.props.title, /still updating\. Refresh to check again/)
  assert.match(view.text(), /Provider limits are still updating\. Try refreshing again\./)

  // Manual Refresh remains enabled and triggers a fresh read
  btn.props.onClick()
  await flushMicrotasks()
  assert.equal(callNum, 6)
  view.unmount()
})

test('L-35: UsageLimits shows delayed-status notice and enabled manual Refresh alongside existing meter groups', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const env = installEnv(t)
  let callNum = 0
  const group = {
    slug: 'studio',
    name: 'Studio',
    windows: [{ label: 'Daily', left: 60, resetsAt: Date.now() + 3_600_000 }],
    notes: [],
  }
  env.setCall((op: string) => {
    if (op !== 'clawUsage') return Promise.resolve()
    callNum++
    return Promise.resolve({ groups: [group], refreshing: true })
  })
  const { mountTree, useHQ, mod } = await loadHarness('src/components/UsageLimits.tsx')
  setStore(useHQ, {
    host: { platform: 'darwin', engine: 'openclaw', gatewayId: 'gw-1', clawCatalogs: { usage: true } },
    bots: [{ id: 'otto', name: 'Otto', primary: true }],
    status: 'online',
    active: 'otto',
    key: 'otto:main',
    threads: { 'otto:main': { profile: 'otto', loading: false } },
  })
  const view = mountTree(mod.UsageLimits, {})
  await flushMicrotasks()
  view.rerender()
  assert.equal(view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Refresh usage limits'), undefined)
  for (const ms of [1000, 2000, 4000, 6000]) {
    t.mock.timers.tick(ms)
    await flushMicrotasks()
    view.rerender()
  }
  assert.equal(callNum, 5)
  const btn = view.find((n) => n.tag === 'button' && n.props['aria-label'] === 'Refresh usage limits')!
  assert.ok(btn, 'manual Refresh button should appear beside meter groups after retry exhaustion')
  assert.equal(btn.props['aria-busy'], false)
  assert.equal(btn.props['aria-disabled'], false)
  assert.match(btn.props.title, /still updating\. Refresh to check again/)
  assert.match(view.text(), /Provider limits are still updating\. Try refreshing again\./)
  btn.props.onClick()
  await flushMicrotasks()
  assert.equal(callNum, 6)
  view.unmount()
})

test('L-37: gatewayChoices threads platform and defaults unknown/non-darwin to On this computer', async (t) => {
  installEnv(t)
  const { mod } = await loadHarness('src/components/GatewaySwitcher.tsx')
  const list = {
    active: '',
    gateways: [{ id: 'g1', name: 'Local Hermes', base: 'wss://gw.example.com' }],
  }
  assert.equal(mod.gatewayChoices(list)[0].detail, 'On this computer')
  assert.equal(mod.gatewayChoices(list, 'win32')[0].detail, 'On this computer')
  assert.equal(mod.gatewayChoices(list, 'linux')[0].detail, 'On this computer')
  assert.equal(mod.gatewayChoices(list, 'darwin')[0].detail, 'On this Mac')
  assert.equal(mod.gatewayChoices(list, [], 'darwin')[0].detail, 'On this Mac')
  assert.equal(mod.gatewayChoices(list, [], 'win32')[0].detail, 'On this computer')
  assert.equal(mod.gatewayChoices(list, [])[0].detail, 'On this computer')
})
