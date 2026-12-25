import { eventLine, scrubVoice, type VoiceEvent } from './voiceReport'

// What Voice Diagnostics says: the "Right Now" rows, the line under the buttons and the report to copy. The words and
// row names follow VoiceDiagnosticsFacts.swift. macOS has no audio session, so that row is left out.
export type DiagnosticFacts = {
  permission: string
  owner?: string
  microphone: boolean
  paused?: string
  input?: string
  output?: string
  holds: number
  memo: boolean
  liveWords: string
}
export type FactRow = { name: string; label: string; value: string }

export const awakeHolds = (count: number) =>
  count <= 0 ? 'no' : count === 1 ? 'yes (1 hold)' : `yes (${count} holds)`
/** `name` is what the copied report says and `label` what the page shows. */
export function factRows(f: DiagnosticFacts): FactRow[] {
  return [
    ['Microphone permission', 'Microphone Access', f.permission],
    ['Audio in use by', 'Audio In Use By', f.owner || 'nothing'],
    ['Microphone running', 'Microphone On', f.microphone ? 'yes' : 'no'],
    ['Voice processing', 'Echo Cancellation', f.microphone ? 'on' : 'off'],
    ['Voice paused', 'Voice Paused', f.paused || 'no'],
    ['Input route', 'Input', f.input || 'none'],
    ['Output route', 'Output', f.output || 'none'],
    ['Screen kept awake', 'Screen Kept Awake', awakeHolds(f.holds)],
    ['Voice memo recording', 'Recording a Memo', f.memo ? 'yes' : 'no'],
    ['Live words', 'Words as You Speak', f.liveWords],
  ].map(([name, label, value]) => ({ name, label, value }))
}
/** "not asked" reads "Not asked". A value with a capital of its own is a name and stays. */
export const shownFact = (value: string) =>
  /\p{Lu}/u.test(value) ? value : value.charAt(0).toUpperCase() + value.slice(1)

export type TestStatus =
  | { is: 'start' | 'recording' | 'microphoneOff' | 'busy' }
  | { is: 'recorded'; bytes: number; input?: string }
  | { is: 'played'; seconds: number }
  | { is: 'transcribed'; words: string }
  | { is: 'recordFailed' | 'playFailed' | 'transcribeFailed'; reason?: string }

export const soundSize = (bytes: number) =>
  bytes < 1024
    ? `${bytes} bytes`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`
/** A reason reads as one sentence: trimmed, one line, with its full stop. */
export function reasonSentence(reason?: string) {
  const line = scrubVoice((reason ?? '').replaceAll('\n', ' ').trim())
  return !line ? 'Unknown reason.' : /[.!?…。！？]$/.test(line) ? line : line + '.'
}
export function testStatusText(
  status: TestStatus,
  onDevice: boolean,
  say: (key: string) => string = (key) => key,
): string {
  const fill = (key: string, ...values: string[]) =>
    values.reduce((text, value) => text.replace('%@', () => value), say(key))
  switch (status.is) {
    case 'start':
      return say(
        onDevice
          ? 'Transcribe shows the words this Mac heard in the test recording.'
          : 'Transcribe sends the test recording to your Speech to Text provider.',
      )
    case 'recording':
      return say('Recording 3 seconds…')
    case 'recorded':
      return status.input
        ? fill('Recorded %@ (audio/wav) from “%@”.', soundSize(status.bytes), status.input)
        : fill('Recorded %@ (audio/wav).', soundSize(status.bytes))
    case 'recordFailed':
      return fill('Recording failed: %@', say(reasonSentence(status.reason)))
    case 'microphoneOff':
      return say('Allow the microphone in System Settings › Privacy & Security.')
    case 'busy':
      return say('Voice is in use. End the conversation, memo or dictation to run a test.')
    case 'played':
      return fill('Played %@ s.', Math.max(0, status.seconds).toFixed(1))
    case 'playFailed':
      return fill('Playback failed: %@', say(reasonSentence(status.reason)))
    case 'transcribed':
      return status.words.trim()
        ? fill('Transcribed: “%@”', status.words.trim())
        : say('Transcribed: (no speech detected)')
    case 'transcribeFailed':
      return status.reason?.trim()
        ? fill('Transcription failed: %@', say(reasonSentence(status.reason)))
        : say('Transcription failed on the gateway.')
  }
}
/** The report never holds the words that were said. */
const reported = (status: TestStatus, onDevice: boolean) =>
  status.is === 'start' || status.is === 'busy' || status.is === 'recording'
    ? undefined
    : status.is === 'transcribed'
      ? status.words.trim()
        ? 'Transcribed: (speech found)'
        : 'Transcribed: (no speech detected)'
      : testStatusText(status, onDevice)

export function voiceReport(q: {
  version: string
  platform?: string
  system: string
  now: Date
  rows: FactRow[]
  status: TestStatus
  onDevice: boolean
  events: VoiceEvent[]
}) {
  const test = reported(q.status, q.onDevice)
  return [
    'HQ Bot voice diagnostics',
    'Time: ' + q.now.toISOString().replace(/\.\d+Z$/, 'Z'),
    `App: HQ Bot ${q.version} · ${q.platform === 'win32' ? 'Windows' : q.platform === 'linux' ? 'Linux' : 'Mac · macOS'} ${q.system}`,
    ...q.rows.map((row) => `${row.name}: ${scrubVoice(row.value)}`),
    ...(test ? ['Test: ' + test] : []),
    'Recent audio events:',
    ...(q.events.length
      ? q.events.map((event) => '  ' + eventLine(event).replace('  ', ' '))
      : ['  None yet.']),
  ].join('\n')
}
