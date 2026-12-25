import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendSelectionQuote, quotePlacement, userQuoteBlocks } from '../src/shared/selectionQuotes'

test('exact excerpts append repeatedly without trimming either draft', () => {
  assert.equal(appendSelectionQuote('Before', ' first\n\nlast '), 'Before\n\n>  first\n> \n> last \n\n')
  assert.equal(appendSelectionQuote('Before\n', 'first', '  reply  '), 'Before\n\n> first\n\n  reply  ')
  assert.equal(appendSelectionQuote('Before\n\n\n', 'first'), 'Before\n\n\n> first\n\n')
  assert.equal(appendSelectionQuote(appendSelectionQuote('Before', 'first')+'Between', 'second'), 'Before\n\n> first\n\nBetween\n\n> second\n\n')
  assert.equal(appendSelectionQuote('draft', ' \n '), 'draft')
})
test('placement centers above first line, flips below last, clamps and refuses overlap', () => {
  const bounds = {left:16,top:80,right:784,bottom:680}
  const lines = [{left:400,top:200,right:480,bottom:224},{left:180,top:224,right:600,bottom:248}]
  assert.deepEqual(quotePlacement(lines,bounds,300,34), {left:290,top:158})
  assert.deepEqual(quotePlacement(lines,{...bounds,top:180},300,34), {left:240,top:256})
  assert.deepEqual(quotePlacement([{left:18,top:200,right:30,bottom:224}],bounds,300,34), {left:16,top:158})
  assert.equal(quotePlacement([{...bounds}],bounds,300,34), undefined)
})
test('user quotes render anywhere, literal comparisons and fenced code stay text', () => {
  assert.deepEqual(userQuoteBlocks('Before\n\n> first\n> line\n\nBetween a > b\n\n> last'), [
    {text:'Before\n\n',quote:false},{text:'first\nline',quote:true},{text:'\n\nBetween a > b\n\n',quote:false},{text:'last',quote:true}])
  assert.deepEqual(userQuoteBlocks('a > b\n```\n> code\n```'), [{text:'a > b\n```\n> code\n```',quote:false}])
  assert.deepEqual(userQuoteBlocks('```\n```not a closing fence\n> code\n```\n\n> real quote'), [
    {text:'```\n```not a closing fence\n> code\n```\n\n',quote:false},{text:'real quote',quote:true}])
})
