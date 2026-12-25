import { addWordFix, type WordFix } from './talk'

// What the live recognizer heard, made ready to show and send. Keep the words, order and limits aligned with
// LiveWordsTidy.swift: "uh" and "um" go, then the person's fixes, then the names of Bots and the app's own words.

/** The app's own words, always known. */
export const builtInNames = [
  'Hermes',
  'HQ',
  'Claude Code',
  'Codex',
  'Composio',
  'TestFlight',
  'Nous Research',
  'Home Assistant',
  'GitHub',
  'OpenAI',
  'ChatGPT',
  'Tailscale',
  'Telegram',
  'iPhone',
  'iPad',
  'macOS',
  'Kanban',
]
/** Not "hmm" or "uh-huh", which answer something, and not "er" (ER). */
const fillers = new Set(['uh', 'uhh', 'uhhh', 'um', 'umm', 'ummm', 'uhm', 'erm'])
/** A comma right after one of these was put there for the filler that followed. */
const gluedToNext = new Set(
  (
    'a an the of to for with and or but in on at my your our their his her its is are was were be by from into about ' +
    'some this these those can could would should will just like'
  ).split(' '),
)
/** Words too common to fix in every memo. */
const everyday = new Set(
  (
    "a about after again all also am an and any are as at back be because been before but by can can't come could did do " +
    "does don't down even for from get give go going good got had has have he her here him his how i i'm if in into is it " +
    "it's its just know let like look make me more my need new no not now of off ok okay on one only or other our out over " +
    "please right said say see send she should so some take tell than that that's the their them then there there's these " +
    'they thing think this those time to two up us use want was way we well were what when where which who why will with ' +
    "would yeah yes you your you're"
  ).split(' '),
)

type Token = { lead: string; core: string; trail: string }
const letter = /[\p{L}\p{N}]/u
const text = (t: Token) => t.lead + t.core + t.trail
const stops = (value: string) => [...value].filter((c) => '.?!…'.includes(c)).join('')
const endsSentence = (t: Token) => !!stops(t.trail)
const lower = (value: string) => value.toLowerCase()
const capital = (value: string) => {
  const [first = '', ...rest] = value
  return first.toUpperCase() + rest.join('')
}

