import {mkdir,readFile,readdir,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {test,expect,jasper} from './support/fixture'
import {AxeBuilder} from '@axe-core/playwright'
const formula='Inline $E=mc^2$ and $30 or $45.\n\n\\[\\frac{1}{2}\\]\n\n$\\unknown{bad}$'
const table='| Project | Units | Status |\n| --- | ---: | --- |\n| North | 12 | Ready |\n| South | 2 | New |\n| East | 4 | Ready |'
const chart='```mermaid\nflowchart LR\n  A[Design] --> B[Review]\n  B --> C[Deliver]\n```'
test('a reply renders math and an offline Mermaid chart with copy, source and zoom',async({hq:{page,server,resize}})=>{
  await page.evaluate(()=>{navigator.clipboard.write=async items=>{
    const png=await items[0].getType('image/png')
    const image=await createImageBitmap(png)
    document.body.dataset.copiedWidth=String(image.width)
    image.close()
  }})
  server.threads.get('jasper-main')![12].text=[formula,chart].join('\n\n')
  const external:string[]=[]
  page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())})
  await jasper(page)
  const bubble=page.locator('[data-mid="row:13"] .bubble')
  await expect(bubble.locator('.katex')).toHaveCount(2)
  await expect(bubble).toContainText('$30 or $45')
  await expect(bubble).toContainText('$\\unknown{bad}$')
  const diagram=bubble.getByRole('img',{name:'flowchart diagram'})
  await expect(diagram).toBeVisible({timeout:22000})
  await expect.poll(()=>diagram.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(90)
  expect(await diagram.getAttribute('src')).not.toContain('googleapis')
  await bubble.getByRole('button',{name:'Show source',exact:true}).click()
  await expect(bubble.locator('pre')).toContainText('Deliver')
  await bubble.getByRole('button',{name:'Show diagram',exact:true}).press('Enter')
  await bubble.getByRole('button',{name:'Copy diagram image'}).click()
  await expect(page.getByRole('status')).toHaveText('Image copied')
  expect(await page.evaluate(()=>Number(document.body.dataset.copiedWidth))).toBeGreaterThan(100)
  await bubble.getByRole('button',{name:'Expand diagram'}).press('Enter')
  const modal=page.getByRole('dialog',{name:'Diagram'})
  await modal.getByRole('button',{name:'Zoom in'}).press('Enter')
  await expect(modal).toContainText('125%')
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
  for(const [w,h] of [[1200,820],[520,500]]){
    await resize(w,h)
    for(const colorScheme of ['light','dark'] as const){
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      await expect(diagram).toBeVisible({timeout:16000})
      await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme)
      await expect(bubble.locator('.chat-diagram')).toHaveAttribute('aria-busy','false')
      await expect.poll(()=>diagram.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(90)
      await diagram.scrollIntoViewIfNeeded()
      expect(await bubble.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true)
      if(process.env.HQ_PARITY_CAPTURE)await page.screenshot({path:process.env.HQ_PARITY_CAPTURE+'/diagram-'+colorScheme+'-'+w+'.png'})
    }
  }
  expect(external).toEqual([])
})
test('expanded tables track a row across numeric sorting, restore source order and copy filtered TSV',async({hq:{page,server,resize}})=>{
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{document.body.dataset.copied=text}})
  server.threads.get('jasper-main')![12].text=table
  await jasper(page)
  const clipboard=()=>page.evaluate(()=>document.body.dataset.copied)
  await page.getByRole('button',{name:'Expand table'}).press('Enter')
  const modal=page.getByRole('dialog',{name:'Table'})
  const first=modal.locator('tbody tr').first()
  const sort=modal.getByRole('button',{name:'Sort by Units'})
  const active=modal.getByRole('button',{name:'Row 1, Units: 12'})
  await active.click()
  await sort.press('Enter')
  await expect(first).toContainText('South')
  await expect(active).toHaveAttribute('aria-pressed','true')
  await modal.getByRole('button',{name:'Copy column'}).press('Enter')
  await expect.poll(clipboard).toBe('Units\n2\n4\n12')
  await sort.click()
  await expect(first).toContainText('North')
  await sort.click()
  await expect(modal.locator('tbody tr').nth(1)).toContainText('South')
  await modal.getByLabel('Filter table').fill('Ready')
  await modal.getByRole('button',{name:'Copy TSV'}).press('Enter')
  await expect.poll(clipboard).toBe('Project\tUnits\tStatus\nNorth\t12\tReady\nEast\t4\tReady')
  await modal.getByRole('button',{name:'Copy cell'}).press('Enter')
  await expect.poll(clipboard).toBe('12')
  await modal.getByRole('button',{name:'Copy row'}).press('Enter')
  await expect.poll(clipboard).toBe('North\t12\tReady')
  for(const [w,h] of [[1200,820],[520,500]]){
    await resize(w,h)
    for(const colorScheme of ['light','dark'] as const){
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      expect(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true)
      if(process.env.HQ_PARITY_CAPTURE)await page.screenshot({path:process.env.HQ_PARITY_CAPTURE+'/table-'+colorScheme+'-'+w+'.png'})
    }
  }
  const scan=await new AxeBuilder({page}).setLegacyMode().include('.chat-table').analyze()
  expect(scan.violations.filter(v=>['critical','serious'].includes(v.impact||''))).toEqual([])
  await page.keyboard.press('Escape')
  await expect(modal).toHaveCount(0)
})

