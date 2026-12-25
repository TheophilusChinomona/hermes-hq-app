import assert from 'node:assert/strict'
import test from 'node:test'
import type { Message } from '../src/shared/types'
import { asksForCode, codeRequest } from '../src/shared/verificationCode'

test('a request for a sign-in code is recognised by email, text or authenticator', () => {
  for (const text of [
    'Acme sent a 6-digit verification code to your email. Please enter it so I can finish signing in.',
    'I’m trying to log in to Example Shop — what’s the SMS code they just sent?',
    'They texted a one-time code to your phone. Reply with the code to continue.',
    'Enter the 2FA code from your authenticator app.',
    'Please share the security code sent to your inbox.',
    'The site is asking for a login code (emailed to you).',
    'Waiting for the OTP sent to your email address.',
    'What is the 4-digit passcode sent via SMS?',
    'They emailed a code to verify your account — drop it here when it arrives.',
    "What's the 6 digit code from your text?",
    "I'm logged in to the portal, but billing now asks for a verification code — can you share it?",
  ])
    assert.equal(asksForCode(text), true, text)
})

test('other codes and finished sign-ins stay ordinary messages', () => {
  for (const text of [
    'Can you send me the source code for that file?',
    'The server returned HTTP status code 502. Should I retry?',
    "What's the zip code for the delivery address?",
    'Do you have a promo code or discount code to apply at checkout?',
    'Please share the error code from the terminal output.',
    'Scan the QR code on the receipt?',
    'The process exited with exit code 1. Want me to inspect the logs?',
    'Can you review this code snippet before I push?',
    "I entered the verification code and I'm logged in now. Here are your recent orders.",
    'Verification succeeded and I signed in successfully to Example Shop.',
    'Good morning! How can I help you today?',
    '',
  ])
    assert.equal(asksForCode(text), false, text)
})

test('only the newest unanswered reply counts', () => {
  const row = (id: string, role: Message['role'], text: string): Message => ({ id, role, text, time: 0 })
  const ask = row(
    'a1',
    'assistant',
    'Example Shop sent a verification code to your email. Please reply with the code.',
  )
  assert.equal(codeRequest([row('u1', 'user', 'Log in'), ask, row('t', 'tool', 'Ran a tool')]), 'a1')
  assert.equal(codeRequest([ask, row('u2', 'user', '482910')]), undefined)
  assert.equal(codeRequest([row('u1', 'user', 'What is the verification code?')]), undefined)
})
