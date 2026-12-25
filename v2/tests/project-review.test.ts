import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewProject, updateProjectReview } from '../electron/projectReview'
import type { GatewayHttp } from '../electron/gatewayHttp'

test('project review sends one scoped session and limits the response to review facts', async () => {
  const service: GatewayHttp = async (request) => {
    assert.equal(request.path, '/api/plugins/hermes-hq-push/sessions/pr-status')
    assert.deepEqual(request.body, { sessions: [{ profile: 'demo', id: 'one' }], fresh: true, detail: true })
    return {
      sessions: [
        { profile: 'other', id: 'one', title: 'wrong' },
        {
          profile: 'demo',
          id: 'one',
          items: [
            {
              title: 'Launch',
              checks: { runs: [{ name: 'build', conclusion: 'pass' }] },
              url: 'https://github.com/org/app/pull/12',
            },
            { url: 'https://github.com.evil.invalid/org/app/pull/1', token: 'hidden' },
          ],
        },
      ],
    }
  }
  const result = await reviewProject(service, { kind: 'status', profile: 'demo', id: 'one' })
  assert.equal(result.items?.[0].title, 'Launch')
  assert.deepEqual(result.items?.[0].checks, ['build · pass'])
  assert.equal(result.items?.[1].url, undefined)
  assert.doesNotMatch(JSON.stringify(result), /hidden|wrong/)
})
test('linking refuses stale links and marking closed only uses HQ metadata', async () => {
  const service: GatewayHttp = async (request) => {
    if (request.method === 'PUT') {
      assert.ok(request.path.endsWith('/pr-mark'))
      assert.deepEqual(request.body, { profile: 'demo', id: 'one', closed: true })
      return { ok: true, closed: true }
    }
    return { repos: [{ project: '/Book', path: '/Book', main: 'release' }] }
  }
  await assert.rejects(
    updateProjectReview(service, { kind: 'unlink', profile: 'demo', project: '/Book', publicRepo: '' }),
    /link changed/,
  )
  await updateProjectReview(service, { profile: 'demo', kind: 'mark', id: 'one', closed: true })
})
test('Done on merge uses the owning profile and excludes manual closures and unknown work', async () => {
  const { mergedChats } = await import('../electron/projectReview')
  const result = await mergedChats(
    async () => ({
      sessions: [
        { profile: 'demo', id: 'one', state: 'merged' },
        { profile: 'other', id: 'two', state: 'merged' },
        { profile: 'demo', id: 'three', state: 'closed', manual: true },
        { profile: 'demo', id: 'unlisted', state: 'merged' },
      ],
    }),
    { profile: 'demo', ids: ['one', 'two', 'three'] },
  )
  assert.deepEqual(result, ['one'])
})

