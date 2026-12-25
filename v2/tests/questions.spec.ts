import { expect, test, jasper } from './support/fixture'

const sid = 'jasper-main'
test('approval changes are reviewed before any decision and an expired request cannot be answered', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const card = page.getByRole('group', { name: 'Hermes request' })
  const approval = {
    prompt_id: 'same',
    description: 'Read the agenda?',
    command: 'Read agenda.txt',
    choices: ['once', 'deny'],
  }
  server.send('jasper', sid, 'approval.request', approval)
  await expect(card).toContainText('Read agenda.txt')
  server.pendingQuestions.get(sid)!.command = 'Read changed.txt'
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(card).toContainText('Read changed.txt')
  expect(server.calls.some((c) => c.method === 'approval.respond')).toBe(false)
  server.send('jasper', sid, 'approval.request', {
    ...approval,
    command: 'Read changed.txt',
    timeout_s: 0.25,
  })
  await expect(card).toContainText('This request expired')
  await expect(card.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
  await card.getByRole('button', { name: 'Refresh chat' }).click()
  await expect(card).toContainText('This request expired')
  server.send('jasper', sid, 'approval.settled', { prompt_id: 'same' })
  await expect(card).toHaveCount(0)
  expect(server.calls.some((c) => c.method === 'approval.respond')).toBe(false)
})

test('a clarification draft and selected answers follow the same pending question across reconnects only', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const prompt = {
    prompt_id: 'colors',
    reason: 'These colors will appear on the cover.',
    multi_select: true,
    question: 'Choose colors',
    choices: ['Blue', 'Amber'],
  }
  server.send('jasper', sid, 'clarify.request', prompt)
  const card = page.getByRole('group', { name: 'Hermes request' })
  const answer = card.getByRole('textbox', { name: 'Your answer' })
  await card.getByRole('button', { name: 'Blue' }).click()
  await answer.fill('Temporary lilac')
  await page.getByTitle('Atlas', { exact: true }).click()
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(answer).toHaveValue('Temporary lilac')
  server.sockets.get('jasper')!.terminate()
  await expect(card).toContainText('Reconnect')
  await expect(answer).toHaveValue('Temporary lilac')
  await expect(card.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true')
  server.send('jasper', sid, 'clarify.request', { ...prompt, question: 'Choose background colors' })
  await expect(answer).toHaveValue('')
  await expect(card.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Temporary lilac')
  expect(server.calls.some((c) => c.method === 'clarify.respond')).toBe(false)
})

test('a network denial carries its optional reason only on the reviewed server request', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const socket = server.sockets.get('jasper')!
  const answers: unknown[] = []
  socket.on('message', (data) => {
    const frame = JSON.parse(data.toString())
    if (frame.id === 'access-52' && frame.result) answers.push(frame.result)
  })
  socket.send(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 'access-52',
      method: 'approval',
      params: {
        session_id: sid,
        request_id: 'site-52',
        kind: 'network',
        host: 'studio.example',
        description: 'Allow network access?',
        choices: ['once', 'deny'],
      },
    }),
  )
  const card = page.getByRole('group', { name: 'Hermes request' })
  await expect(card).toContainText('studio.example')
  await card.getByRole('textbox', { name: 'Reason for denying' }).fill('Use the local sample.')
  await card.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect.poll(() => answers).toEqual([{ choice: 'deny', reason: 'Use the local sample.' }])
})

