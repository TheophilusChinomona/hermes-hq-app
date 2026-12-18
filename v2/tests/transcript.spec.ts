import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {test,expect,jasper} from './support/fixture'
import {AxeBuilder} from '@axe-core/playwright'

test('Share previews local save settings, keeps an unsent draft and masks visible secrets',async({hq:{app,dir,page,server,resize}})=>{
  await jasper(page)
  await page.locator('#composer').fill('Private draft stays here')
  const file=join(dir,'shared.json')
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({filePath:path,canceled:false})},file)
  await page.getByRole('button',{name:'Chat actions'}).click()
  await page.getByRole('menuitem',{name:'Share',exact:true}).press('Enter')
  const share=page.getByRole('dialog',{name:'Share',exact:true})
  await share.getByRole('combobox',{name:'File format'}).selectOption('json')
  await share.getByRole('switch',{name:'Redact sensitive details'}).press('Space')
  for(const [w,h] of [[1200,820],[520,500]]){
    await resize(w,h)
    for(const colorScheme of ['light','dark'] as const){
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      expect(await share.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
      if(process.env.HQ_PARITY_CAPTURE)await page.screenshot({path:process.env.HQ_PARITY_CAPTURE+'/share-'+colorScheme+'-'+w+'.png'})
    }
  }
  const scan=await new AxeBuilder({page}).setLegacyMode().include('.share-dialog').analyze()
  expect(scan.violations.filter(v=>['serious','critical'].includes(v.impact||''))).toEqual([])
  await share.getByRole('button',{name:/Export conversation/}).press('Enter')
  await expect(page.getByRole('status')).toHaveText('Conversation exported')
  const content=await readFile(file,'utf8')
  expect(content).not.toContain('Private draft')
  expect(content).not.toContain('Jasper')
  expect(JSON.parse(content).messages).toHaveLength(13)
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Private draft stays here')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('the save command stays local, cancellation preserves the command and a successful export clears only that command',async({hq:{page,server,app,dir}})=>{
  await jasper(page)
  const path=join(dir,'output.html')
  const command='/save redact html report.html'
  await page.locator('#composer').fill(command)
  await page.locator('#composer').press('Enter')
  const share=page.getByRole('dialog',{name:'Share',exact:true})
  await expect(share.getByRole('combobox',{name:'File format'})).toHaveValue('html')
  await expect(share.getByRole('switch')).toHaveAttribute('aria-checked','true')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue(command)
  await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({filePath:path,canceled:false})},path)
  await page.locator('#composer').press('Enter')
  await share.getByRole('button',{name:/Export conversation/}).click()
  await expect(page.getByRole('status')).toHaveText('Conversation exported')
  expect(await readFile(path,'utf8')).toContain('<article>')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('')
  expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
})

test('Share message passes through the native share menu with no other action or neighboring turns',async({hq:{app,page}})=>{
  await jasper(page)
  if(process.platform==='darwin')await app.evaluate(({ShareMenu})=>{
    ShareMenu.prototype.popup=function(){process.env.HQ_PARITY_SHARE_POPUP='1'}
  })
  await page.locator('[data-mid="row:11"] .bubble').press('Shift+F10')
  await page.getByRole('menuitem',{name:/Share message|Copy readable text/}).press('Enter')
  if(process.platform==='darwin')await expect.poll(()=>app.evaluate(()=>process.env.HQ_PARITY_SHARE_POPUP)).toBe('1')
  await expect(page.locator('[data-mid="row:11"] .bubble')).toContainText('printed set')
})

