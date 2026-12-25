import {expect,test} from './support/fixture'
import {linkedHistory} from './support/linked-history'

test('embedded clarify context formats on its owner without host link actions; approval commands stay literal',async({hq:{app,page,server,resize}},info)=>{
  const context='Compare **two finishes**.\n\nUse `sample-a`.\n\n- Walnut today.\n- Ash tomorrow.\n\nRead [review notes](https://studio.example/review).'
  const choice='**Walnut** `A`'
  const {studio,chat,close}=await linkedHistory({app,page},[{role:'assistant',row_id:1,text:'Ready for your review.'}])
  try{
    await expect(chat.locator('#linked-composer')).toBeEnabled()
    studio.send('jasper','jasper-main','clarify.request',{prompt_id:'embedded-markdown',reason:context,question:context+'\n\nWhich **finish**?',choices:[choice,'Ash']})
    const card=chat.getByRole('region',{name:'Review request',exact:true})
    await expect(card).toBeVisible()
    const contexts=card.locator('.question-context')
    await expect(contexts).toHaveCount(2)
    await expect(contexts.first().locator('strong')).toHaveText('two finishes')
    await expect(contexts.last().locator('ul > li')).toHaveText(['Walnut today.','Ash tomorrow.'])
    await expect(card.locator('a')).toHaveCount(0)
    await expect(contexts.first()).toContainText('review notes')
    await expect(card.locator('legend')).toHaveText('Which **finish**?')
    for(const colorScheme of ['light','dark'] as const){
      await resize(1100,800)
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
      await page.screenshot({path:info.outputPath('embedded-'+colorScheme+'.png'),scale:'css'})
    }
    await card.getByRole('button',{name:choice,exact:true}).click()
    await card.getByRole('button',{name:'Submit',exact:true}).click()
    await expect.poll(()=>studio.calls.find(c=>c.method==='clarify.respond')?.params.answer).toBe(choice)
    expect(server.calls.filter(c=>c.method==='clarify.respond')).toHaveLength(0)
    const command='printf "**keep stars** and `code`"'
    studio.send('jasper','jasper-main','approval.request',{prompt_id:'embedded-command',description:'Review **literal** command',command,choices:['once','deny']})
    const approval=chat.getByRole('region',{name:'Review approval',exact:true})
    await expect(approval.locator('pre')).toHaveText(command)
    await expect(approval).toContainText('Review **literal** command')
    await expect(approval.locator('.question-context,code')).toHaveCount(0)
    expect(studio.calls.filter(c=>c.method==='approval.respond')).toHaveLength(0)
  }finally{close()}
})