import { projectRequest, diffLines, publicRepository } from '../src/shared/projectRequests'
test('link a separate repository and use the origin unless a public mirror is selected', async () => {
  const api: GatewayHttp = async (q) => {
    if (!q.method)
      return { repos: [{ project: '/Example', path: '/Repos/docs', main: 'trunk', public_repo: 'HQ/docs' }] }
    assert.deepEqual(q.body, { project: '/Book', path: '/Repos/docs', public_repo: 'HQ/book' })
    return { repo: { ...(q.body as object), main: 'trunk' } }
  }
  assert.equal(publicRepository('git@github.com:HQ/book.git'), 'HQ/book')
  const input = {
    kind: 'link' as const,
    profile: 'studio',
    project: '/Book',
    folder: '/Repos/docs/',
    publicRepo: 'https://github.com/HQ/book/pull/15',
  }
  await updateProjectReview(api, input)
  await assert.rejects(updateProjectReview(api, { ...input, folder: '/Book/../outside' }), /absolute/)
  await assert.rejects(
    updateProjectReview(api, { ...input, publicRepo: 'https://github.com.evil.invalid/HQ/book' }),
    /GitHub/,
  )
})
test('only eligible review facts produce drafts and patch comments keep original line numbers', async () => {
  const [item] = (
    await reviewProject(
      async () => ({
        sessions: [
          {
            profile: 'studio',
            id: 'chat',
            state: 'open',
            number: 12,
            checks: { state: 'failed' },
            files: [{ path: 'a', patch: '@@ -7,1 +8,2 @@\n-old\n+new\n+another' }],
          },
        ],
      }),
      { kind: 'status', profile: 'studio', id: 'chat' },
    )
  ).items!
  assert.deepEqual(projectRequest(item, false), {
    fix: 'The checks on pull request #12 are failing. Fix them.',
    merge: 'Merge pull request #12.',
  })
  assert.deepEqual(projectRequest(item, true), {})
  assert.deepEqual(projectRequest({ ...item, state: 'closed' }, false), {})
  assert.equal(projectRequest({ ...item, number: undefined, branch: 'bad\nmessage' }, false).merge, undefined)
  assert.deepEqual(
    diffLines(item.patches[0].patch).map((row) => row.line),
    [undefined, 7, 8, 9],
  )
})
test('a review names each file’s counts and which item the chat’s mark stands for', async () => {
  const { reviewProject } = await import('../electron/projectReview')
  const { items, leadIndex } = await reviewProject(
    async () => ({
      sessions: [
        {
          profile: 'otto',
          id: 'one',
          state: 'open',
          number: 14,
          items: [
            { state: 'merged', number: 9 },
            {
              state: 'open',
              number: 14,
              size: { files: 5, additions: 9, deletions: 1 },
              checks: { state: 'failed', passed: 1, failed: 2, running: 0 },
              files: [
                { path: 'a.css', additions: 9, deletions: 1, patch: '@@ -1 +1 @@' },
                { path: 'b.png', binary: true },
                { path: 'c.sql', additions: 900, deletions: 0, patch_cut: true },
              ],
            },
          ],
        },
      ],
    }),
    { kind: 'status', profile: 'otto', id: 'one' },
  )
  assert.equal(leadIndex, 1)
  assert.deepEqual(items![1].tally, { state: 'failed', passed: 1, failed: 2, running: 0 })
  assert.deepEqual(items![1].changes, [
    { path: 'a.css', counts: '+9 −1' },
    { path: 'b.png', note: 'binary' },
    { path: 'c.sql', counts: '+900 −0', note: 'large' },
  ])
  assert.equal(items![1].more, 2)
})
test('a row asks for the same words as the review, and the title names the risk', async () => {
  const { pullRequestWords, mergeTitle, commentWords } = await import('../src/shared/projectRequests')
  const { readPullStatus } = await import('../src/shared/pullStatus')
  const words = (value: object) => pullRequestWords(readPullStatus(value))
  const failed = { state: 'failed', passed: 0, failed: 1, running: 0 }
  assert.deepEqual(words({ state: 'open', number: 14, checks: failed }), {
    merge: 'Merge pull request #14.',
    fix: 'The checks on pull request #14 are failing. Fix them.',
  })
  assert.equal(
    words({ state: 'open', branch: 'layout/header', base: 'main' }).merge,
    'Merge the branch layout/header into main.',
  )
  assert.equal(
    words({
      state: 'open',
      branch: 'fix',
      items: [
        { state: 'merged', number: 3 },
        { state: 'open', branch: 'fix', base: 'trunk' },
      ],
    }).merge,
    'Merge the branch fix into trunk.',
  )
  assert.equal(words({ state: 'open', branch: 'fix; rm x' }).merge, undefined)
  assert.deepEqual(words({ state: 'closed', manual: true, number: 14 }), {})
  assert.equal(
    mergeTitle({ state: 'open', number: 1, failed: true }, 'Otto', true),
    'Checks are failing. Merge anyway?',
  )
  assert.equal(mergeTitle({ state: 'draft', failed: false }, 'Otto', false), 'Merge unopened branch?')
  assert.equal(
    mergeTitle({ state: 'draft', number: 1, failed: false }, 'Otto', false),
    'Merge draft pull request?',
  )
  assert.equal(
    mergeTitle({ state: 'open', number: 1, failed: false }, 'Otto', true),
    'Otto is still working. Merge?',
  )
  assert.equal(
    mergeTitle({ state: 'open', number: 1, failed: false }, 'Otto $&', false),
    'Ask Otto $& to merge',
  )
  assert.equal(
    commentWords('a/b.css', 7, '+ color: red ', ' Why red? '),
    'In `a/b.css` line 7 (`+ color: red`):\n\nWhy red?',
  )
  assert.equal(commentWords('a/b.css', 7, ' ', 'Why?'), 'In `a/b.css` line 7:\n\nWhy?')
})
