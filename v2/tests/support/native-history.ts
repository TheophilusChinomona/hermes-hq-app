import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export function savedTranscript(magic = 7) {
  const chunks: Buffer[] = []
  function put(...n: number[]) {
    chunks.push(Buffer.from(n))
  }
  function add(s: string) {
    const b = Buffer.from(s)
    if (b.length >= 128) throw Error('Short fixture strings only')
    put(b.length)
    chunks.push(b)
  }
  function time(n: number) {
    const b = Buffer.alloc(8)
    b.writeDoubleLE(n)
    chunks.push(b)
  }
  chunks.push(Buffer.from('HQT' + magic))
  time(1765000000)
  put(1, 2)
  add('user-1')
  put(0, 1)
  time(1764000000)
  put(0, 0, 0, 1, 0)
  add('Can we stop here?')
  put(0)
  add('bot-1')
  put(1, 0, 1, 4, magic >= 7 ? 22 : 2, 0)
  if (magic >= 7) {
    put(1)
    add('{"helper":"private"}')
    time(1765000000)
  }
  put(1)
  add('👍')
  add('user')
  put(0, 0)
  put(3, 1)
  add('private reasoning')
  put(2)
  add('tool')
  add('read')
  add('Reading')
  put(1)
  add('private argument')
  put(0, 129, 0, 1)
  add('{"private":"card"}')
  put(0)
  add('The draft is ready.')
  put(1, 2, 1)
  add('private path')
  put(0, 1, 0, 0, 1)
  add('tool')
  put(0, 0, 1)
  add('private output')
  put(0, 0, 0, 0, 0, 0, 4, 1, 0, 0, 0, 0, 1, 0)
  add('private screenshot')
  put(1, 1, 0)
  add('/secret/report.txt')
  add('report.txt')
  put(0, 0, 1, 18)
  if (magic >= 5) put(1, 10)
  return Buffer.concat(chunks)
}
export const nativeID = 'https://studio.example.invalid:10000|nous:42'
export async function writeHQ(root: string, account = nativeID, note = 'A saved idea') {
  const hash = createHash('sha256').update(account).digest('hex')
  const k = hash.slice(0, 24),
    folder = hash.slice(0, 20),
    short = hash.slice(0, 16)
  const id = '2A8351E7-6CCB-4C30-BA83-20C799FEC4E3'
  const scope = account + '|jasper|jasper-main'
  const put = async (parts: string[], data: unknown) => {
    await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true })
    await writeFile(join(root, ...parts), Buffer.isBuffer(data) ? data : JSON.stringify(data))
  }
  await put(['lists', 'botstate-' + k + '.json'], {
    pinOrder: ['jasper', 'atlas'],
    rowOrder: ['atlas', 'jasper'],
    unread: { baselines: { jasper: 1700000000 }, markers: { atlas: ['a'] } },
  })
  await put(['lists', 'sessions-' + k + '.json'], {
    recents: [{ id: 'jasper-main', title: 'Studio notes', profile: 'jasper' }],
  })
  await put(
    ['lists', 'groups-' + k + '.json'],
    [
      {
        name: 'Review team',
        members: [{ name: 'jasper' }],
        log: [
          { id: 'r1', from: { kind: 'member', name: 'Jasper' }, at: 1755000000, text: 'Reviewed by Jasper' },
        ],
      },
    ],
  )
  await put(['drafts', k + '.json'], {
    v: 1,
    chats: {
      [scope]: {
        text: note,
        profile: 'jasper',
        updatedAt: 1720000000,
        attachments: [
          { id, name: 'todo.txt', kind: 'file', localFile: id + '/todo.txt', byteSize: 5 },
          { kind: 'link', refText: '@url:https://example.invalid/' },
        ],
      },
      ['other-account|jasper|jasper-main']: { profile: 'jasper', text: 'PRIVATE WRONG SIGN-IN' },
    },
  })
  await put(['HQNAttachments', k, id, 'todo.txt'], Buffer.from('Notes'))
  await put(['queues', k + '.json'], {
    v: 1,
    chats: {
      [scope]: {
        profile: 'jasper',
        items: [{ id: 'queued-auto-demo', text: 'Keep me parked', automation: true }],
      },
    },
  })
  await put(['memos', short, 'drafts.json'], {
    [scope]: [
      { memo: { path: '/old/App/memos/' + short + '/' + id + '/voice-memo.wav', words: 'Voice draft' } },
    ],
  })
  await put(['memos', short, id, 'voice-memo.wav'], Buffer.from('RIFF'))
  await put(['transcripts', folder, 'jasper', 'jasper-main.hqt'], savedTranscript())
  await put(['transcripts', folder, 'atlas', 'bad.hqt'], Buffer.from([0, 255]))
  await put(['sync', 'sync-' + short + '.json'], {
    library: {
      'hq.prompts.library': {
        at: 17,
        v: {
          d: Buffer.from(
            JSON.stringify([{ id: 'note', title: 'Summarize', text: 'Condense this text', updated: 2 }]),
          ).toString('base64'),
        },
      },
      'hq.voice.wordFixes': {
        at: 18,
        v: { d: Buffer.from(JSON.stringify([{ heard: 'H queue', meant: 'HQ' }])).toString('base64') },
      },
    },
    favorites: { pages: [{ id: 'dev', name: 'Development' }], tiles: [] },
  })
  return { k, id }
}
