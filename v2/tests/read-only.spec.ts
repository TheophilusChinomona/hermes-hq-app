import {expect,test,jasper} from './support/fixture'
test('read-only mode survives reload and guards UI, IPC, RPC and shortcuts without erasing drafts',async({hq:{app,page,server}})=>{
  await jasper(page)
  await page.locator('#composer').fill('Incomplete brief')
  await page.getByRole('button',{name:'More',exact:true}).click()
  await page.getByRole('button',{name:'Gateways',exact:true}).click()
  const access=page.getByRole('switch',{name:'Read-only gateway'})
  await access.click()
  await expect(access).toHaveAttribute('aria-checked','true')
  await page.keyboard.press('Escape')
  const send=page.getByRole('button',{name:'Send message'})
  await expect(send).toBeDisabled()
  await page.reload()
  await expect(send).toBeDisabled()
  await expect(page.locator('#composer')).toHaveValue('Incomplete brief')
  await page.locator('#composer').press('Enter')
  const refusals=await page.evaluate(async()=>Promise.all([
    window.hq.call('edit',{profile:'jasper',changes:{name:'Incorrect'}}),
    window.hq.rpc('jasper','session.interrupt',{session_id:'jasper-main',execution_generation:1}),
    window.hq.call('taskListCreate',{profile:'default',name:'Changed',rev:1}),
    window.hq.call('chatCommand',{profile:'jasper',sid:'jasper-main',name:'stop',command:'/stop',reviewed:true,generation:1,revision:1}),
    window.hq.call('modelChange',{profile:'jasper',sid:'jasper-main',action:'access',command:'/yolo',reviewed:true,on:true,expected:false,generation:1,revision:1}),
    window.hq.call('referencePick',{profile:'jasper',sid:'jasper-main',choice:{kind:'diff'}}),
    window.hq.call('send',{profile:'jasper',sid:'jasper-main',files:[],text:'Must not arrive',id:'test'})
  ].map(p=>p.then(()=>false,e=>String(e).includes('Read-only gateway')))))
  expect(refusals).toEqual([true,true,true,true,true,true,true])
  expect(server.calls.filter(c=>['prompt.submit','session.interrupt','process.stop','config.set','profiles.configure'].includes(c.method))).toEqual([])
  await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>0})
  await page.locator('.composer-container').getByRole('button',{name:'Gateways'}).click()
  await access.click()
  await expect(access).toHaveAttribute('aria-checked','true')
  await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1})
  await access.click()
  await expect(access).toHaveAttribute('aria-checked','false')
  await page.keyboard.press('Escape')
  await expect(send).toBeEnabled()
  await expect(page.locator('#composer')).toHaveValue('Incomplete brief')
})
