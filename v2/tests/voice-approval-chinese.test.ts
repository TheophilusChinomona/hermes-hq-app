import assert from 'node:assert/strict'
import test from 'node:test'
import type { Thread } from '../src/shared/types'

test('a card asked in Chinese is heard and answered like any other', async () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh-CN'], language: 'zh-CN' }, configurable: true })
  // The language is read once, when the modules load.
  const { ApprovalVoice, liveApproval } = await import('../src/shared/voiceApproval')
  const { presentQuestion } = await import('../src/shared/questions')
  const q = presentQuestion({ id: 'A', type: 'approval', generation: 1, title: '删除 build 文件夹' },
    { request_id: 'A', choices: ['once', 'deny'], description: '删除 build 文件夹' })
  const card = liveApproval({ profile: 'otto', sid: 'otto-main', prompts: [q] } as unknown as Thread)!
  assert.equal(card.speech, 'Hermes 想要执行：删除 build 文件夹。要继续吗？请说 “yes” 或 “no”。')
  const answer = (caption: string) => {
    const voice = new ApprovalVoice()
    assert.equal(voice.tick(1000, false, card)?.kind, 'say')
    voice.hear({ kind: 'output', text: caption }, 1100)
    voice.tick(1900, false, card)
    voice.hear({ kind: 'speech' }, 2000)
    voice.hear({ kind: 'input', text: 'yes' }, 2000)
    return voice.tick(3600, false, card)?.kind
  }
  assert.equal(answer(card.speech), 'answer')
  assert.equal(answer('我还在删除 build 文件夹。'), 'other')
})
