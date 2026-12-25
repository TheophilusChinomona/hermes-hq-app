// Text the viewer opens itself, and how it is coloured. The iPhone app opens the same kinds.
const text =
  /\.(?:txt|text|log|md|markdown|mdx|rst|csv|tsv|json|jsonl|ya?ml|toml|ini|cfg|conf|xml|html?|css|scss|sql|py|jsx?|mjs|cjs|tsx?|sh|zsh|bash|swift|rb|go|rs|java|kt|c|h|cc|cpp|hpp)$/i
export const readableText = (name: string) => text.test(name)

const languages: Record<string, string> = {
  json: 'json',
  jsonl: 'json',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  xml: 'xml',
  html: 'xml',
  htm: 'xml',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  py: 'python',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'bash',
  zsh: 'bash',
  bash: 'bash',
  swift: 'swift',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  c: 'cpp',
  h: 'cpp',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
}
/** The language of a code file, or nothing for plain text. */
export function codeLanguage(name: string) {
  const extension = /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? ''
  return Object.hasOwn(languages, extension) ? languages[extension] : undefined
}

/** Bigger files stay plain, so opening one never holds up the window. */
export function colorable(text: string) {
  if (text.length > 150_000) return false
  let lines = 1
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) if (++lines > 3000) return false
  return true
}
