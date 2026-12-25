import { spawn } from 'node:child_process'

// The same recognizer HQ for iPhone asks. The words go in through stdin, never on the command line.
const script = `
ObjC.import('NaturalLanguage')
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
const words = $.NSString.alloc.initWithDataEncoding(data, 4)
const recognizer = $.NLLanguageRecognizer.alloc.init
recognizer.processString(words)
JSON.stringify(ObjC.deepUnwrap(recognizer.languageHypothesesWithMaximum(1)))
`
type Ask = (text: string) => Promise<string>
const ask: Ask = (text) =>
  new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 2500,
    })
    let out = ''
    child.stdout.on('data', (chunk) => {
      if (out.length < 1000) out += chunk
    })
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(Error('Unknown language.'))))
    child.stdin.end(text)
  })

/** The language of a reply, or nothing when it is too short to judge or the recognizer is unsure. */
export async function textLanguage(q: { text: string }, run: Ask = ask): Promise<string | undefined> {
  const text = q?.text
  if (typeof text !== 'string') throw Error('Choose text to read.')
  const sample = [...text.trim().slice(0, 1200)].slice(0, 600).join('')
  if ([...sample].length < 16) return
  try {
    const [language, sure] = Object.entries(JSON.parse(await run(sample)) as Record<string, unknown>)[0] ?? []
    if (
      typeof sure === 'number' &&
      sure >= 0.5 &&
      language &&
      /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)
    )
      return language
  } catch {
    /* The usual voice reads it. */
  }
}
