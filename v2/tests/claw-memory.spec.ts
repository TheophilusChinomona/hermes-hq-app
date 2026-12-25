import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

test('OpenClaw memory import, Wiki and Dreaming on a small Mac window', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    Object.assign(studio.methods, {
      'migrations.memory.plan': () => ({
        providers: [
          {
            providerId: 'papers',
            label: 'Papers',
            planFingerprint: 'abc',
            items: [
              {
                id: 'a',
                status: 'planned',
                details: { collectionLabel: 'Studios', relativePath: 'Paint.md' },
              },
              {
                id: 'b',
                status: 'planned',
                details: { collectionLabel: 'Studios', relativePath: 'Brushes.md' },
              },
              {
                id: 'c',
                status: 'conflict',
                details: { collectionLabel: 'Archive', relativePath: 'Notes.md' },
              },
            ],
          },
        ],
      }),
      'migrations.memory.apply': () => ({ summary: { migrated: 1 }, reportDir: 'Import reports' }),
      'wiki.overview': () => ({
        totalPages: 1,
        clusters: [
          {
            key: 'paper',
            label: 'Paper',
            items: [{ title: 'Sizes', pagePath: 'pages/sizes.md', snippet: 'Sheet sizes', claims: ['A4'] }],
          },
        ],
      }),
      'wiki.get': () => ({ content: '210 × 297 mm' }),
      'config.get': () => ({ hash: 'h1', sourceConfig: {} }),
      'config.patch': () => ({ hash: 'h2' }),
      'doctor.memory.status': () => ({
        provider: 'Studio',
        embedding: { checked: false },
        dreaming: { enabled: true, shortTermCount: 5 },
      }),
      'doctor.memory.dreamDiary': () => ({
        content: '## Tuesday\nPaper and ink.\n---\n## Wednesday\nA new brush.',
      }),
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, open, view } = toolbox(page)
    await open('Memory import')
    await item('Import from other tools').click()
    await click('Preview import')
    await click('Import files')
    await expect(page.getByRole('checkbox', { name: /Notes.md/ })).toHaveCount(0)
    await page.getByRole('checkbox', { name: 'Studios' }).uncheck()
    const brush = page.getByRole('checkbox', { name: 'Brushes.md' })
    await brush.focus()
    await brush.press('Space')
    await expect(brush).toBeChecked()
    await page.screenshot({ path: info.outputPath('selection.png') })
    await click('Review changes')
    await expect(page.getByText(/Brushes\.md/)).toBeVisible()
    await expect(page.getByText(/Paint\.md/)).toHaveCount(0)
    await click('Import files')
    await expect(item('1 file imported')).toBeVisible()
    expect(studio.calls.find((c) => c.method === 'migrations.memory.apply')?.params).toMatchObject({
      agentId: 'main',
      providerId: 'papers',
      planFingerprint: 'abc',
      itemIds: ['b'],
    })
    await view('wiki')
    await click('Read page')
    await expect(page.getByText('210 × 297 mm')).toBeVisible()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await view('dreaming')
    await expect(item('Wednesday')).toBeAttached()
    await click('Edit Dreaming settings')
    await page.getByLabel('Schedule', { exact: true }).fill('0 1 * * *')
    await page.screenshot({ path: info.outputPath('settings.png') })
    await click('Review changes')
    await click('Edit Dreaming settings')
    await expect
      .poll(() => studio.calls.find((c) => c.method === 'config.patch')?.params.raw)
      .toContain('0 1 * * *')
    const raw = studio.calls.find((c) => c.method === 'config.patch')?.params.raw
    expect(JSON.parse(String(raw)).plugins.entries['memory-core'].config.dreaming).not.toHaveProperty(
      'enabled',
    )
  } finally {
    studio.close()
  }
})
