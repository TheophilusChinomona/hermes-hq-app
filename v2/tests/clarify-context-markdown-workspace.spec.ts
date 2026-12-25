import {expect,jasper,test} from './support/fixture'

const context='Compare the **two finishes** before choosing.\n\nThe studio can use `sample-a`.\n\n- Walnut is available today.\n- Ash arrives tomorrow.\n\nRead the [review notes](https://studio.example/review). [Unsafe link](javascript:alert(1))\n\n<strong>Keep raw HTML literal</strong>'
const choice='**Walnut** `A`'
for(const source of ['detail','question'] as const)test(`clarify ${source} formats context without changing offered answers or enabling raw HTML`,async({hq:{page,server,resize}},info)=>{
  await jasper(page)
  const sid='jasper-main'
  server.send('jasper',sid,'clarify.request',{prompt_id:'markdown-context',question:source==='question'?context+'\n\nWhich **finish**?':'Which **finish**?',...(source==='detail'?{reason:context}:{}),choices:[choice,'Ash']})
  const card=page.getByRole('group',{name:'Hermes request',exact:true})
  const body=card.locator('.question-context').first()
  await expect(body.locator('strong')).toHaveText('two finishes')
  await expect(body.locator('code')).toHaveText('sample-a')
  await expect(body.locator('ul > li')).toHaveText(['Walnut is available today.','Ash arrives tomorrow.'])
  await expect(body.getByRole('link',{name:'review notes'})).toHaveAttribute('href','https://studio.example/review')
  await expect(body.getByRole('link',{name:'Unsafe link'})).toHaveCount(0)
  await expect(body.locator('strong').getByText('Keep raw HTML literal')).toHaveCount(0)
  await expect(body.locator('script,img')).toHaveCount(0)
  await expect(card.getByRole('heading',{name:'Which **finish**?',exact:true})).toBeVisible()
  const offered=card.getByRole('button',{name:choice,exact:true})
  await expect(offered).toBeVisible()
  await expect(offered.locator('strong,code')).toHaveCount(0)
  for(const colorScheme of ['light','dark'] as const){
    await resize(520,500)
    await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
    expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    expect(await card.evaluate(el=>getComputedStyle(el).userSelect)).toBe('text')
    await page.screenshot({path:info.outputPath(source+'-'+colorScheme+'.png'),scale:'css'})
  }
  await offered.click()
  await card.getByRole('button',{name:'Submit',exact:true}).click()
  await expect.poll(()=>server.calls.find(c=>c.method==='clarify.respond')?.params.answer).toBe(choice)
})

test('approval titles and commands remain literal',async({hq:{page,server}})=>{
  await jasper(page)
  const command='printf "**keep stars** and `code`"'
  server.send('jasper','jasper-main','approval.request',{prompt_id:'literal-command',description:'Review **literal** command',command,choices:['once','deny']})
  const card=page.getByRole('group',{name:'Hermes request',exact:true})
  await expect(card.getByRole('heading')).toContainText('Review **literal** command')
  await expect(card.getByLabel('Request details')).toHaveText(command)
  await expect(card.locator('.question-context,strong,code')).toHaveCount(0)
  expect(server.calls.filter(c=>c.method==='approval.respond')).toHaveLength(0)
})
