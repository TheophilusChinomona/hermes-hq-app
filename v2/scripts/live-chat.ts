/**
 * Sends three test messages to one disposable Bot through a copy of a built HQ
 * app that macOS cannot reopen (see live-app.ts). A second HQ fails the run.
 * Replaces the ad-hoc output/live.mjs. Every identity is required, and the run
 * refuses to start without the owner's approval for that exact conversation.
 *
 * npm run test:live-chat -- --app /path/HQ.app --gateway '' --install ID \
 *   --profile ID --name NAME --session ID --owner-approved ID_OF_THAT_SESSION
 */
import { mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import type { ElectronApplication } from 'playwright'
import { prepareApp, watch } from './live-app'
import { checkLiveChat, checkTarget, launchLive, LiveStop } from './live-guard'

const option = { type: 'string' } as const
const { values } = parseArgs({ options: {
  app: option, gateway: option, install: option, profile: option, name: option, session: option, 'owner-approved': option,
} })
try {
  const target = {
    gateway: values.gateway as string, install: values.install ?? '', profile: values.profile ?? '',
    name: values.name ?? '', session: values.session ?? '',
  }
  checkTarget(target)
  if (!values.app) throw new LiveStop('Name the app to test.')
  if (values['owner-approved'] !== target.session) throw new LiveStop('The owner has not approved a live run in this conversation.')
  const copy = await prepareApp(resolve(values.app))
  console.log('HQ', copy.build, 'app.asar', copy.asar)
  console.log('Test copy:', copy.bundle)
  let running: ElectronApplication | undefined
  // Stop the app itself, so no later step can send.
  const watcher = watch(copy, () => running?.process().kill('SIGKILL'))
  // Kept after the run, so a failure can be examined.
  const data = await realpath(await mkdtemp(join(tmpdir(), 'hq-live-')))
  await writeFile(join(data, 'migration-reviewed'), '')
  const env = { ...process.env } as Record<string, string>
  delete env.ELECTRON_RUN_AS_NODE
  delete env.HERMES_HOME
  let failure: unknown, reports: unknown
  try {
    reports = await checkLiveChat(async () => {
      await watcher.check()
      const chat = await launchLive({
        executablePath: copy.executable, args: ['--use-mock-keychain', '--user-data-dir=' + data], env, timeout: 40000,
      }, target, (app) => { running = app })
      // Look again right before each message, not only in the background.
      chat.beforeReturn = () => watcher.check()
      return chat
    })
  } catch (error) {
    failure = error
    reports = (error as { reports?: unknown }).reports
  }
  const second = await watcher.finish()
  console.log('Guard reports:', reports ? JSON.stringify(reports) : 'none, the guard was never installed and nothing was typed')
  console.log('Second HQ:', second ?? 'none', '| Kept:', data)
  if (second) throw new LiveStop(second)
  if (failure) throw failure
  console.log('Live chat check passed.')
} catch (error) {
  console.error('STOPPED:', error instanceof Error ? error.message : error)
  process.exitCode = error instanceof LiveStop ? 3 : 1
}
