import { expect, test } from './support/fixture'
import { services } from './support/services'

const draft = (body = 'Can we meet at the studio?') => ({
  role: 'tool', row_id: 772, name: 'draft_message', tool_call_id: 'review-note',
  args: { app: 'Mail', from: 'Studio', to: 'June', subject: 'Samples', body },
  text: '{"ok":true}',
})
test('reviewing an edited result sends one scoped decision, never the outstanding prompt', async ({ hq: { server, page, resize } }) => {
  const rows = server.threads.get('jasper-main')!
  rows.push(draft())
  await page.getByTitle('Jasper', { exact: true }).click()
  await resize(520,500)
  const result = page.getByRole('article', { name: 'Mail draft' })
  const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
  await prompt.fill('Keep this separate')
  const edit = result.getByRole('button',{name:'Edit draft'})
  await expect(edit).toBeEnabled()
  await edit.press('Enter')
  const input = result.getByRole('textbox', { name:'Message' })
  await expect(input).toBeFocused()
  await input.press('Escape')
  await expect(edit).toBeFocused()
  await edit.press('Space')
  await expect(input).toHaveValue(draft().args.body)
  await input.fill('Lunch at noon?')
  for(const colorScheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme, reducedMotion:'reduce'})
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await result.scrollIntoViewIfNeeded()
    expect(await result.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await result.screenshot({path:'test-results/result-draft-' + colorScheme + '.png', scale:'css'})
  }
  const calls = () => server.calls.filter(c=>c.method==='prompt.submit')
  expect(calls()).toHaveLength(0)
  await result.getByRole('button',{name:'Send', exact:true}).press('Enter')
  await expect(result.locator('.result-receipt')).toHaveText('Send it with my edits')
  await expect(prompt).toHaveValue('Keep this separate')
  expect(calls()).toHaveLength(1)
  const [decision]=calls()
  expect(decision.profile).toBe('jasper')
  expect(decision.params.session_id).toBe('jasper-main')
  expect(decision.params.input_id).toMatch(/^card-[0-9a-f]{32}$/)
  expect(decision.params.text).toMatch(/^\[Hermes HQ draft d-[0-9a-f]{8}: send\]\nI edited it\. Send this to June \(Mail\) from Studio exactly as written:\nSubject: Samples\n\nLunch at noon\?$/)
  await expect(page.locator('.message.user').last()).toContainText('Send it with my edits')
  await page.reload()
  await expect(result.locator('.result-receipt')).toHaveText('Send it with my edits')
  await expect(result.getByRole('button',{name:'Edit draft'})).toHaveCount(0)
  await expect(page.locator('.message.user').last()).not.toContainText('[Hermes HQ')
})

