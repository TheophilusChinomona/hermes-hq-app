// Isolate timing assertions from the parallel integration suite and trace collection.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const cli = createRequire(import.meta.url).resolve('@playwright/test/cli')
const result = spawnSync(process.execPath, [
  cli, 'test', 'tests/interaction-pressure.spec.ts', 'tests/chat-performance.spec.ts',
  'tests/history-window.spec.ts', 'tests/reply-images.spec.ts', 'tests/fault-pressure.spec.ts',
  'tests/media-pressure.spec.ts', 'tests/recovery-pressure.spec.ts', 'tests/rail-usage.spec.ts',
  'tests/face-activity.spec.ts', 'tests/directory-perf.spec.ts', 'tests/scale-stress.spec.ts',
  '--workers=1', '--retries=0', '--trace=off', '--forbid-only',
  '--output=test-results/performance',
], { stdio: 'inherit', env: { ...process.env, HQ_PERF: '1', HQ_MEDIA_SOAK: '1' } })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
