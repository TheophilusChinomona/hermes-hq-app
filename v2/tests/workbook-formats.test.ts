import assert from 'node:assert/strict'
import test from 'node:test'
import { numberValue } from '../src/shared/workbook'

const show = (n: number, format: string) => numberValue(String(n), format, false)

test('a currency keeps its own symbol and side, not the $ that opens its token', () => {
  assert.equal(show(1234.5, '#,##0.00\\ [$€-407]'), '1,234.50\u00a0€')
  assert.equal(show(1234.5, '[$€-2]\\ #,##0.00'), '€\u00a01,234.50')
  assert.equal(show(1234.5, '[$CHF-1407]\\ #,##0.00'), 'CHF\u00a01,234.50')
  assert.equal(show(1234.5, '[$USD]#,##0.00'), 'USD1,234.50')
  assert.equal(show(1234.5, '[$₪-40D]#,##0.00'), '₪1,234.50')
  assert.equal(show(1234.5, '[$Rs-4009]#,##0'), 'Rs1,235')
  assert.equal(show(1234.5, '"$"#,##0.00'), '$1,234.50')
  assert.equal(show(1234.5, '#,##0.00 "€"'), '1,234.50\u00a0€')
  assert.equal(show(1234.5, '_($* #,##0.00_);_($* (#,##0.00)'), '$1,234.50')
  assert.equal(show(-1234.5, '$#,##0.00'), '-$1,234.50')
  assert.equal(show(1234.5, '"Total: "$#,##0.00" net"'), '$1,234.50')
  assert.equal(show(1234.5, '"x"[$€-407]0"y"'), '€1235')
})

test('colors, conditions and locale tokens are not dates or money', () => {
  assert.equal(show(1234.5, '[Red]#,##0.00'), '1,234.50')
  assert.equal(show(1234.5, '[>=1000][Blue]#,##0'), '1,235')
  assert.equal(show(0.125, '[Magenta]0.0%'), '12.5%')
  const day = show(45000, 'm/d/yy')
  assert.equal(show(45000, '[$-409]d-mmm-yy'), day)
  assert.equal(show(45000, '[$-F800]dddd, mmmm dd, yyyy'), day)
})

test('elapsed time counts past one day', () => {
  assert.equal(show(1.5, '[h]:mm:ss'), '36:00:00')
  assert.equal(show(1.5, '[h]:mm'), '36:00')
  assert.equal(show(1 / 24, '[mm]:ss'), '60:00')
  assert.equal(show(1 / 1440, '[ss]'), '60')
  assert.equal(show(-0.5, '[hh]:mm'), '-12:00')
  assert.match(show(0.5, 'h:mm'), /12:00/)
})
