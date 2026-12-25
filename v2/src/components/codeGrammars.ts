import { useSyncExternalStore } from 'react'
import type { LanguageFn } from 'highlight.js'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import { colorable } from '../shared/codeFiles'
import { fenceGrammar } from '../shared/codeFence'

for (const [id, grammar] of Object.entries({
  bash,
  css,
  javascript,
  json,
  python,
  sql,
  swift,
  typescript,
  xml,
}))
  hljs.registerLanguage(id, grammar)

// The rest load the first time a reply uses them.
type Grammar = Promise<{ default: LanguageFn }>
export const laterGrammars: Record<string, () => Grammar> = {
  c: () => import('highlight.js/lib/languages/c'),
  cpp: () => import('highlight.js/lib/languages/cpp'),
  csharp: () => import('highlight.js/lib/languages/csharp'),
  dart: () => import('highlight.js/lib/languages/dart'),
  diff: () => import('highlight.js/lib/languages/diff'),
  dockerfile: () => import('highlight.js/lib/languages/dockerfile'),
  go: () => import('highlight.js/lib/languages/go'),
  graphql: () => import('highlight.js/lib/languages/graphql'),
  ini: () => import('highlight.js/lib/languages/ini'),
  java: () => import('highlight.js/lib/languages/java'),
  kotlin: () => import('highlight.js/lib/languages/kotlin'),
  less: () => import('highlight.js/lib/languages/less'),
  lua: () => import('highlight.js/lib/languages/lua'),
  makefile: () => import('highlight.js/lib/languages/makefile'),
  markdown: () => import('highlight.js/lib/languages/markdown'),
  objectivec: () => import('highlight.js/lib/languages/objectivec'),
  php: () => import('highlight.js/lib/languages/php'),
  r: () => import('highlight.js/lib/languages/r'),
  ruby: () => import('highlight.js/lib/languages/ruby'),
  rust: () => import('highlight.js/lib/languages/rust'),
  scala: () => import('highlight.js/lib/languages/scala'),
  scss: () => import('highlight.js/lib/languages/scss'),
  yaml: () => import('highlight.js/lib/languages/yaml'),
}

const loading = new Set<string>()
const listeners = new Set<() => void>()
function listen(changed: () => void) {
  listeners.add(changed)
  return () => void listeners.delete(changed)
}
function load(id: string) {
  if (loading.has(id) || !Object.hasOwn(laterGrammars, id)) return
  loading.add(id)
  laterGrammars[id]().then(
    ({ default: grammar }) => {
      hljs.registerLanguage(id, grammar)
      for (const changed of [...listeners]) changed()
    },
    // The code stays plain and readable. The next block to use this language asks again.
    () => loading.delete(id),
  )
}

const cache = new Map<string, string>()
/** Escaped markup in the language's colours, or nothing while it is plain. */
export function useColoredCode(text: string, tag: string) {
  const id = fenceGrammar(tag)
  const ready = useSyncExternalStore(listen, () => !!id && !!hljs.getLanguage(id))
  if (!id || !colorable(text)) return
  if (!ready) return void load(id)
  const key = id + '\0' + text
  let markup = cache.get(key)
  if (markup === undefined) markup = hljs.highlight(text, { language: id, ignoreIllegals: true }).value
  else cache.delete(key)
  if (cache.size >= 64) cache.delete(cache.keys().next().value!)
  cache.set(key, markup)
  return markup
}
