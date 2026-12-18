import assert from 'node:assert/strict'
import test from 'node:test'
import { headerModel, modelBadgeName } from '../src/shared/header-model'

test('chat badges keep HQ’s short model names and distinguishing versions', () => {
  for (const [id, label] of [
    ['claude-opus-4-6[1m]', 'Opus 4.6'],
    ['claude-sonnet-4-20250514', 'Sonnet 4'],
    ['us.anthropic.claude-3-7-sonnet-20250219-v1:0', 'Sonnet 3.7'],
    ['gpt-5.3-codex', 'GPT 5.3 Codex'],
    ['gpt-4o-mini-2024-07-18', 'GPT 4o Mini'],
    ['gpt-6.2-sol-mini', 'Sol 6.2 Mini'],
    ['openai/gpt-oss-20b:free', 'GPT OSS 20B'],
    ['google/gemini-3-pro-preview', 'Pro 3'],
    ['gemini-2.5-flash-lite', 'Flash Lite 2.5'],
    ['deepseek-v4.1-flash-0731-abliterated', 'DeepSeek V4.1'],
    ['Qwen/Qwen3-235B-A22B-Instruct-2507-FP8', 'Qwen3 235B'],
    ['nvidia/Llama-3.1-Nemotron-Ultra-253B-Instruct', 'Nemotron Ultra'],
    ['my-local-model', 'My Local'],
  ]) {
    assert.equal(modelBadgeName(id), label, id)
  }
})

test('the chat chooses its override, session or profile and never puts endpoints in the title', () => {
  const bot = { model: 'gemini-2.5-pro', provider: 'vertex' }
  const session = { model: 'anthropic/claude-opus-4-6', provider: 'openrouter' }
  const modelOverride = { model: 'gpt-5.3-codex', provider: 'openai-codex' }
  assert.equal(headerModel(bot, {})?.brand, 'google')
  assert.equal(headerModel(bot, session)?.brand, 'openrouter')
  assert.deepEqual(headerModel(bot, { ...session, modelOverride }), {
    id: modelOverride.model,
    name: 'GPT 5.3 Codex',
    brand: 'openai',
  })
  assert.equal(headerModel({ ...bot, members: ['one', 'two'] }, session), undefined)
  assert.equal(headerModel({ model: '', provider: '' }, {}), undefined)
  for (const model of ['https://example.invalid/?key=test', 'sk-sample', 'profile?access_token=test']) {
    assert.equal(headerModel(bot, { model }), undefined)
  }
})
