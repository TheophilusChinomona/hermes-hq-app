import {test,expect,jasper} from './support/fixture'
import type {Page} from '@playwright/test'
import {AxeBuilder} from '@axe-core/playwright'
import {hasTasks} from './support/tasks'
import {createAction} from '../src/shared/quickActions'

async function actions(page:Page,pin=false){
 const rail=page.getByRole('navigation',{name:'Workspace'})
 await rail.getByRole('button',{name:'More',exact:true}).click()
 const more=page.getByRole('group',{name:'More destinations'})
 if(pin)await more.getByRole('button',{name:'Pin Favorites',exact:true}).click()
 await more.getByRole('button',{name:'Favorites',exact:true}).press('Enter')
 return page.getByRole('main',{name:'Favorites'})
}
test('quick actions preserve a draft and stay in place while an answer streams, across sizes and appearances',async({hq:{app,page,server,resize}})=>{
 test.setTimeout(100000)
 await app.evaluate(({Notification})=>{
   globalThis.savedAlerts=[]
   Notification.isSupported=()=>true
   Notification.prototype.show=function(){globalThis.savedAlerts.push(this)}
 })
 await page.evaluate(()=>{ document.hasFocus=()=>true })
 await jasper(page)
 await page.locator('#composer').fill('Private original draft')
 const panel=await actions(page,true)
 await panel.getByRole('button',{name:'Add action'}).click()
 await page.getByRole('button',{name:'Ask Here',exact:true}).click()
 const editor=page.getByRole('dialog',{name:'Edit Ask Here'})
 await editor.getByLabel('Action name').fill('Review plan')
 await editor.getByRole('button',{name:'Save action'}).click()
 const question=panel.getByRole('textbox',{name:'Question for Jasper'})
 await question.fill('hold the reply')
 await question.press('Enter')
 await expect(panel.getByRole('status')).toHaveText('Received')
 server.complete('jasper','A fictional timeline')
 await expect(panel).toContainText('A fictional timeline')
 expect(await app.evaluate(()=>globalThis.savedAlerts.length)).toBe(0)
 expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
 await panel.getByRole('button',{name:'Add action'}).click()
 await page.getByRole('button',{name:'Voice & Capture'}).click()
 await panel.getByRole('button',{name:'Arrange',exact:true}).click()
 await panel.getByRole('button',{name:'Move Review plan later'}).press('Enter')
 await expect(panel.getByRole('article').nth(1)).toHaveAccessibleName('Review plan')
 await panel.getByRole('button',{name:'Remove Review plan'}).click()
 await panel.getByRole('button',{name:'Undo'}).click()
 await panel.getByRole('button',{name:'Done',exact:true}).click()
 await expect(panel).toContainText('A fictional timeline')
 for(const [w,h] of [[1200,820],[520,500]]){
   await resize(w,h)
   for(const colorScheme of ['dark','light'] as const){
     await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
     await expect.poll(()=>panel.evaluate(el=>el.scrollWidth<=el.clientWidth && Array.from(el.querySelectorAll('.qa-card,.qa-grid,.qa-launch')).every(c=>c.scrollWidth<=c.clientWidth+1))).toBe(true)
     if(process.env.HQ_PARITY_CAPTURE)await page.screenshot({path:process.env.HQ_PARITY_CAPTURE+'/actions-'+colorScheme+'-'+w+'.png'})
   }
 }
 const scan=await new AxeBuilder({page}).setLegacyMode().include('.quick-actions').analyze()
 expect(scan.violations.filter(v=>['critical','serious'].includes(v.impact||''))).toEqual([])
 await panel.getByRole('article',{name:'Review plan'}).getByRole('button',{name:'Open chat',exact:true}).click()
 await expect(page.locator('#composer')).toHaveValue('Private original draft')
 await page.reload()
 await page.getByRole('navigation',{name:'Workspace'}).getByRole('button',{name:'Favorites'}).click()
 await expect(panel.getByRole('article').nth(1)).toHaveAccessibleName('Review plan')
})
test('a reviewed routine halts on a missing job and cannot send a later step',async({hq:{page,server}})=>{
 await jasper(page)
 const steps=[{id:'a',kind:'send',bot:'jasper',message:'Give me an outline'},
   {id:'b',kind:'run-job',bot:'jasper',job:'jasper|missing'},
   {id:'c',kind:'send',bot:'atlas',message:'Do not deliver'}]
 const item={...createAction('routine','main','jasper'),name:'Review routine',steps}
 await page.evaluate(item=>{const p=JSON.parse(localStorage.getItem('hq.settings')!);p.quickBoard={tiles:[item],pages:[]};localStorage.setItem('hq.settings',JSON.stringify(p))},item)
 await page.reload()
 const panel=await actions(page)
 await panel.getByRole('button',{name:'Review routine',exact:true}).click()
 expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
 await page.getByRole('button',{name:'Run routine'}).click()
 await expect(panel).toContainText('Stopped at step 2')
 await expect(panel).toContainText('Submitted to @jasper')
 expect(server.calls.filter(c=>c.method==='prompt.submit').map(c=>c.params.text)).toEqual(['Give me an outline'])
})
test.describe('Local Tasks',()=>{
 test.use({withAgent:true,withTasks:true})
 test.skip(!hasTasks,'Requires the local Hermes Tasks add-on')
 test('a live task card and the shared task list agree',async({hq:{page}})=>{
  await jasper(page)
  const panel=await actions(page)
  await panel.getByRole('button',{name:'Add action'}).click()
  await page.getByRole('dialog').getByRole('button',{name:'Tasks',exact:true}).click()
  await page.getByRole('button',{name:'Save action'}).click()
  await panel.getByRole('textbox',{name:'Task title'}).fill('Confirm the finish')
  await panel.getByRole('button',{name:'Add task',exact:true}).click()
  await expect(panel.getByRole('textbox',{name:'Task title'})).toHaveValue('')
  await panel.getByRole('button',{name:/Open Tasks/}).click()
  await expect(page.getByRole('main',{name:'Tasks'})).toContainText('Confirm the finish')
 })
})
