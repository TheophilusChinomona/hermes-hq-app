import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clawFrameURL, guardFrames } from '../electron/inlinePage'

const go = (url: string, from = 'file:///Applications/HQ.app/index.html', isMainFrame = false) => {
  let stopped = false
  guardFrames({ url, isMainFrame, initiator: { url: from }, preventDefault: () => (stopped = true) } as never)
  return !stopped
}
test('HQ’s frames open only its own pages, and a widget cannot start a page of its own', () => {
  const widget = clawFrameURL + 'one'
  assert.ok(go(widget) && go('about:srcdoc') && go('hq-plugin://chat/page'))
  assert.ok(!go('https://example.com/') && !go('hq-plugin://claw.example.com/one'))
  assert.ok(go(widget, widget))
  assert.ok(!go('about:srcdoc', widget) && !go('about:blank', widget) && !go('hq-plugin://chat/page', widget))
})