test('a selection preserves its spaces, emoji and line breaks',async({hq:{page,server}})=>{
  const body='Start of example\n\n```text\n  🌱 sample   \n    second line  \n```\n\nUnselected text'
  server.threads.get('jasper-main')![10].text=body
  await jasper(page)
  const bubble=page.locator('[data-mid="row:11"] .bubble')
  await bubble.focus()
  await bubble.locator('pre code').evaluate(el=>{
    const range=document.createRange()
    range.selectNodeContents(el)
    const selection=getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  await page.keyboard.press('Shift+F10')
  await page.getByRole('menuitem',{name:'Reply to selection'}).press('Enter')
  await page.locator('#composer').fill('Can you explain?')
  await page.locator('#composer').press('Enter')
  await expect.poll(()=>server.calls.find(c=>c.method==='prompt.submit')?.params.text).toEqual('>   🌱 sample   \n>     second line  \n\nCan you explain?')
})

test('a full paged transcript is written once per chosen format with private context omitted', async ({
  hq:{app, page, server, dir},
}) => {
  const literal = 'const text = "<think>literal-code</think>"'
  const body = 'Keep this code.\n\n```ts\n' + literal + '\n```'
  server.threads.set('jasper-main',[
    {row_id:1,role:'user',text:'First-request\n\n<memory-context>HIDDEN_MEMORY</memory-context>'},
    {row_id:2,role:'assistant',text:'<think>HIDDEN_REASON</think>Public reply.'},
    {row_id:3,role:'assistant',text:'HIDDEN_BODY',display_content:''},
    {row_id:4,role:'tool',name:'read_file',text:'HIDDEN_PAYLOAD',tool_call_id:'private-op'},
    {row_id:5,role:'user',text:'@file:"/Users/example/Protected-Brief.pdf"\nReview my file.'},
    {row_id:6,role:'assistant',text:'Write to librarian@example.test or call +1 202-555-0187\napi_key="fictional_value"'},
    ...Array.from({length:202},(_,i)=>({
      row_id:7+i, role:i%2?'assistant':'user',text:'chapter-'+i+'-end',
    })),
    {row_id:209,role:'user',text:body},
    {row_id:210,role:'assistant',text:'Last-reply\n<script>void 0</script>'},
  ])
  await page.getByTitle('Jasper',{exact:true}).click()
  const input = page.locator('#composer')
  await expect(page.locator('[data-mid="row:210"]')).toBeVisible()
  const share = page.getByRole('dialog',{name:'Share',exact:true})
  const save = share.getByRole('button',{name:/Export conversation/})
  const route = async (path:string, cancel:boolean) => {
    await app.evaluate(({dialog}, {path,cancel}) => {
      dialog.showSaveDialog = async (...args:unknown[]) => {
        const options = args.at(-1) as {defaultPath:string}
        process.env.HQ_TEST_PROMPTED_FILE = options.defaultPath
        return {filePath:path, canceled:cancel}
      }
    }, {path,cancel})
  }
  for (const ext of ['md','html','json']) {
    const file = join(dir,'book.'+ext)
    const command = '/save '+ext+' ../book.'+ext+' redact'
    await input.fill(command)
    await input.press('Enter')
    await expect(share).toBeVisible()
    await expect(share.getByRole('combobox')).toHaveValue(ext)
    await expect(share.getByRole('switch')).toHaveAttribute('aria-checked','true')
    await route(file,true)
    await save.press('Enter')
    await expect(save).toBeEnabled()
    await expect.poll(()=>app.evaluate(()=>process.env.HQ_TEST_PROMPTED_FILE)).toMatch(new RegExp('[/\\\\]book\\.'+ext+'$'))
    await expect(readFile(file,'utf8')).rejects.toMatchObject({code:'ENOENT'})
    await expect(input).toHaveValue(command)
    await route(file,false)
    await save.press('Enter')
    await expect(input).toHaveValue('')
    const bytes = await readFile(file,'utf8')
    expect(bytes).not.toMatch(/HIDDEN_|librarian|example[.]test|0187|fictional_value|Protected-Brief|Jasper|private-op/)
    expect(bytes).toContain('[attachment]')
    expect(bytes.indexOf('First-request')).toBeGreaterThan(-1)
    expect(bytes.indexOf('First-request')).toBeLessThan(bytes.indexOf('Public reply.'))
    expect(bytes.indexOf('Public reply.')).toBeLessThan(bytes.indexOf('chapter-0-end'))
    expect(bytes.indexOf('chapter-201-end')).toBeLessThan(bytes.indexOf('Last-reply'))
    expect(bytes.match(/chapter-\d+-end/g)).toHaveLength(202)
    if (ext==='md') expect(bytes).toContain(body)
    if (ext==='html') {
      expect(bytes).toContain('Content-Security-Policy')
      expect(bytes).not.toContain('<script>')
      expect(bytes).toContain('&lt;think&gt;literal-code&lt;/think&gt;')
    }
    if (ext==='json') {
      const {messages}=JSON.parse(bytes)
      expect(messages.at(-2).text).toBe(body)
      expect(messages.at(-1).text).toContain('Last-reply')
    }
    await page.keyboard.press('Escape')
  }
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})
