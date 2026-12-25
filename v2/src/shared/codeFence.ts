// The word after a fence, as people and models write it, and the grammar that colours it.
// The iPhone app colours the same languages. Any other word leaves the code plain.
const tags: Record<string, string> = {
  python: 'py python python3 py3 gyp',
  javascript: 'js javascript jsx mjs cjs node',
  typescript: 'ts typescript tsx mts cts',
  swift: 'swift',
  go: 'go golang',
  rust: 'rust rs',
  ruby: 'rb ruby',
  java: 'java',
  kotlin: 'kotlin kt kts',
  c: 'c h',
  cpp: 'cpp c++ cc cxx hpp hh',
  csharp: 'cs csharp c#',
  php: 'php',
  lua: 'lua',
  r: 'r',
  graphql: 'graphql gql',
  dart: 'dart',
  scala: 'scala',
  objectivec: 'objc objective-c m',
  json: 'json jsonc json5 jsonl',
  yaml: 'yaml yml',
  ini: 'toml ini cfg conf properties',
  xml: 'html htm xhtml xml svg plist xsd vue svelte',
  css: 'css',
  scss: 'scss sass',
  less: 'less',
  diff: 'diff patch',
  markdown: 'md markdown mdx',
  bash: 'sh bash zsh shell console shellscript ksh fish terminal',
  dockerfile: 'dockerfile docker containerfile',
  makefile: 'make makefile mk',
  sql: 'sql mysql postgres postgresql pgsql sqlite plsql tsql',
}
const grammars = new Map(
  Object.entries(tags).flatMap(([id, words]) => words.split(' ').map((word) => [word, id])),
)

export const fenceGrammar = (tag: string) => grammars.get(tag.trim().toLowerCase())
export const fenceGrammars = Object.keys(tags)
