import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTable, tableText } from '../src/shared/delimited'

test('blank records keep their position without inventing a record at EOF', () => {
  const empty = ['', '', '']
  for (const ending of ['\n', '\r\n', '\r']) {
    const text = ['', 'a,b,c', '', '', '1,,0', ',,', ''].join(ending)
    assert.deepEqual(parseTable(text, ','), {
      header: empty,
      rows: [['a', 'b', 'c'], empty, empty, ['1', '', '0'], empty],
    })
    assert.deepEqual(parseTable('a,b,c' + ending + ending, ',')?.rows, [empty])
    assert.equal(parseTable('a,b,c' + ending, ','), undefined)
  }
})

test('TSV and CSV copies round-trip multiline values, quotes and trailing fields verbatim', () => {
  const header = ['Material', '', 'Finish', 'Amount']
  const rows = [
    ['  Ash  ', 'A\tB', 'He said "oak"\r\nand "maple"', '-0.25'],
    ['', '', '', ''],
    ['A,B', 'A\nB', 'X'.repeat(32767), ''],
  ]
  for (const separator of [',', '\t'] as const) {
    const text = tableText([header, ...rows], separator)
    assert.deepEqual(parseTable(text, separator), { header, rows })
    assert.deepEqual(parseTable(tableText([header, rows[0]], separator), separator)?.rows, [rows[0]])
  }
})

test('blank records do not bypass the delimited preview limits or hide malformed rows', () => {
  for (const input of [
    'Name,Notes\n\nOne',
    'Name,Notes\nOne,"Incomplete\n\n',
    'Name,Notes\n\nOne,"Closed"extra',
    'Name,Notes\n' + '\n'.repeat(10000),
    'Name,Notes\nOne,' + 'x'.repeat(512 * 1024),
    ','.repeat(80) + '\n\n',
  ])
    assert.equal(parseTable(input, ','), undefined)
})
