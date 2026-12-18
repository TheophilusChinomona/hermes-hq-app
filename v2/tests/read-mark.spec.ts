import {test,expect,jasper} from './support/fixture'
import {services} from './support/services'
test.use({withAgent:true})
test('a deliberately shared Bot read and unread use the selected profile and preserve the composer',async({hq:{page,server,resize}})=>{
 await resize(1300,840)
 const activity=Math.floor(Date.now()/1000)-7300
 let mark=activity
 const calls=services(server,({profile,path,method,body})=>{
  if(profile!=='jasper'||path!=='/api/sessions/jasper-main')return 404
  if(method==='PATCH'){mark=body.unread?0:activity;return {ok:true,session_id:'jasper-main'}}
  return {id:'jasper-main',profile,last_read_at:mark,last_active:activity,runtime_revision:4,runtime_generation:1}
 })
 await jasper(page)
 const prompt=page.locator('#composer')
 await prompt.fill('Private unsent notes')
 expect(calls.filter(c=>c.path.startsWith('/api/sessions/'))).toHaveLength(0)
 await page.getByRole('button',{name:'Settings',exact:true}).click()
 const panel=page.getByRole('dialog',{name:'Settings',exact:true})
 await panel.getByRole('button',{name:'Backup & recovery'}).click()
 await panel.getByRole('switch',{name:/Session order/}).click()
 await panel.getByRole('button',{name:'Enable sync'}).click()
 await expect.poll(()=>calls.some(c=>c.path==='/api/sessions/jasper-main')).toBe(true)
 await page.keyboard.press('Escape')
 const bot=page.getByTitle('Jasper',{exact:true})
 const choose=async(name:string)=>{
  await bot.click({button:'right'})
  await page.getByRole('menuitem',{name,exact:true}).press('Enter')
 }
 await choose('Mark as unread')
 await expect.poll(()=>mark).toBe(0)
 await choose('Mark as read')
 await expect.poll(()=>mark).toBe(activity)
 expect(calls.filter(c=>c.method==='PATCH').map(c=>[c.profile,c.body.unread])).toEqual([['jasper',true],['jasper',false]])
 await expect(prompt).toHaveValue('Private unsent notes')
})