test.describe('Durable requests',()=>{
  test.use({withAgent:true})
test('replayed answers stay locked through minimize and per-question submission',async({hq:{page,server,resize}})=>{
  await jasper(page)
  await resize(520,500)
  const socket=server.sockets.get('jasper')!
  socket.send(JSON.stringify({jsonrpc:'2.0',id:'batch',method:'clarify',params:{
    session_id:sid,reason:'The studio needs the final details for the review.',answers:{first:'Monday'},questions:[
      {qid:'first',question:'Day?'},
      {qid:'second',question:'Color?',choices:['Blue (Recommended)','Green']},
      {qid:'third',question:'Place?'},
    ]
  }}))
  const card=page.getByRole('group',{name:'Hermes request'})
  await expect(card).toContainText('Monday · Saved')
  await expect(card.getByRole('textbox',{name:'Day?'})).toHaveCount(0)
  await card.getByRole('button',{name:/Blue/}).click()
  await card.getByRole('button',{name:'Minimize request'}).click()
  await page.getByRole('button',{name:'Answer request'}).click()
  await expect(card.getByRole('button',{name:/Blue/})).toHaveAttribute('aria-pressed','true')
  await card.getByRole('button',{name:'Save answer'}).first().click()
  await expect(card).toContainText('Blue · Saved')
  await card.getByRole('button',{name:'Skip question'}).click()
  await expect(card).toHaveCount(0)
  expect(server.calls.filter(c=>c.method==='clarify.lock').map(c=>c.params)).toMatchObject([
    {request_id:'batch',question_id:'second',answer:'Blue'},
    {request_id:'batch',question_id:'third',answer:null}
  ])
  await page.getByText('Answered',{exact:true}).click()
  await expect(page.locator('.chat-update').filter({hasText:'Monday'})).toContainText('Skipped')
  await page.reload()
  await expect(page.locator('.chat-update').filter({hasText:'Monday'})).toHaveCount(1)
})
test('dismissing several questions asks first once something is answered', async ({ hq: { page, server } }, info) => {
  await jasper(page)
  server.sockets.get('jasper')!.send(JSON.stringify({ jsonrpc: '2.0', id: 'trip', method: 'clarify', params: { session_id: sid,
    reason: 'The studio needs both details.', questions: [
      { qid: 'day', question: 'Day?' }, { qid: 'color', question: 'Color?', choices: ['Blue', 'Green'] }] } }))
  const card = page.getByRole('group', { name: 'Hermes request' })
  await card.getByRole('button', { name: 'Blue' }).click()
  await card.getByRole('button', { name: 'Dismiss', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Dismiss All Questions?' })
  await expect(confirm).toContainText('Unsent answers will be discarded. Saved answers will stay in place.')
  await page.screenshot({ path: info.outputPath('dismiss-questions.png'), scale: 'css' })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(card.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'true')
  expect(server.calls.some((c) => c.method === 'clarify.respond')).toBe(false)
  await card.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await confirm.getByRole('button', { name: 'Dismiss', exact: true }).click()
  await expect(card).toHaveCount(0)
})
})
test('one-time codes and declined vault logins never enter ordinary chat or offline storage', async ({hq:{page,server}})=>{
  await jasper(page)
  const socket=server.sockets.get('jasper')!
  const responses:unknown[]=[]
  socket.on('message',data=>{
    const frame=JSON.parse(data.toString())
    if(frame.result && ['otp','login'].includes(frame.id))responses.push(frame.result)
  })
  socket.send(JSON.stringify({jsonrpc:'2.0',id:'otp',method:'vault.code',params:{session_id:sid,site:'studio.example',hint:'Check your device'}}))
  const card=page.getByRole('group',{name:'Hermes request'})
  const code=card.getByLabel('Verification code',{exact:true})
  await expect(code).toHaveAttribute('type','password')
  await code.fill('123987')
  await card.getByRole('button',{name:'Submit'}).click()
  await expect.poll(()=>responses).toEqual([{value:'123987'}])
  socket.send(JSON.stringify({jsonrpc:'2.0',id:'login',method:'vault.save_login',params:{session_id:sid,site:'studio.example',origin:'https://studio.example'}}))
  await card.getByLabel('Login name').fill('fictional-user')
  await card.getByLabel('Secure response').fill('fictional-secret')
  await card.getByRole('button',{name:'Cancel'}).click()
  await expect.poll(()=>responses).toEqual([{value:'123987'},{value:''}])
  await expect(card).toHaveCount(0)
  expect(await page.evaluate(async()=>JSON.stringify([document.body.innerText,localStorage,await window.hq.call('recentChats',undefined)]))).not.toMatch(/123987|fictional-(secret|user)/)
})

test('chat context stays visible before a short question without interrupting typing', async ({hq:{page,server,resize}}, info) => {
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep writing')
  const text = 'Express arrives Friday. Standard costs less and arrives Monday.'
  server.send('jasper', sid, 'message.start', {})
  server.send('jasper', sid, 'message.interim', {text})
  server.send('jasper', sid, 'tool.start', {
    tool_id:'bare', name:'clarify', args:{question:'Which one?', choices:['A','B']},
  })
  server.send('jasper', sid, 'clarify.request', {
    prompt_id:'missing', question:'Which one?', choices:['A','B'], context:'Internal note', command:'Do not show',
  })
  const review = page.getByRole('button', {name:'Review question'})
  await expect(review).toBeVisible()
  const prose = page.getByText(text, {exact:true})
  for (const [width,height] of [[1440,900],[520,500]]) {
    await resize(width,height)
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      await expect(prose).toBeInViewport({ratio:1})
      await expect(review).toBeInViewport({ratio:1})
      expect((await prose.boundingBox())!.y).toBeLessThan((await review.boundingBox())!.y)
      await page.screenshot({path:info.outputPath('before-question-'+colorScheme+'-'+width+'.png'),scale:'css'})
    }
  }
  await expect(page.getByText('Which one?', {exact:true})).toHaveCount(0)
  await expect(page.locator('.prompt')).not.toContainText(/Which one|Internal note|Do not show|Friday/)
  await expect(composer).toBeFocused()
  await review.press('Enter')
  const card = page.getByRole('group', {name:'Hermes request'})
  await expect(card).toContainText('Check the chat above for context.')
  await expect(card).not.toContainText(text)
  await expect(prose).toHaveCount(1)
  await card.getByLabel('Your answer').fill('Maybe')
  await expect(card.getByText('Ask for context')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(review).toBeFocused()
  await review.press('Enter')
  await expect(card.getByLabel('Your answer')).toHaveValue('Maybe')
  await card.getByLabel('Your answer').fill('')
  await card.getByText('Ask for context').press('Enter')
  await expect(card).toHaveCount(0)
  expect(server.calls.filter(c=>c.method==='clarify.respond').map(c=>c.params.answer))
    .toEqual(['Please explain the context and options in chat first before asking me to choose.'])
  await expect(composer).toHaveValue('Keep writing')
})

test('the explanation precedes the decision and a new reason clears the old choice', async ({hq:{page,server,resize}}, info) => {
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep my draft')
  const question = {prompt_id:'studio', question:'Which finish?', choices:['Walnut (Recommended)', 'Ash']}
  server.send('jasper',sid,'clarify.request',{...question, reason:'For the studio shelves, walnut matches the desk. Ash costs less.'})
  const card = page.getByRole('group',{name:'Hermes request'})
  await expect(card.locator('.question-context')).toContainText('studio shelves')
  await expect(composer).toBeFocused()
  for (const [width,height] of [[1440,900],[520,500]]) {
    await resize(width,height)
    for (const colorScheme of ['light','dark'] as const) {
      await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
      await expect(card.locator('.question-context')).toBeInViewport()
      expect(await card.evaluate(el=>el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({path: info.outputPath('question-'+colorScheme+'-'+width+'.png'),scale:'css'})
    }
  }
  const pick = card.getByRole('button',{name:/Walnut/})
  await pick.press('Enter')
  await expect(pick).toHaveAttribute('aria-pressed','true')
  server.send('jasper',sid,'clarify.request',{...question, reason:'For the table, ash is available today. Walnut takes a week.'})
  await expect(pick).toHaveAttribute('aria-pressed','false')
  await expect(card.getByRole('button',{name:'Submit'})).toBeDisabled()
  await expect(composer).toHaveValue('Keep my draft')
})

test.describe('Hermes with batch clarification', () => {
  test.use({clarifyBatch:true})
  test('a chat submission opts in and a tool explanation stays with its own question', async ({hq:{page,server}}) => {
    await jasper(page)
    const composer = page.locator('#composer')
    await composer.fill('Please hold a studio review')
    await composer.press('Enter')
    await expect.poll(() => server.calls.find(c => c.method === 'prompt.submit')?.params.clarify_batch).toBe(true)
    const socket = server.sockets.get('jasper')!
    const replies:unknown[] = []
    socket.on('message', data => {
      const frame = JSON.parse(data.toString())
      if (frame.id === 'live-batch' && frame.result) replies.push(frame.result)
    })
    const questions = [{qid:'q0', question:'Which day?', choices:['Friday (Recommended)','Tuesday']}]
    const context = 'Only Friday leaves time for a rehearsal. Tuesday is the last day to book.'
    server.send('jasper',sid,'tool.start',{tool_id:'days',name:'clarify',args:{context,questions}})
    socket.send(JSON.stringify({jsonrpc:'2.0',id:'live-batch',method:'clarify',params:{session_id:sid,questions}}))
    const card = page.getByRole('group',{name:'Hermes request'})
    await expect(card.locator('.question-context')).toHaveText(context)
    await expect(card.getByRole('heading')).toHaveText('Which day?')
    await card.getByRole('button',{name:/Friday/}).press('Enter')
    expect(replies).toEqual([])
    await card.getByRole('button',{name:'Submit'}).press('Enter')
    await expect.poll(() => replies).toEqual([{answers:{q0:'Friday'}}])
    await expect(card).toHaveCount(0)
  })
})

test('a replacement approval only shows the decisions the gateway still offers', async ({ hq: { page, server } }) => {
  await jasper(page)
  const card = page.getByRole('group', { name: 'Hermes request' })
  const prompt = { prompt_id: 'request', command: 'git status' }
  server.send('jasper', sid, 'approval.request', { ...prompt, choices: ['once', 'deny'] })
  await expect(card.getByRole('button', { name: 'Allow once' })).toBeEnabled()
  server.send('jasper', sid, 'approval.request', { ...prompt, choices: ['deny'] })
  await expect(card.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Deny' })).toBeEnabled()
  server.send('jasper', sid, 'approval.request', { ...prompt, choices: [] })
  await expect(card).toContainText('No decisions are available')
  await expect(card.getByRole('button', { name: 'Deny' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
  expect(server.calls.some(c => c.method === 'approval.respond')).toBe(false)
})
