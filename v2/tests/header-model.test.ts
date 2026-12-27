import assert from 'node:assert/strict'
import test from 'node:test'
import { headerModel, modelBadgeName, providerMark } from '../src/shared/header-model'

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


test('a known provider keeps its mark and an unknown one shows the model’s maker', () => {
  // Custom OpenAI-compatible endpoints (HTTP 200 with any slug) use the model vendor path.
  assert.equal(providerMark('example-proxy', 'demo/deepseek/deepseek-v4.1-flash'), 'deepseek')
  assert.equal(providerMark('example-proxy', 'demo/z-ai/glm-5.3-flash'), 'zai')
  assert.equal(providerMark('example-proxy', 'anthropic/claude-opus-4-6'), 'anthropic')
  assert.equal(providerMark('example-proxy', 'openai/gpt-5.3-codex'), 'openai')
  assert.equal(providerMark('example-proxy', 'google/gemini-3-pro-preview'), 'google')
  assert.equal(providerMark('example-proxy', 'x-ai/grok-4'), 'xai')
  assert.equal(providerMark('example-proxy', 'moonshot/kimi-k2'), 'kimi')
  assert.equal(providerMark('example-proxy', 'z-ai/glm-5.3-flash'), 'zai')
  assert.equal(providerMark('example-proxy', 'glm-5.3-flash'), 'zai')
  assert.equal(providerMark('demo-gateway', 'demo-gateway/mistral5-nano'), 'mistral')
  assert.equal(providerMark('demo-gateway', 'demo-gateway/muse-glimmer'), 'meta')
  assert.equal(providerMark('example-proxy', 'mistralai/mistral-small-3.2-24b'), 'mistral')
  assert.equal(providerMark('example-proxy', 'meta-models/Muse-Glimmer-1.5-30B'), 'meta')
  assert.equal(providerMark('example-proxy', 'meta-llama/llama-4-scout'), 'meta')
  assert.equal(providerMark('example-proxy', 'google/gemma-3-27b'), 'google')
  assert.equal(providerMark('mistral', 'mistral-large'), 'mistral')
  assert.equal(providerMark('meta', 'llama-4-scout'), 'meta')
  // A provider HQ knows keeps its own mark.
  assert.equal(providerMark('openrouter', 'anthropic/claude-opus-4-6'), 'openrouter')
  assert.equal(providerMark('nous-portal', 'anthropic/claude-opus-4-6'), 'nous')
  assert.equal(providerMark('anthropic', 'claude-opus-4-6'), 'anthropic')
  assert.equal(providerMark('openai-codex', 'gpt-5.3-codex'), 'openai')
  assert.equal(providerMark('google', 'gemini-3-pro'), 'google')
  assert.equal(providerMark('deepseek', 'deepseek-v4.1-flash'), 'deepseek')
  assert.equal(providerMark('zhipu', 'glm-5.3'), 'zai')
  assert.equal(providerMark('aws-bedrock', 'claude-opus-4-6'), 'bedrock')
  // Without a model brand, the provider mark is still used.
  assert.equal(providerMark('openrouter'), 'openrouter')
  assert.equal(providerMark('aws-bedrock'), 'bedrock')
  assert.equal(providerMark('openrouter', 'unknown-model'), 'openrouter')
  // An unknown slug with an unrecognised model keeps its existing fallback mark.
  assert.equal(providerMark('example-proxy', 'unknown-model'), 'example')
  assert.deepEqual(headerModel({ model: 'demo/deepseek/deepseek-v4.1-flash', provider: 'example-proxy' }, {}), {
    id: 'demo/deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1',
    brand: 'deepseek',
  })
  assert.equal(headerModel({ model: 'demo/z-ai/glm-5.3-flash', provider: 'example-proxy' }, {})?.brand, 'zai')
})
