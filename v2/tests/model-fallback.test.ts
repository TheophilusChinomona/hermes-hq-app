import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fallbackCategory,
  fallbackView,
  parseFallback,
  restoredTitle,
  safeTerminalCommand,
} from '../src/shared/modelFallback'
import { fallbackText } from '../src/shared/providerActivity'
import { fallbackNotice } from '../src/shared/timeline'

const auth =
  'Model fallback: claude-opus-4-1 via claude-code failed (HTTP 401: Claude Code is not signed in. Run `claude auth login` or `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN); using gpt-5 via openai-codex. Primary retry eligible in ~60s.'
const view = (text: string) => fallbackView(parseFallback(text)!)

test('a failed sign-in names the fix command, the variable and the model that answered', () => {
  assert.deepEqual(parseFallback(auth), {
    primary: 'claude-opus-4-1',
    primaryProvider: 'claude-code',
    fallback: 'gpt-5',
    fallbackProvider: 'openai-codex',
    reason:
      'HTTP 401: Claude Code is not signed in. Run `claude auth login` or `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN',
    raw: auth,
    retryAfter: 60,
  })
  const shown = view(auth)
  assert.equal(shown.kind, 'card')
  assert.equal(shown.title, 'Switched to GPT 5')
  assert.match(shown.subtitle!, /needs sign-in · Click to fix$/)
  assert.equal(shown.kicker, 'Sign-in required · HTTP 401')
  assert.equal(shown.route, 'Retry in ~60s')
  assert.equal(shown.command, 'claude auth login')
  assert.equal(shown.envVar, 'CLAUDE_CODE_OAUTH_TOKEN')
  assert.equal(
    shown.hint,
    'Or instead, run “claude setup-token” and set CLAUDE_CODE_OAUTH_TOKEN in Hermes’s environment.',
  )
  assert.match(
    shown.technical,
    /^Primary: claude-opus-4-1 \(claude-code\)\nFallback: gpt-5 \(openai-codex\)\nModel fallback:/,
  )
})

test('nested brackets, provider lines and a rejected token still parse', () => {
  const nested = parseFallback(
    'Model fallback: demo/one via custom unavailable (limit (daily) reached (429)); using demo/two',
  )
  assert.equal(nested?.reason, 'limit (daily) reached (429)')
  assert.equal(nested?.fallback, 'demo/two')
  const provider = parseFallback(
    'Provider fallback: openrouter could not respond (billing: no credits); using nous for this response',
  )!
  assert.equal(provider.provider, true)
  assert.equal(fallbackView(provider).title, 'Switched to Nous Portal')
  assert.match(fallbackView(provider).subtitle!, /^OpenRouter hit a billing limit/)
  const token = view(
    'Model fallback: claude-opus-4-1 via claude-code failed (HTTP 401 invalid bearer token); using gpt-5',
  )
  assert.equal(token.command, 'claude auth login')
  assert.equal(token.invalidToken, true)
  assert.match(token.hint!, /remove it so Hermes uses/)
  for (const text of ['Switched to fallback model.', 'Model fallback: one via two', ''])
    assert.equal(parseFallback(text), undefined)
})

test('passing problems stay a quiet line and recovery names the model', () => {
  const limited = view(
    'Model fallback: gpt-5 via openai failed (HTTP 429 too many requests); using demo/two via nous.',
  )
  assert.equal(limited.kind, 'pill')
  assert.match(limited.title, /^GPT 5 rate limited · Using /)
  assert.equal(limited.route, 'Active for turn')
  assert.deepEqual(
    ['server overloaded', 'timed out', 'strange', 'unknown model'].map((text) => fallbackCategory(text)),
    ['busy', 'timeout', 'other', 'notFound'],
  )
  assert.equal(restoredTitle('Primary model restored: gpt-5.'), 'Back to GPT 5')
  assert.equal(restoredTitle('Primary model restored:'), 'Back to your usual model')
  assert.equal(restoredTitle('Model fallback'), undefined)
})

test('only known sign-in and status commands can reach Terminal', () => {
  for (const command of [
    'hermes auth login --provider nous',
    'hermes model',
    'claude setup-token',
    'codex login --device-auth',
    'gcloud auth application-default login',
    'gh auth refresh --scopes=repo',
    'openclaw doctor',
  ])
    assert.equal(safeTerminalCommand(command), command)
  assert.equal(safeTerminalCommand('  hermes   status '), 'hermes status')
  for (const command of [
    undefined,
    3,
    '',
    'hermes',
    'rm -rf /',
    'hermes run',
    'hermes auth',
    'hermes auth erase',
    'claude login; ls',
    'claude login && ls',
    'claude login\nls',
    'claude login\rls',
    'hermes setup $(ls)',
    'hermes setup ../x',
    'hermes login --exec=ls',
    'hermes login https://example.com',
    'hermes login /etc',
    'gcloud auth application-default print',
    'claude log\u200bin',
    'constructor login',
    'hermes constructor',
    'hermes login ' + 'a '.repeat(8),
    'hermes login ' + 'a'.repeat(81),
  ])
    assert.equal(safeTerminalCommand(command), undefined, String(command))
})

test('hidden characters and shortened commands are never offered', () => {
  const offered = (reason: string) =>
    view('Model fallback: one via two failed (' + reason + '); using three').command
  assert.equal(
    offered('401 `claude\u202e login` `hermes auth…` `hermes log...` `hermes login`'),
    'hermes login',
  )
  assert.equal(offered('401 with no command'), undefined)
})

test('a wrapped gateway reason keeps the answering model, without its secrets', () => {
  const text = fallbackText({
    kind: 'fallback',
    text:
      '⚠️ ' +
      auth.replace(
        'HTTP 401:',
        'HTTP 401:\n api_key=sk-abcdefghijklmnopqrstuvwxyz123456\n' + 'x'.repeat(500),
      ),
  })!
  assert.doesNotMatch(text, /abcdefghijklmnop|\n/)
  assert.equal(parseFallback(text)?.fallback, 'gpt-5')
  assert.equal(
    fallbackText({ kind: 'fallback', text: 'Switched to fallback model.\nprivate' }),
    'Switched to fallback model.',
  )
})

test('an answer’s own fallback details lead to the same fix', () => {
  const notice = fallbackNotice({
    fallback_model: 'gpt-5',
    requested_model: 'demo/one',
    fallback_reason: 'HTTP 401 run `hermes login`',
  })?.notice
  assert.equal(fallbackView(notice!).command, 'hermes login')
  assert.equal(fallbackNotice({ fallback_model: 'gpt-5', requested_model: 'demo/one' })?.notice, undefined)
})

test('a backup account is only suggested where the provider can hold one', () => {
  const backup = (provider: string, reason: string) =>
    view('Model fallback: one via ' + provider + ' failed (' + reason + '); using two').backup
  assert.equal(backup('nous', 'HTTP 429'), true)
  assert.equal(backup('openrouter', 'quota used'), true)
  assert.equal(backup('copilot', 'quota used'), false)
  assert.equal(backup('nous', 'HTTP 401'), false)
  assert.equal(view('Provider fallback: nous failed (HTTP 429); using two').backup, false)
})
