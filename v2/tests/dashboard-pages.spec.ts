import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from './support/fixture'
import { settingsGateway, openSettingsResult } from './support/settings-gateway'
import { base } from './support/studio'
const plugin = 'hermes-hq-gbrain'
const fixture = `const sdk=window.__HERMES_PLUGIN_SDK__;
window.__HERMES_PLUGINS__.register('hermes-hq-gbrain',function(){
 const [title,set]=sdk.React.useState('Loading example')
 sdk.React.useEffect(()=>{sdk.fetchJSON('/api/plugins/hermes-hq-gbrain/pages?profile=wrong').then(r=>set(r.pages[0].title))},[])
 return sdk.React.createElement('p',null,title)
})`
test('GBrain runs in a separate Bot-scoped window, denies access to other plugins and blocks read-only writes', async ({
  hq,
}, info) => {
  const directory = process.env.HQ_TEST_GBRAIN_DASHBOARD
  const js = directory ? readFileSync(join(directory, 'dist/index.js'), 'utf8') : fixture
  const css = directory ? readFileSync(join(directory, 'dist/style.css'), 'utf8') : 'p { font-weight: bold }'
  await settingsGateway(
    hq,
    async (app, studio) => {
      const original = studio.answer.bind(studio)
      studio.answer = (p, m, a) =>
        m === 'plugins.list' ? { plugins: [{ name: plugin, key: plugin, enabled: true }] } : original(p, m, a)
      await app.evaluate(
        ({}, { base, js, css, plugin }) => {
          const next = globalThis.fetch
          globalThis.fetch = async (raw, init) => {
            const url = new URL(raw instanceof Request ? raw.url : raw)
            if (url.origin !== base) return next(raw, init)
            const asset = '/dashboard-plugins/@jasper/' + plugin + '/dist/'
            if (url.pathname === asset + 'index.js') return new Response(js)
            if (url.pathname === asset + 'style.css') return new Response(css)
            if (url.searchParams.get('profile') !== 'jasper') return next(raw, init)
            if (url.pathname === '/api/dashboard/plugins')
              return Response.json([
                {
                  name: plugin,
                  label: 'GBrain',
                  tab: { path: '/gbrain' },
                  entry: 'dist/index.js',
                  css: 'dist/style.css',
                  has_api: true,
                },
                { name: 'hidden', tab: { path: '/hidden', hidden: true }, entry: 'index.js' },
              ])
            const root = '/api/plugins/' + plugin
            const item = { slug: 'projects/garden', title: 'Garden planning', type: 'project' }
            if (url.pathname === root + '/status')
              return Response.json({
                ok: true,
                installed: true,
                ready: true,
                settings: { enabled: true },
                stats: { total_pages: 1 },
              })
            if (url.pathname === root + '/pages') return Response.json({ ok: true, pages: [item] })
            if (url.pathname === root + '/search')
              return Response.json({
                ok: true,
                results: url.searchParams.get('q') === 'Garden' ? [item] : [],
              })
            if (decodeURIComponent(url.pathname) === root + '/pages/projects/garden')
              return Response.json({ ok: true, ...item, content: 'Plant tulips in October.' })
            if (url.pathname === root + '/settings') return Response.json({ ok: true })
            return next(raw, init)
          }
        },
        { base, js, css, plugin },
      )
    },
    async (page) => {
      await openSettingsResult(page, 'Plugin pages')
      await expect(page.getByText('Open hidden')).toHaveCount(0)
      await page.getByRole('button', { name: /Open GBrain/ }).click()
      await page.getByRole('button', {name:'GBrain settings'}).click()
      const launch = async () => {
        const wait = hq.app.waitForEvent('window', { predicate: (w) => w !== page && w !== hq.page })
        await page.getByRole('button', { name: /Open GBrain/ }).click()
        const reader = await wait
        await expect(reader.getByText('Garden planning', { exact: true })).toBeVisible()
        expect(await reader.evaluate(() => [typeof window.hq, typeof require, typeof process])).toEqual([
          'undefined',
          'undefined',
          'undefined',
        ])
        return reader
      }
      const reader = await launch()
      const attempt = () =>
        fetch('/api/plugins/hermes-hq-gbrain/settings', { method: 'PATCH', body: '{}' }).then((r) => r.status)
      expect(await reader.evaluate(attempt)).toBe(200)
      expect(await reader.evaluate(() => fetch('/api/plugins/another/status').then((r) => r.status))).toBe(
        403,
      )
      expect(await reader.evaluate(() => fetch('/api/config').then((r) => r.status))).toBe(403)
      if (directory) {
        await reader.getByRole('searchbox', {name:'Search GBrain'}).fill('Garden')
        await reader.getByRole('searchbox', {name:'Search GBrain'}).press('Enter')
        await reader.getByText('Garden planning', { exact: true }).click()
        await expect(reader.getByText('Plant tulips in October.')).toBeVisible()
        await reader.keyboard.press('Escape')
      }
      await reader.screenshot({ path: info.outputPath('dashboard.png'), scale: 'css' })
      expect(await page.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))).toBe(true)
      await expect.poll(() => reader.isClosed()).toBe(true)
      const next = await launch()
      expect(await next.evaluate(attempt)).toBe(403)
      if (directory) await expect(next.getByText(/Read-only connection/)).toBeVisible()
      await next.close()
    },
  )
})
