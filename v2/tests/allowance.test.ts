import assert from 'node:assert/strict'
import test from 'node:test'
import { allowance, planLeft, spentLine, usageBarsKey, usageDirection } from '../src/shared/allowance'
import { resetTheme } from '../src/shared/macTheme'
import { billingSummary } from '../electron/billing'
import { providerLimits } from '../src/shared/usageLimits'

test('a single rounded reading drives both allowance directions, including precise meters', () => {
  assert.equal(usageDirection(undefined), 'left')
  assert.equal(usageDirection('unexpected'), 'left')
  assert.equal(allowance(84, 0, 'used').text, '16% used')
  assert.equal(allowance(84.5, 0, 'left').text, '85% left')
  assert.equal(allowance(84.5, 0, 'used').text, '15% used')
  assert.equal(allowance(84.55, 1, 'used').text, '15.4% used')
  assert.equal(allowance(99.99, 1, 'left').text, '>99.9% left')
  assert.equal(allowance(99.99, 1, 'used').text, '<0.1% used')
  assert.equal(allowance(100, 0, 'used').fill, 0)
  assert.equal(allowance(0, 0, 'used').fill, 100)
  for (let i = 0; i <= 1000; i++) {
    const left = allowance(i / 10, 1, 'left')
    const used = allowance(i / 10, 1, 'used')
    assert.equal(parseFloat(left.percent) + parseFloat(used.percent), 100)
  }
})

test('only a full appearance reset restores Show Left', () => {
  const settings = { [usageBarsKey]: 'used' }
  assert.equal(resetTheme(settings, false)[usageBarsKey], 'used')
  for (const claw of [false, true])
    assert.equal(usageDirection(resetTheme(settings, claw, true)[usageBarsKey]), 'left')
})

test('billing and rail agree on spent amounts and never invert an unknown balance', () => {
  const plan = { kind: 'plan' as const, remaining_display: '$12.50', total_display: '$20',
    spent_display: '$7.50', pct_used: 37.5, fill_fraction: 0.375 }
  const usage = { available: true, plan_bar: plan }
  assert.equal(planLeft(plan), 0.625)
  assert.equal(planLeft({ fill_fraction: 0.84 }), 0.84)
  assert.equal(planLeft({}), undefined)
  assert.equal(spentLine(0.75, undefined, '$20'), '25% of $20 used')
  assert.equal(spentLine(0.75, '$5'), '25% used')
  const report = billingSummary({logged_in:true, usage})
  assert.equal(report.status, 'connected')
  assert.equal(report.allowances[0].usedDetail, '$7.50 of $20 used')
  const [group] = providerLimits({bars: usage, now: 1, current: 'nous'})
  assert.equal(group.windows[0].usedDetail, report.allowances[0].usedDetail)
  assert.equal(group.windows[0].left, 62.5)
})
