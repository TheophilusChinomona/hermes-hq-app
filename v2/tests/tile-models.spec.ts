import {expect,test,jasper,Fixture} from './support/fixture'
import {base,installStudio} from './support/studio'
import type {ElectronApplication,Page} from '@playwright/test'

type Job={id:string;profile:string;model:string;provider:string;fallback_providers:null|{provider:string;model:string}[]}
type Demo=typeof globalThis&{studioAttempts:number;testJobs:Job[]}

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const read=(app:ElectronApplication)=>app.evaluate(()=>(globalThis as Demo).testJobs)
async function install(app:ElectronApplication,studio:Fixture){
  await installStudio(app,studio)
  const jobs=studio.jobs.get('jasper')!
  studio.jobs.set('atlas',[{...jobs[0]}])
  const pin=(id:string,profile:string,jobId='studio-0')=>({id,profile,jobId,title:id,kind:'file',value:'/Studio/'+id+'.html',
    sessionId:profile+'-main',sessionTitle:'Calendar',label:id+'.html',pinnedAt:1})
  const pins=[pin('Calendar','jasper'),pin('Week','jasper'),pin('Agenda','atlas'),pin('Supplies','jasper','studio-1')]
  studio.profiles[0].ui_meta['hermes-hq-sync.pins']={v:1,at:31,data:{pins,pages:[{id:'main',name:'Main'}]}}
  await app.evaluate(({},base)=>{
    const state=globalThis as Demo
    state.studioAttempts=1
    state.testJobs=['jasper','atlas','jasper'].map((profile,i)=>({
      profile,id:i===2?'studio-1':'studio-0',model:i===2?'manual':'',provider:i===2?'fixture':'',
      name:'Review',schedule:{expr:'0 * * * *'},prompt:'Review ',deliver:'local',fallback_providers:null,
    }))
    const next=globalThis.fetch
    globalThis.fetch=async(input,init)=>{
      const url=new URL(input instanceof Request?input.url:input)
      if(url.origin===base&&url.pathname.startsWith('/api/cron/jobs')){
        if(new Headers(init?.headers).get('authorization')!=='Bearer fixture-access')return new Response(null,{status:401})
        const own=state.testJobs.filter(j=>j.profile===url.searchParams.get('profile'))
        if(init?.method==='GET'&&url.pathname==='/api/cron/jobs')return Response.json(own)
        const job=own.find(j=>url.pathname==='/api/cron/jobs/'+j.id)
        if(init?.method==='PUT'&&job){
          const {updates}=JSON.parse(String(init.body))
          if(Object.keys(updates).some(k=>!['provider','model','fallback_providers'].includes(k)))throw Error('Unexpected field')
          Object.assign(job,updates)
          return Response.json(job)
        }
        return new Response(null,{status:404})
      }
      return next(input,init)
    }
  },base)
}

test('Tile Model applies once per job on two Bots, keeps manual settings and respects the tile override after relaunch',async({hq:{app,page}})=>{
  test.setTimeout(180000)
  const studio=new Fixture()
  try{
    await install(app,studio)
    await jasper(page)
    await page.evaluate(address=>window.hq.call('gatewayAdd',{address,name:'Studio'}),base)
    await expect.poll(()=>app.windows().length).toBe(2)
    let remote=app.windows().find(w=>w!==page)!
    await jasper(remote)
    const settings=async()=>{
      await button(remote,'Search').click()
      const search=remote.getByRole('dialog',{name:'Search'}).getByRole('combobox')
      await search.fill('Tile Model')
      await search.press('Enter')
      await expect(remote.locator('.agent-top h2')).toHaveText('Tile Model')
    }
    await settings()
    const panel=remote.getByRole('dialog',{name:'Settings',exact:true})
    await expect(panel).toContainText('3 active')
    await panel.getByLabel('Default model',{exact:true}).selectOption({label:'studio · fixture'})
    await panel.getByLabel('Fallback model',{exact:true}).selectOption({label:'draft · fixture'})
    await button(remote,'Review model changes').click()
    await expect(panel).toContainText('Keep manual model · manual')
    expect((await read(app)).map(j=>j.model)).toEqual(['','','manual'])
    await button(remote,'Apply to 2 jobs').click()
    await expect(panel).toContainText('2 jobs updated')
    expect((await read(app)).map(j=>[j.model,j.fallback_providers?.[0].model])).toEqual([['studio','draft'],['studio','draft'],['manual',undefined]])
    await button(remote,'Manage all tile updates').click()
    await remote.getByRole('button',{name:/Pause all tile updates/}).click()
    await button(remote,'Pause updates').click()
    await expect(remote.locator('.tile-updates')).toContainText('Updates paused')
    expect(studio.jobs.get('jasper')![0].enabled).toBe(false)
    expect(studio.jobs.get('atlas')![0].enabled).toBe(false)
    await remote.getByRole('button',{name:/Resume all tile updates/}).click()
    await button(remote,'Resume updates').click()
    await expect(remote.locator('.tile-updates')).toContainText('Updates resumed')
    await remote.keyboard.press('Escape')
    await expect(remote.locator('.tile-updates')).toHaveCount(0)
    await expect(panel).toBeVisible()
    await expect(button(remote,'Manage all tile updates')).toBeFocused()
    await remote.keyboard.press('Escape')
    await button(remote,'More').click()
    await remote.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Tiles',exact:true}).click()
    await button(remote,'Options for Calendar').click()
    await remote.getByRole('menuitem',{name:'Manage updates'}).click()
    await button(remote,'Model').click()
    await remote.locator('.tile-models').getByLabel('Tile model',{exact:true}).selectOption({label:'review · fixture'})
    await button(remote,'Review model changes').click()
    await button(remote,'Apply to 1 job').click()
    await expect.poll(async()=>(await read(app)).map(j=>j.model)).toEqual(['review','studio','manual'])
    await expect(remote.locator('.tile-models')).toHaveCount(0)
    await remote.keyboard.press('Escape')
    const account=await remote.evaluate(()=>window.hq.call('gatewayList',undefined))
    await remote.close()
    await page.evaluate(id=>window.hq.call('gatewayUse',{id}),account.active)
    await expect.poll(()=>app.windows().length).toBe(2)
    remote=app.windows().find(w=>w!==page)!
    await jasper(remote)
    await settings()
    await remote.getByLabel('Default model',{exact:true}).selectOption({label:'Each Bot’s own'})
    await remote.getByLabel('Fallback model',{exact:true}).selectOption({label:'Each Bot’s own'})
    await button(remote,'Review model changes').click()
    await expect(remote.locator('.tile-models')).toContainText('Tile model · review')
    await button(remote,'Apply to 2 jobs').click()
    await expect(remote.locator('.tile-models')).toContainText('2 jobs updated')
    expect((await read(app)).map(j=>[j.model,j.fallback_providers])).toEqual([['review',null],['',null],['manual',null]])
  }finally{
    for(const socket of studio.gateway.clients)socket.terminate()
    studio.gateway.close()
  }
})
