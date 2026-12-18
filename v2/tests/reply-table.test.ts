import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderedRows } from '../src/components/tableGrid'
import { replyCSV, replyMagnitude, replyMarkdown } from '../src/shared/replyTable'

test('reply tables use numeric amounts and units, natural labels and missing values last in both directions',()=>{
  const amounts = ['14.3% (9 booked)', '$1,234', '—', '−3', 'N/A', '$-7.12', '2.2', '2.10','2.10','1.2M','note']
  const data={header:['Amount'],rows:amounts.map(amount=>[amount])}
  const order=(ascending:boolean)=>orderedRows(data,'',{column:0,ascending},true)
  assert.deepEqual(order(true),[5,3,7,8,6,0,1,9,10,2,4])
  assert.deepEqual(order(false),[9,1,0,6,7,8,3,5,10,2,4])
  assert.deepEqual(orderedRows(data,'',undefined,true),amounts.map((_,i)=>i))
  assert.deepEqual(orderedRows({header:['Label'],rows:[['Item 10'],['Item 2'],['Item 1']]},'',{column:0,ascending:true},true),[2,1,0])
  for(const [raw,n] of Object.entries({'3 Bedrooms':3,'1.2K':1200,'5bn':5e9,'7MB':7,'8 GB':8,'1e-3':.001,'+£14.90':14.9,'-.75':-.75}))
    assert.equal(replyMagnitude(raw),n)
  assert.equal(replyMagnitude('unknown'),undefined)
})

test('reply table CSV leaves numeric signs intact and marks other spreadsheet expressions as literal text',()=>{
  const rows=[['Subject','Value'],['Cafe, "South"','=1+1'],['World',' -1+2'],['Costs','-42.50'],['Changes','+1,234'],['Other','@sample']]
  const before=structuredClone(rows)
  assert.equal(replyCSV(rows), 'Subject,Value\n"Cafe, ""South""",\'=1+1\nWorld,\' -1+2\nCosts,-42.50\nChanges,"+1,234"\nOther,\'@sample')
  assert.deepEqual(rows,before)
  assert.equal(replyMarkdown([['Name','Amount','Notes'],['a|b','2','Yes']],['left','right','center']),
   '| Name | Amount | Notes |\n| --- | ---: | :---: |\n| a\\|b | 2 | Yes |')
})