test('a changed, expired or previously answered result cannot be submitted', async ({ hq:{ server, page } }) => {
  const rows=server.threads.get('jasper-main')!
  const expired = { ...draft(), row_id:771, tool_call_id:'expired',args:{...draft().args, expires_at:1700000000} }
  rows.push(expired,draft())
  await page.getByTitle('Jasper',{exact:true}).click()
  const cards=page.getByRole('article',{name:'Mail draft'})
  await expect(cards.first().locator('.result-receipt')).toHaveText('Expired')
  const card=cards.last()
  await card.getByRole('button',{name:'Edit draft'}).click()
  rows[rows.length-1]=draft('A different request')
  await card.getByRole('button',{name:'Send',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('changed')
  rows[rows.length-1]=draft()
  rows.push({role:'user',row_id:773,text:'Something else'},{role:'assistant',row_id:774,text:'Yes'},{role:'user',row_id:775,text:'On to the next topic'})
  await card.getByRole('button',{name:'Send',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('expired')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('a refused choice retains its editor for retry with the same admission ID', async ({ hq:{ server, page } }) => {
  server.threads.get('jasper-main')!.push({
    ...draft(),name:'ask_to_act',args:{question:'Which time?', choices:['Early','Late']},
  })
  await page.getByTitle('Jasper',{exact:true}).click()
  const question=page.locator('.result-card.ask')
  await question.getByRole('button',{name:'Something else…'}).click()
  const input=question.getByRole('textbox')
  await input.fill('Around noon')
  await page.locator('#composer').pressSequentially('ab')
  const before=server.calls.length
  server.send('jasper','jasper-main','session.replay_gap',{})
  await expect.poll(()=>server.calls.slice(before).some(c=>c.method==='session.transcript')).toBe(true)
  await expect(input).toHaveValue('Around noon')
  const send=question.getByRole('button',{name:'Send answer'})
  server.failNext=true
  await send.click()
  await expect(question.getByRole('alert')).toContainText('try again')
  await expect(input).toHaveValue('Around noon')
  await send.click()
  await expect(question.locator('.result-receipt')).toHaveText('Around noon')
  const sent=server.calls.filter(c=>c.method==='prompt.submit')
  expect(sent).toHaveLength(2)
  expect(sent[1].params.input_id).toBe(sent[0].params.input_id)
})

test('copies stay visible and a recipient change invalidates the draft before submission', async ({ hq: { server, page, resize } },info) => {
  const row={...draft(),args:{...draft().args,cc:['Milo','Dana'],bcc:'Lee',thread:[{from:'June',text:'Looking forward to it.'}]}}
  server.threads.get('jasper-main')!.push(row)
  await page.getByTitle('Jasper',{exact:true}).click()
  await resize(520,500)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  const card=page.locator('.result-card.draft')
  await expect(card).toContainText('Cc: Milo, Dana')
  await expect(card).toContainText('Bcc: Lee')
  await card.getByText('Show conversation (1)').press('Enter')
  await expect(card.getByText('Looking forward to it.')).toBeVisible()
  await card.getByRole('button',{name:'Edit draft'}).press('Enter')
  await card.screenshot({path:info.outputPath('copies.png')})
  row.args.bcc='Another'
  await card.getByRole('button',{name:'Send',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('a prepared choice waits for review of the complete recipient and edited message', async ({ hq: { server, page } }) => {
  server.threads.get('jasper-main')!.push({
    ...draft(),name:'ask_to_act',args:{question:'Which time?', choices:['Early','Late'], app:'Mail',
      reply_to:{to:'June',cc:'Ivy',from:'Studio',subject:'Samples'},replies:['Meet at noon.','Meet in the evening.']},
  })
  await page.getByTitle('Jasper',{exact:true}).click()
  const card=page.locator('.result-card.ask')
  await card.getByRole('button',{name:'Early'}).click()
  await expect(card).toContainText('To June · From Studio · Cc: Ivy · Subject: Samples')
  await expect(card.getByRole('textbox')).toHaveValue('Meet at noon.')
  await card.getByRole('textbox').fill('Meet at 11.')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  await card.getByRole('button',{name:'Send reply'}).click()
  await expect(card.locator('.result-receipt')).toHaveText('Early.')
  expect(server.calls.filter(c=>c.method==='prompt.submit').map(c=>c.params.text)).toEqual([
    expect.stringContaining('I edited it. Early. Send this to June (Mail) from Studio exactly as written:\nCc: Ivy\nSubject: Samples\n\nMeet at 11.')
  ])
})

test('a Slack alert presents the same workspace, thread and destination that the reply uses', async ({hq:{page,server,resize}},info)=>{
  server.threads.get('jasper-main')!.push({
    ...draft(),name:'notify_message',args:{app:'Slack',from:'June',workspace:'Studio',where:'#design',body:'Review today?',
      thread_id:'t-001',thread:[{from:'Dana',when:'11:00',text:'Ready now.'}]},
  })
  await page.getByTitle('Jasper',{exact:true}).click()
  await resize(520,500)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  const card=page.locator('.result-card.alert')
  await card.getByText('Show conversation (1)').click()
  await expect(card.getByText('Ready now.')).toBeVisible()
  await card.getByRole('button',{name:'Reply',exact:true}).press('Enter')
  await expect(card).toContainText('#design on Slack, account Studio, thread t-001')
  await card.getByRole('textbox').fill('I can review at 2.')
  await card.screenshot({path:info.outputPath('alert.png')})
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  await card.getByRole('button',{name:'Send reply'}).click()
  await expect(card.locator('.result-receipt')).toBeVisible()
  expect(server.calls.filter(c=>c.method==='prompt.submit').map(c=>c.params.text)).toEqual([
    expect.stringContaining('I can review at 2.\n(Replying to #design on Slack, account Studio, thread t-001 — send this reply exactly as written.)')
  ])
})

test('v1 wrapped drafts and restored choices stay in chat until explicitly sent', async ({hq:{server,page,resize}}) => {
  const rows=server.threads.get('jasper-main')!
  rows.push(
    {...draft(),name:'tool_call',args:{calls:[{name:'draft_message',arguments:JSON.stringify(draft().args)}]}},
    {role:'tool',name:'clarify',row_id:773,tool_call_id:'proof-finish',args:{},text:JSON.stringify({responses:[
      {question:'Print more?',user_response:false,status:'answered'},
      {question:'Which finish?',status:'unanswered',choices_offered:['Matte','Gloss']},
    ]})},
  )
  await page.getByTitle('Jasper',{exact:true}).click()
  await resize(520,500)
  const question=page.locator('.result-card.clarify')
  await expect(question).toContainText('false')
  await question.getByRole('button',{name:'Answer question'}).press('Enter')
  await question.getByRole('button',{name:'Gloss'}).press('Space')
  await expect(question.getByRole('textbox')).toHaveValue('Gloss')
  expect(await question.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
  // Leave enough vertical room for the full card between the fixed chat header and composer.
  await resize(520,760)
  for(const colorScheme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme,reducedMotion:'reduce',contrast:'more'})
    await expect(page.locator('html')).toHaveAttribute('data-theme',colorScheme)
    expect(await question.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
    await question.screenshot({path:'test-results/legacy-choices-'+colorScheme+'.png',scale:'css'})
  }
  await question.getByRole('textbox').press('Escape')
  await expect(question.getByRole('button',{name:'Answer question'})).toBeFocused()
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  const card=page.locator('.result-card.draft')
  await card.getByRole('button',{name:'Edit draft'}).click()
  await card.getByRole('button',{name:'Send',exact:true}).click()
  await expect(card.locator('.result-receipt')).toBeVisible()
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(1)
  await page.reload()
  await expect(card.locator('.result-receipt')).toBeVisible()
})

test('opening a chat announces supported v1 tools once and a later opt-out cancels review',async ({hq:{server,page}})=>{
  const push='/api/plugins/hermes-hq-push'
  let draftCards=true
  const requests=services(server,({path,method})=>{
    if(path===push+'/status')return {draftCards,actCards:true,alertCards:true,shoppingCards:true,travelCards:true}
    if(method==='PUT' && path.startsWith(push+'/'))return {ok:true}
    return 404
  })
  server.threads.get('jasper-main')!.push(draft())
  await page.getByTitle('Jasper',{exact:true}).click()
  // The Bot that was open at launch announces its own cards, sometimes only now.
  const puts=()=>requests.filter(r=>r.method==='PUT'&&r.profile==='jasper')
  await expect.poll(()=>puts().map(r=>r.path).sort()).toEqual(
    ['alerts','asks','drafts','shopping','travel'].map(f=>push+'/'+f+'/cards'))
  expect(puts().every(r=>!Object.keys(r.body).length)).toBe(true)
  const card=page.locator('.result-card.draft')
  await card.getByRole('button',{name:'Edit draft'}).click()
  draftCards=false
  await card.getByRole('button',{name:'Send',exact:true}).click()
  await expect(card.getByRole('alert')).toContainText('no longer available')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  expect(puts()).toHaveLength(5)
})

test.describe('v1 mixed tool group', () => {
  test.use({withAgent:true})
  test('all eight cards survive a reload in the same reply without submitting a choice', async ({hq:{server,page,resize}}) => {
    const proactive='/api/plugins/hermes-hq-proactive'
    const calls=services(server,({path})=>{
      if(path===proactive+'/status')return {version:'0.8.0-beta.3',deckCards:true}
      if(path===proactive+'/cards')return {ok:true}
      if(path===proactive+'/tasks/states')return {states:{}}
      return 404
    })
    const rows=server.threads.get('jasper-main')!
    const add=(name:string,args:object,result:object)=>{
      rows.push({role:'tool',row_id:900+rows.length,tool_call_id:name,name,args,
        timestamp:Math.floor(Date.now()/1000),text:JSON.stringify(result)})
    }
    const url='https://shop.example.test/'
    add('show_products',{products:[{title:'Notebook',store:'Studio',price:25,stock:'out',url}]},{products:'shown'})
    add('show_flights',{flights:[{airline:'Demo Air',from:'ELM',to:'OAK',depart_time:'08:15',price:245,url}]},{flights:'shown'})
    add('show_hotels',{hotels:[{name:'Studio Inn',price_per_night:289,total_price:960,url}]},{hotels:'shown'})
    add('proactive_task_deck',{tasks:[{title:'Check swatches',pitch:'Compare the inks'}]},
      {ok:true,tasks:[{card_id:'pt-old',title:'Check swatches'}]})
    add('notify_message',{app:'Slack',from:'Pia',where:'#paper',body:'Proof ready',replyable:false},{alert:'shown'})
    add('order_card',{store:'Studio',total:25,items:[{title:'Paper',price:25}]},{ok:true})
    add('draft_message',draft().args,{draft:'waiting'})
    add('ask_to_act',{question:'Bind the proof?',choices:['Yes','No'],recommended:1},{ask:'waiting'})
    await page.getByTitle('Jasper',{exact:true}).click()
    await resize(520,500)
    for(const reload of [false,true]){
      if(reload)await page.reload()
      const cards=page.locator('.chat .result-card')
      await expect(cards).toHaveCount(8)
      for(const [kind,text] of Object.entries({
        shopping:'Out of stock',flight:'08:15',hotel:'$960.00 total',proactive:'Compare the inks',
        alert:'Proof ready',order:'$25.00',draft:'Can we meet at the studio?',ask:'Recommended · No',
      })){
        const card=page.locator('.chat .result-card.'+kind)
        await expect(card).toContainText(text)
        expect(await card.evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0)
      }
      await expect(page.locator('.result-card.alert').getByRole('button',{name:'Reply'})).toHaveCount(0)
      await expect(page.locator('.result-card.shopping').getByRole('button',{name:'Buy'})).toHaveCount(0)
    }
    expect(calls.filter(c=>c.method==='PUT' && c.path===proactive+'/cards' && c.profile==='jasper')).toHaveLength(1)
    expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
  })
})

test('read-only Slack drafts stay editable and card repair leaves the prompt untouched', async ({hq:{server,page,resize}}) => {
  const root = '/api/plugins/hermes-hq-push'
  let working = false, shown = false
  const requests = services(server, ({path,method}) => {
    if (path === root + '/status') return {ok:true, draftCards:true, draftCardsShown:shown, actCards:false}
    if (path === root + '/drafts/cards' && method === 'PUT') return {ok:shown=working}
    return 404
  })
  server.threads.get('jasper-main')!.push({...draft(), args:{app:'Slack (Studio)', to:'#design',
    delivery:'read_only', file_name:'Launch checklist.pdf', body:'Please review the screens by 3 PM.'}})
  await page.getByTitle('Jasper',{exact:true}).click()
  await resize(720,850)
  const card = page.locator('.result-card.draft')
  await expect(card).toContainText('Slack is read-only')
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({path:'test-results/slack-draft.png'})
  await expect(card).toContainText('Launch checklist.pdf')
  await expect(card.getByRole('button',{name:'Send',exact:true})).toHaveCount(0)
  await card.getByRole('button',{name:'Edit and share…'}).click()
  await card.getByRole('textbox').fill('Review the screens by 4 PM.')
  await card.getByRole('button',{name:'Keep draft'}).click()
  await card.getByRole('button',{name:'Edit and share…'}).click()
  await expect(card.getByRole('textbox')).toHaveValue('Review the screens by 4 PM.')
  const prompt = page.getByRole('textbox',{name:'Prompt',exact:true})
  await prompt.fill('/cards')
  await prompt.press('Enter')
  const info = page.getByRole('main',{name:'Bot Info'})
  await expect(info).toContainText('Needs repair')
  const count = () => requests.filter(r => r.method === 'PUT' && r.path === root + '/drafts/cards').length
  const before = count()
  working = true
  await info.getByRole('button',{name:'Fix cards'}).click()
  await expect.poll(count).toBe(before+1)
  await expect(info).toContainText('Restored')
  await page.screenshot({path:'test-results/card-access.png'})
  await info.getByText('Prepare a draft request').click()
  await expect(prompt).toHaveValue(/draft card/)
  await expect(card).toContainText('Review the screens by 4 PM.')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})
