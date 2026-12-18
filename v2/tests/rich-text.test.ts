import {test} from 'node:test'
import assert from 'node:assert/strict'
import {extractMath} from '../src/shared/tex'
import {chartPie,canDraw} from '../src/shared/diagram'
test('math delimiters never reinterpret prices, inline code or fences',()=>{
  const text='Only $30 or $45. $$–$$$ coffee. `$a^b$`\n~~~txt\n$z^2$\n~~~\n\\(x+1\\) or $E=mc^2$, and $$\\int_0^1 x\\,dx$$.\n\\[\\frac{1}{2}\\]'
  const {formulas,text:prepared}=extractMath(text)
  assert.deepEqual([...formulas.values()].map(x=>[x.tex,x.block]),[['x+1',false],['E=mc^2',false],['\\int_0^1 x\\,dx',true],['\\frac{1}{2}',true]])
  assert.ok(prepared.startsWith('Only $30 or $45. $$–$$$ coffee. `$a^b$`\n~~~txt\n$z^2$\n~~~'))
  const unfinished='\\$n^2$ and $x^2'
  assert.equal(extractMath(unfinished).text,unfinished)
  assert.equal(extractMath('$'+'x'.repeat(300)+'^3$').formulas.size,0)
})
test('unsupported and interactive diagrams are left as code and pie labels are inert',()=>{
  assert.ok(canDraw('flowchart LR\nA --> B'))
  for(const bad of ['graph TD\nclick A href "https://example.test"','graph TD\n%%{init: {}}%%','not a diagram','graph TD\n'+'A-->B\n'.repeat(250)])assert.equal(canDraw(bad),false)
  const colors={bg:'#fff',fg:'#111',accent:'#36c',line:'#777'}
  const svg=chartPie('pie title Sample\n"One & two": 4\n"<Test>": 1',colors)
  assert.match(svg,/One &amp; two · 4 \(80%\)/)
  assert.match(svg,/&lt;Test&gt;/)
  assert.throws(()=>chartPie('pie\n"bad": 0',colors))
})
