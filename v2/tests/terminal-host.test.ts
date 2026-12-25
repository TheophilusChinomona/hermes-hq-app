import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import { python } from './support/platform'

const windows = process.platform === 'win32'
const host = readFileSync(new URL(`../electron/tty_host${windows ? '_windows' : ''}.py`, import.meta.url), 'utf8')

function open(t: TestContext, code: string) {
  const child = spawn(python, ['-I', '-u', '-c', host, '30', '90', process.execPath, '-e', code], {
    env: { ...process.env, TERM: 'xterm-256color' }, stdio: 'pipe', windowsHide: true,
  })
  t.after(() => child.kill('SIGKILL'))
  let text = ''
  let problems = ''
  child.stdout.on('data', (data: Buffer) => (text += data.toString()))
  child.stderr.on('data', (data: Buffer) => (problems += data.toString()))
  const send = (packet: object) => child.stdin.write(JSON.stringify(packet) + '\n')
  // Windows redraws the screen, so words can arrive with control codes between them.
  const plain = () => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
  async function shows(words: string) {
    for (let i = 0; i < 300 && !plain().includes(words); i++) await new Promise((next) => setTimeout(next, 50))
    assert(plain().includes(words), `Expected ${words} in ${JSON.stringify(text)} ${problems}`)
  }
  return { child, send, shows }
}

test('an interactive command gets a real terminal, typed words, a new size and its own exit code', async (t) => {
  const { child, send, shows } = open(t, `
    const say = () => console.log('size=' + process.stdout.columns + 'x' + process.stdout.rows)
    console.log('tty=' + process.stdin.isTTY + ',' + process.stdout.isTTY)
    say()
    process.stdout.on('resize', say)
    process.stdin.setRawMode(true)
    let words = ''
    process.stdin.on('data', (data) => {
      words += data
      if (!words.includes('\\r')) return
      console.log('heard=' + words.trim())
      process.exit(7)
    })`)
  const closed = once(child, 'close')
  await shows('tty=true,true')
  await shows('size=90x30')
  send({ rows: 24, cols: 70 })
  await shows('size=70x24')
  send({ data: 'café ' })
  send({ data: 'plan\r' })
  await shows('heard=café plan')
  assert.equal((await closed)[0], 7)
})

test('closing the view ends the command and everything it started', async (t) => {
  const { child, shows } = open(t, `
    const { spawn } = require('node:child_process')
    const inner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    console.log('inner=' + inner.pid + '.')
    setInterval(() => {}, 1000)`)
  let text = ''
  child.stdout.on('data', (data: Buffer) => (text += data.toString()))
  await shows('.')
  const pid = Number(/inner=(\d+)/.exec(text)?.[1])
  assert(pid > 0)
  const closed = once(child, 'close')
  child.stdin.end()
  await closed
  const running = () => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  for (let i = 0; i < 60 && running(); i++) await new Promise((next) => setTimeout(next, 50))
  assert.equal(running(), false)
})

test('a command that cannot start says so', async (t) => {
  const child = spawn(python, ['-I', '-u', '-c', host, '30', '90', windows ? 'C:\\missing\\hermes.exe' : '/missing/hermes'],
    { stdio: 'pipe', windowsHide: true })
  t.after(() => child.kill('SIGKILL'))
  child.stdout.resume()
  assert.equal((await once(child, 'close'))[0], 127)
})