export function wordTokens(input: string): Token[] {
  return input
    .split(/\s+/u)
    .filter(Boolean)
    .map((piece) => {
      const chars = [...piece]
      const first = chars.findIndex((c) => letter.test(c))
      if (first < 0) return { lead: piece, core: '', trail: '' }
      let end = chars.findLastIndex((c) => letter.test(c))
      while (end + 1 < chars.length && /[\p{M}'’]/u.test(chars[end + 1])) end++
      return {
        lead: chars.slice(0, first).join(''),
        core: chars.slice(first, end + 1).join(''),
        trail: chars.slice(end + 1).join(''),
      }
    })
}

/** "create a, uh, table" becomes "create a table", "Uh, look" becomes "Look", "I think, um." becomes "I think." */
function withoutFillers(input: Token[]) {
  const out: Token[] = []
  let raise = false
  input.forEach((token, index) => {
    if (!fillers.has(lower(token.core)) || token.lead) {
      out.push(raise ? { ...token, core: capital(token.core) } : token)
      raise = false
      return
    }
    const previous = out.at(-1)
    const starts = !previous || endsSentence(previous)
    const ending = stops(token.trail)
    if (previous && ending) {
      if (!endsSentence(previous))
        out[out.length - 1] = { ...previous, trail: previous.trail.replace(/,+$/, '') + ending }
    } else if (previous?.trail === ',' && index + 1 < input.length && gluedToNext.has(lower(previous.core)))
      out[out.length - 1] = { ...previous, trail: '' }
    if (starts && !ending) raise = true
  })
  return out
}

/** Write `replacement` over each run of `count` tokens that matches. A run never crosses a comma or a sentence's end. */
function replaceRuns(
  tokens: Token[],
  count: number,
  replacement: string,
  matches: (cores: string[]) => boolean,
  raise = false,
  fixing = false,
) {
  const wanted = wordTokens(replacement)
  if (!count || !wanted.length || tokens.length < count) return tokens
  const out: Token[] = []
  for (let i = 0; i < tokens.length;) {
    const run = tokens.slice(i, i + count)
    const cores = run.map((t) => t.core)
    // "Jewno's" is still that name. Its ending stays with the words that are written.
    const owned = fixing && !matches(cores) ? (/['’]s$/iu.exec(cores.at(-1) ?? '')?.[0] ?? '') : ''
    if (owned) cores[cores.length - 1] = cores.at(-1)!.slice(0, -owned.length)
    if (
      run.length < count ||
      run.some((t, k) => (k < count - 1 && t.trail) || (k > 0 && t.lead)) ||
      !matches(cores) ||
      cores.join('\0') === wanted.map((t) => t.core).join('\0')
    ) {
      out.push(tokens[i++])
      continue
    }
    const words = wanted.map((t) => ({ ...t }))
    words[0].lead = run[0].lead + words[0].lead
    words[words.length - 1].core += owned
    words[words.length - 1].trail += run[count - 1].trail
    const starts = i === 0 || endsSentence(tokens[i - 1])
    if (raise && starts && /^\p{Lu}/u.test(cores[0]) && /^\p{Ll}/u.test(words[0].core))
      words[0].core = capital(words[0].core)
    out.push(...words)
    i += count
  }
  return out
}

export function tidyWords(input: string, fixes: WordFix[] = [], names: string[] = []) {
  let tokens = wordTokens(input)
  if (!tokens.length) return input
  tokens = withoutFillers(tokens)
  const known = fixes
    .slice(0, 200)
    .filter((f) => f?.heard && f.meant && Math.max(f.heard.length, f.meant.length) <= 100)
    .map((f) => ({ meant: f.meant, parts: wordTokens(f.heard).map((t) => lower(t.core)) }))
    .sort((a, b) => b.parts.length - a.parts.length)
  for (const { meant, parts } of known)
    if (parts.some(Boolean))
      tokens = replaceRuns(
        tokens,
        parts.length,
        meant,
        (cores) => cores.every((c, k) => lower(c) === parts[k]),
        true,
        true,
      )
  for (const name of new Set([...builtInNames, ...names])) {
    const parts = wordTokens(name).map((t) => t.core)
    const squashed = lower(parts.join(''))
    if (!squashed) continue
    // A one-word name without a casing of its own may be an everyday word too: "home" stays "home".
    const ownCasing = parts.some((part) => /\p{Lu}/u.test([...part].slice(1).join('')))
    for (const count of [3, 2, 1])
      if (count > 1 || ownCasing)
        tokens = replaceRuns(
          tokens,
          count,
          name,
          (cores) => cores.every(Boolean) && lower(cores.join('').replaceAll('-', '')) === squashed,
        )
    // One word alone sounds like too much, so only names of two words or more are matched by sound.
    if (parts.length > 1) {
      const keys = parts.map(soundKey)
      tokens = replaceRuns(
        tokens,
        parts.length,
        name,
        (cores) => cores.every((c, k) => !!keys[k] && soundKey(c) === keys[k]),
        true,
      )
    }
  }
  return tokens.map(text).join(' ')
}

/** A word's sound, roughly (Philips' Metaphone, with a W or Y after a vowel silent). Only compares heard words with names. */
export function soundKey(word: string) {
  let w = word.toUpperCase().replace(/[^A-Z]/g, '')
  if (!w) return ''
  if (/^(AE|GN|KN|PN|WR)/.test(w)) w = w.slice(1)
  else if (w.startsWith('WH')) w = 'W' + w.slice(2)
  if (w.startsWith('X')) w = 'S' + w.slice(1)
  w = w.replace(/([ABD-Z])\1+/g, '$1')
  const vowel = (i: number) => !!w[i] && 'AEIOU'.includes(w[i])
  let out = ''
  for (let i = 0; i < w.length; i++) {
    const c = w[i],
      next = w[i + 1] ?? '',
      after = w[i + 2] ?? '',
      prev = i ? w[i - 1] : ''
    const soft = !!next && 'IEY'.includes(next)
    switch (c) {
      case 'A':
      case 'E':
      case 'I':
      case 'O':
      case 'U':
        if (!i) out += c
        break
      case 'B':
        if (prev !== 'M' || i !== w.length - 1) out += 'B'
        break
      case 'C':
        if (next === 'I' && after === 'A') out += 'X'
        else if (next === 'H') {
          out += prev === 'S' ? 'K' : 'X'
          i++
        } else if (soft) {
          if (prev !== 'S') out += 'S'
        } else out += 'K'
        break
      case 'D':
        if (next === 'G' && after && 'EIY'.includes(after)) {
          out += 'J'
          i++
        } else out += 'T'
        break
      case 'G':
        if (next === 'H' && after && !vowel(i + 2)) break
        if (next === 'N' && (i + 2 === w.length || w.slice(i + 2) === 'ED')) break
        out += soft && prev !== 'G' ? 'J' : 'K'
        break
      case 'H':
        if ((prev && 'CSPTG'.includes(prev)) || (vowel(i - 1) && !vowel(i + 1))) break
        out += 'H'
        break
      case 'K':
        if (prev !== 'C') out += 'K'
        break
      case 'P':
        if (next === 'H') {
          out += 'F'
          i++
        } else out += 'P'
        break
      case 'Q':
        out += 'K'
        break
      case 'S':
        if (next === 'H') {
          out += 'X'
          i++
        } else out += next === 'I' && after && 'OA'.includes(after) ? 'X' : 'S'
        break
      case 'T':
        if (next === 'I' && after && 'OA'.includes(after)) out += 'X'
        else if (next === 'H') {
          out += '0'
          i++
        } else if (next !== 'C' || after !== 'H') out += 'T'
        break
      case 'V':
        out += 'F'
        break
      case 'W':
      case 'Y':
        if (vowel(i + 1) && !vowel(i - 1)) out += c
        break
      case 'X':
        out += 'KS'
        break
      case 'Z':
        out += 'S'
        break
      default:
        out += c
    }
  }
  return out
}

/** What correcting `heard` into `meant` teaches: one to three heard words written as one to four others, when one of
 * them isn't an everyday word. Rewording one memo is not a fix for every memo. */
export function fixLessons(heard: string, meant: string): WordFix[] {
  const words = (value: string) =>
    wordTokens(value)
      .map((t) => t.core)
      .filter(Boolean)
  const a = words(heard),
    b = words(meant)
  if (!a.length || !b.length || a.length > 400 || b.length > 400) return []
  const la = a.map(lower),
    lb = b.map(lower)
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i][j] = la[i] === lb[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const lessons: WordFix[] = []
  let i = 0,
    j = 0,
    from: string[] = [],
    to: string[] = []
  const close = () => {
    if (
      from.length &&
      from.length <= 3 &&
      to.length &&
      to.length <= 4 &&
      from.some((w) => !everyday.has(lower(w))) &&
      from.join(' ') !== to.join(' ')
    )
      lessons.push({ heard: from.join(' '), meant: to.join(' ') })
    from = []
    to = []
  }
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && la[i] === lb[j]) {
      // A casing fix is a change too. A word made lowercase is a sentence rejoined, not a fix.
      if (a[i] !== b[j] && b[j] !== lb[j]) {
        from.push(a[i])
        to.push(b[j])
      }
      close()
      i++
      j++
    } else if (j < b.length && (i === a.length || table[i][j + 1] >= table[i + 1][j])) to.push(b[j++])
    else from.push(a[i++])
  }
  close()
  return lessons
}

/** The kept fixes with what a correction taught, newest first. The same list when it taught nothing. */
export function learnWordFixes(fixes: WordFix[], heard: string, meant: string) {
  return fixLessons(heard, meant).reduceRight((list, fix) => addWordFix(list, fix), fixes)
}
