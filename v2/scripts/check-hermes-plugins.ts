/** Exercise the production plugin bridge against an isolated Hermes and an offline Git origin. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Hermes } from '../electron/gateway'
import { pluginManager } from '../electron/plugins'
import type { PluginReport } from '../src/shared/plugins'

export async function checkHermesPlugins(service: Hermes, dir: string) {
  const profile = 'default'
  const home = join(dir, '.hermes')
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  assert.equal(service.profiles.rows.get(profile)?.path, home)
  const repo = join(dir, 'shelf.git')
  await mkdir(repo)
  const git = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)('/usr/bin/git', args, {
      cwd: repo,
      env: {
        HOME: dir,
        PATH: '/usr/bin:/bin',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_ALLOW_PROTOCOL: 'file',
      },
      timeout: 20000,
    })
    return stdout.trim()
  }
  await git('init', '-b', 'main')
  await git('config', 'user.name', 'Library Fixture')
  await git('config', 'user.email', 'library@example.invalid')
  const revision = async (version: string, capability = false) => {
    await writeFile(
      join(repo, 'plugin.yaml'),
      "name: shelf\nversion: '" +
        version +
        "'\ndescription: Fictional shelf\n" +
        (capability ? 'capabilities:\n  - tools.override\n' : ''),
    )
    await writeFile(join(repo, '__init__.py'), 'def register(ctx):\n    pass\n')
    await git('add', 'plugin.yaml', '__init__.py')
    await git('commit', '-m', version)
    return git('rev-parse', 'HEAD')
  }
  const one = await revision('1.0.0')
  const manage = pluginManager(service)
  const inspect = () => manage({ profile, action: 'inspect', source: 'library-fixture/shelf' })
  const entry = async (action: 'summary' | 'check' = 'summary') => {
    const report = await manage({ profile, action })
    assert.equal(report.outcome, 'updates')
    return report.plugins?.find((p) => p.name === 'shelf')
  }
  function review(report: PluginReport) {
    assert.equal(report.outcome, 'review', JSON.stringify(report))
    assert.ok(report.token)
    return report.token
  }
  const confirm = (token: string) => manage({ profile, action: 'confirm', token })
  const cancelled = review(await inspect())
  await manage({ profile, action: 'cancel', token: cancelled })
  await assert.rejects(confirm(cancelled), /Review this plugin/)
  assert.equal(await entry(), undefined)
  const install = await inspect()
  assert.ok(install.lines.includes('Commit ' + one))
  const token = review(install)
  const installed = await confirm(token)
  assert.equal(installed.outcome, 'done', JSON.stringify(installed))
  await assert.rejects(confirm(token), /Review this plugin/)
  const original = await entry()
  assert.equal(original?.version, '1.0.0')
  assert.ok(original.removable)
  console.log(
    'Verified inspection, cancellation, installation and exact commit review with the installed Hermes.',
  )
  const stale = review(await manage({ profile, action: 'prepare', key: original.key, change: 'remove' }))
  await revision('1.1.0')
  const pending = await entry('check')
  assert.ok(pending?.updatable, JSON.stringify(pending))
  const update = review(await manage({ profile, action: 'prepare', key: original.key, change: 'update' }))
  const updated = await confirm(update)
  assert.equal(updated.outcome, 'done', JSON.stringify(updated))
  assert.equal((await entry())?.version, '1.1.0')
  await assert.rejects(confirm(stale), /changed|Review/)
  const remove = review(await manage({ profile, action: 'prepare', key: original.key, change: 'remove' }))
  const removed = await confirm(remove)
  assert.equal(removed.outcome, 'done', JSON.stringify(removed))
  assert.equal(await entry(), undefined)
  console.log('Verified a real Git update, stale removal refusal and fresh removal on the selected Bot.')
  // No tool is registered. Only its new permission must appear in the review.
  const offered = await revision('1.2.0', true)
  const permission = await inspect()
  assert.ok(permission.lines.includes('Commit ' + offered))
  assert.ok(permission.lines.some((line) => line.startsWith('tools.override')))
  await manage({ profile, action: 'cancel', token: review(permission) })
  assert.equal(await entry(), undefined)
  console.log(
    'A newly declared permission was visible before installation and cancellation left it ungranted.',
  )
}
