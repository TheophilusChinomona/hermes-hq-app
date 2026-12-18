import { build } from 'esbuild'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'

// Bundle the desktop validator, prompt templates and offline report renderer into the iOS target.
const bundle = await build({
  entryPoints: ['native/DashboardBridge.tsx'],
  write: false,
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'HQDashboard',
  jsx: 'automatic',
  platform: 'browser',
  target: 'safari17',
  loader: { '.css': 'empty' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'dashboard-assets',
      setup(api) {
        api.onResolve({ filter: /^react-dom\/server$/ }, () => ({
          path: resolve('node_modules/react-dom/cjs/react-dom-server-legacy.browser.production.js'),
        }))
        api.onResolve({ filter: /\?(raw|inline)$/ }, (args) => ({
          namespace: 'asset',
          path: resolve(args.resolveDir, args.path.split('?')[0]),
        }))
        api.onLoad({ filter: /.*/, namespace: 'asset' }, async (args) => ({
          contents: await readFile(args.path, 'utf8'),
          loader: 'text',
        }))
      },
    },
  ],
})
const source = bundle.outputFiles[0].text
const api = runInNewContext(source + '; HQDashboard', {})
const demo = '{"kind":"metric","title":"Orders","value":15}'
assert.match(api.report(api.read(demo, true, '')), /Orders/)
assert.throws(() => api.read('{"live":"usage"}', true, ''))
if (process.argv[2] === '--install') {
  const destination = resolve(process.argv[3])
  const artifacts = resolve(destination, 'App/Pages/Artifacts')
  const controller = await readFile(resolve(artifacts, 'ArtifactsViewController.swift'), 'utf8')
  assert(controller.includes('var dashboardReadings:'), 'Apply native/dashboard.patch before installing Tiles')
  for (const name of ['DashboardEngine', 'DashboardActions', 'DashboardViews'])
    await copyFile(resolve('native', name + '.swift'), resolve(artifacts, name + '.swift'))
  await writeFile(resolve(destination, 'App/Resources/DashboardBridge.txt'), source)
} else if (process.argv[2]) await writeFile(process.argv[2], source)