test('a reply table shares only the reviewed rows, preserves Markdown alignment and holds the first column during keyboard navigation',async({hq:{page,server,resize,app,dir}},info)=>{
  const path=join(dir,'captured.csv')
  const temporary=join(dir,'table-share')
  await mkdir(temporary)
  await app.evaluate(({dialog,ShareMenu,app},{path,temporary})=>{
    dialog.showSaveDialog=async()=>({canceled:false,filePath:path})
    app.setPath('temp',temporary)
    if(process.platform==='darwin'){
      ShareMenu.prototype.popup=function(){
        Object.assign(globalThis,{tablePopup:true})
      }
    }
  },{path,temporary})
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{document.body.dataset.copied=text}})
  const clipboard=()=>page.evaluate(()=>document.body.dataset.copied)
  const source=[
    'Studio estimates:',
    '',
    '| Place | Cost | Note | A | B | C | D | E |',
    '| --- | ---: | :---: | --- | --- | --- | --- | --- |',
    '| Café \\| North | $2.2 | First | 1 | 2 | 3 | 4 | 5 |',
    '| East | — | Excluded | 1 | 2 | 3 | 4 | 6 |',
    '| Café West | −3 | =1+1 | 1 | 2 | 3 | 4 | 7 |',
    '| Café South | $2.10 | "A, B" | 1 | 2 | 3 | 4 | 8 |',
  ].join('\n')
  server.threads.get('jasper-main')![12].text=source
  await jasper(page)
  await resize(520,500)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await page.locator('#composer').fill('Table draft')
  await page.getByRole('button',{name:'Expand table'}).press('Enter')
  const table=page.getByRole('dialog',{name:'Studio estimates'})
  const button=(name:string)=>table.getByRole('button',{name,exact:true})
  const item=(name:string)=>page.getByRole('menuitem',{name,exact:true})
  const filter=table.getByLabel('Filter table')
  await filter.fill('cafe')
  await button('Sort by Cost').press('Enter')
  await expect(table.locator('tbody th')).toHaveText(['3','4','1'])
  await expect(table.locator('mark')).toHaveText(['Café','Café','Café'])
  const first=button('Row 3, Place: Café West')
  await button('Sort by Cost').press('ArrowDown')
  await page.keyboard.press('Home')
  await expect(first).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await item('Copy cell').press('Enter')
  await expect.poll(clipboard).toBe('Café West')
  await first.press('End')
  await expect(button('Row 3, E: 7')).toBeFocused()
  const region=table.getByRole('region',{name:'Table contents'})
  await expect(region).toHaveAttribute('data-frozen','true')
  await expect(first).toBeInViewport()
  await page.screenshot({path:info.outputPath('reply-table-light.png'),scale:'css'})
  const share=async(name:string)=>{
    await button('Share table').press('Enter')
    await item(name).press('Enter')
  }
  await share('Copy as Markdown')
  const markdown=await clipboard()
  expect(markdown).toContain('| --- | ---: | :---: |')
  expect(markdown).toContain('Café \\| North')
  expect(markdown).not.toContain('Excluded')
  await share('Copy as CSV')
  const expected='Place,Cost,Note,A,B,C,D,E\nCafé West,−3,\'=1+1,1,2,3,4,7\nCafé South,$2.10,"""A, B""",1,2,3,4,8\nCafé | North,$2.2,First,1,2,3,4,5'
  await expect.poll(clipboard).toBe(expected)
  await share('Save CSV file…')
  await expect.poll(()=>readFile(path,'utf8').catch(()=>undefined)).toBe(expected)
  if(process.platform==='darwin'){
    await share('Share CSV file…')
    await expect.poll(()=>app.evaluate(()=>Reflect.get(globalThis,'tablePopup'))).toBe(true)
    const files=(await readdir(temporary)).filter(f=>f.startsWith('hq-share-'))
    expect(files).toHaveLength(1)
    const copy=join(temporary,files[0],'Table.csv')
    expect(await readFile(copy,'utf8')).toBe(expected)
    expect((await stat(copy)).mode & 0o777).toBe(0o600)
  }
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await button('Fit columns').click()
  await button('Share table').click()
  await expect(item('Copy as CSV')).toBeVisible()
  await page.screenshot({path:info.outputPath('reply-table-dark.png'),scale:'css'})
  await page.keyboard.press('Escape')
  await expect(button('Share table')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Table draft')
})
