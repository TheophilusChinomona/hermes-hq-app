import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchRanges } from '../src/shared/searchText'
import { searchExcerpt, searchRank, sessionMatchesText } from '../src/shared/sessionSearch'

const hits = (source:string, query:string) => searchRanges(source,query).map(({from,to})=>source.slice(from,to))

test('Find maps composed, combining and case-expanded words back to their exact source ranges',()=>{
  const phrase='🌲 Café CAFE\u0301 cafe Cafe\u0301'
  assert.deepEqual(hits(phrase,'cafe'),['Café','CAFE\u0301','cafe','Cafe\u0301'])
  assert.deepEqual(hits(phrase,'CAFÉ'),hits(phrase,'cafe'))
  assert.deepEqual(hits('e\u0301a\u0302c\u0327 🌐 Déjà vu','deja vu'),['Déjà vu'])
  assert.deepEqual(hits('Straße strasse STRASSE','STRASSE'),['Straße','strasse','STRASSE'])
  assert.deepEqual(hits('İstanbul Αθήνα κόσμος','athina'),[])
  assert.deepEqual(hits('İstanbul Αθήνα κόσμος','ΚΟΣΜΟΣ'),['κόσμος'])
  assert.deepEqual(hits('İstanbul Αθήνα κόσμος','istanbul'),['İstanbul'])
  assert.deepEqual(hits('대한민국 한글','한글'),['한글'])
  assert.deepEqual(hits('Notes — 👋🏾 and 👋','👋'),['👋🏾','👋'])
  assert.deepEqual(hits('éé','\u0301'),[])
  assert.deepEqual(hits('aaaa','aa'),['aa','aa'])
  assert.deepEqual(hits('[a].*b [a].*b','[a].*b'),['[a].*b','[a].*b'])
  assert.deepEqual(hits('é ＿ 文', ''),[])
})

test('Search handles shifted UTF-16 offsets in repeated snippets, session titles and highlighted excerpts',()=>{
  for(const prefix of ['x','Á', 'e\u0301','🐠', '💁🏻‍♀️','e\u0301ß', '👩🏾‍💻 cafe\u0301 ß','e\u0301e\u0301e\u0301ea']){
    for(const suffix of ['','🌈','🍇'.repeat(6),'ßße\u0301é']){
      const source = prefix + ' rÉsumé ' + suffix + ' resume\u0301 ' + prefix
      assert.deepEqual(hits(source,'résumé'),['rÉsumé','resume\u0301'])
      assert.equal(searchRanges(source,'resume',true).length,1)
    }
  }
  const title = 'Crème brûlée'
  assert.equal(sessionMatchesText({id:'a',session_id:'a',title,source:'gui',started_at:1,message_count:1,running:false},'creme brulee'),true)
  const snippet=searchExcerpt('a'.repeat(180)+' '+title+' '+'b'.repeat(140),'creme')
  assert.ok(snippet.includes(title))
  assert.ok(searchRank('creme brulee',snippet,7)<searchRank('creme brulee','creme',0))
})

test('every word of a search is marked once, and Return starts on the exact name', async () => {
  const { startRow, wordRanges } = await import('../src/shared/searchText')
  const marked = (value: string, ...words: string[]) => wordRanges(value, words).map(({ from, to }) => value.slice(from, to))
  assert.deepEqual(marked('Paper samples for the paper shop', 'paper', 'shop'), ['Paper', 'paper', 'shop'])
  assert.deepEqual(marked('Studio', 'stud', 'udio'), ['Studio'])
  assert.deepEqual(marked('Café notes', 'cafe'), ['Café'])
  assert.deepEqual(marked('Notes'), [])
  const hits = [{ name: 'Jobs' }, { name: 'Paper notes' }, { name: 'Café' }]
  assert.equal(startRow(hits, 'cafe'), 2)
  assert.equal(startRow(hits, 'paper'), 0)
  assert.equal(startRow(hits, ''), 0)
  assert.equal(startRow([], 'paper'), 0)
  // Settings opens General. Something merely called Settings never takes its place.
  assert.equal(startRow([{ name: 'General', exact: true }, { name: 'Settings' }], 'settings'), 0)
})
