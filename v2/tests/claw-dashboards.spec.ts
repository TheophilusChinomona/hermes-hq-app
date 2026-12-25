import { test, expect } from './support/fixture'
import { gateway, openStudio, sid } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

test('Session dashboard reports, progress edits and isolated widget bridge', async ({ hq }, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  const requests: string[] = []
  const studio = await gateway(false, false, (req, res) => {
    requests.push(req.url || '')
    res.setHeader('Content-Type', 'text/html')
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><body>
    <h1>Live print count</h1><p id="value">Connecting</p><p id="state"></p><p id="nested"></p><p id="isolation"></p>
    <script>
      const port=new MessageChannel()
      const field=document.querySelector('#value')
      const check=document.querySelector('#isolation')
      check.innerText=typeof window.hq+' '+typeof process
      try {parent.document.body;check.innerText='Leaked parent'}catch{}
      const request=(id,method,params,ticket)=>port.port1.postMessage({type:'openclaw:widget-bridge-request',id,method,params,ticket})
      port.port1.onmessage=({data})=>{
        if(data.type==='openclaw:widget-host-init'){
          if(data.ticket==='private-ticket')check.innerText='Leaked ticket'
          request(1,'data.read',{bindingId:'press'},data.ticket)
          request(2,'config.patch',{},data.ticket)
        }else if(data.id===1)field.innerText=JSON.stringify(data.result)
        else if(data.id===2)document.querySelector('#state').innerText=data.ok?'Unexpected access':'Blocked'
      }
      parent.postMessage({type:'openclaw:widget-bridge-port-offer'},'*',[port.port2])
      fetch('http://'+location.host+'/no').catch(()=>{})
      const child=document.createElement('iframe')
      child.srcdoc='<script>parent.postMessage(typeof RTCPeerConnection,"*")<\\/script>'
      addEventListener('message',e=>{if(e.source===child.contentWindow)document.querySelector('#nested').innerText='Nested '+e.data})
      document.body.append(child)
    </script></body></html>`)
  })
  try {
    let markdown = 'One order'
    let revision = 4
    const normal = studio.methods['sessions.list']
    Object.assign(studio.methods, {
      'sessions.list': (q: Record<string, unknown>) =>
        q.hasBoard
          ? { sessions: [{ key: sid, label: 'Orders', hasBoard: true, agentId: 'main' }] }
          : normal(q),
      'board.get': () => ({
        sessionKey: sid,
        revision: 2,
        tabs: [
          { tabId: 'main', title: 'Today' },
          { tabId: 'later', title: 'Later' },
        ],
        widgets: [
          {
            name: 'press',
            title: 'Current job',
            tabId: 'main',
            grantState: 'granted',
            revision,
            instanceId: 'v1',
            frameUrl: '/count?ticket=private-ticket',
            viewTicket: 'private-ticket',
          },
          {
            name: 'printed',
            title: 'Paper usage',
            tabId: 'main',
            pluginKind: 'session:report',
            props: {
              blocks: [
                {
                  type: 'chart',
                  title: 'Printed sheets',
                  style: 'line',
                  points: [
                    { label: 'Noon', value: 25 },
                    { label: 'Afternoon', value: 37 },
                    { label: 'Evening', value: 31 },
                  ],
                },
                {
                  type: 'table',
                  title: 'Pending orders',
                  columns: ['Name', 'Stock', 'Sheets'],
                  rows: [
                    ['Ink', '', '24'],
                    ['Maps', 'Thin', 10],
                  ],
                },
              ],
            },
          },
        ],
      }),
      'board.data.read': () => ({ count: 155, token: 'another-private-value' }),
      'progressCard.get': () => ({
        card: {
          sessionKey: sid,
          revision: 5,
          steps: [{ step: 'Cut paper', status: 'completed' }],
          markdown,
        },
      }),
      'progressCard.put': (params: { markdown: string }) => {
        markdown = params.markdown
        return { ok: true }
      },
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, open } = toolbox(page)
    await open('OpenClaw Dashboards')
    await item('Orders').click()
    const chart = page.getByRole('slider', { name: 'Printed sheets' })
    await chart.press('ArrowLeft')
    await expect(chart).toHaveAttribute('aria-valuetext', /Afternoon · 37/)
    await expect(page.getByRole('cell', { name: 'Thin' })).toBeVisible()
    // The report and the live widget share the page.
    const card = page.frameLocator('iframe[title="Current job"]')
    await expect(card.getByText(/155/)).toBeVisible()
    // A page the widget starts for itself has no network either.
    await expect(card.getByText('Nested undefined')).toBeVisible()
    await expect(card.getByText('undefined undefined')).toBeVisible()
    await expect(card.locator('body')).not.toContainText('another-private-value')
    expect(await page.locator('iframe').getAttribute('src')).toMatch(/^hq-plugin:\/\/claw\/[\w-]+$/)
    await page.screenshot({ path: info.outputPath('report.png') })
    // Focus view and the side panel keep the same running widget.
    const frames = () => requests.length
    await hq.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1250, 850))
    await click('Open dashboard in focus view')
    await expect(page.getByRole('dialog', { name: 'Orders' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('focus.png') })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Orders' })).toHaveCount(0)
    await click('Side panel')
    const side = page.getByRole('complementary', { name: 'Side panel' })
    await expect(side.getByText('Cut paper')).toBeVisible()
    await side.getByRole('button', { name: 'Chat', exact: true }).click()
    await expect(side.getByRole('button', { name: 'Open conversation' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('side.png') })
    await click('Side panel')
    expect(frames()).toBe(1)
    const menu = async (name: string) => {
      await click('Actions for Current job')
      await page.getByRole('menuitem', { name, exact: true }).click()
    }
    await menu('Hide widget')
    await expect(page.locator('iframe')).toHaveCount(0)
    // A new revision restarts the widget, but it stays hidden.
    revision++
    studio.event('board.changed', { sessionKey: sid })
    await expect(page.getByRole('button', { name: 'Actions for Current job' })).toHaveAttribute(
      'title',
      /Revision 5/,
    )
    await expect(page.locator('iframe')).toHaveCount(0)
    await click('Show widget')
    await expect(card.getByText(/155/)).toBeVisible()
    studio.event('board.command', { sessionKey: sid, command: { kind: 'focus_tab', tabId: 'later' } })
    await expect(page.getByText('No widgets on this tab')).toBeVisible()
    await click('Today')
    await expect(card.getByText(/155/)).toBeVisible()
    requests.length = 0
    studio.calls.length = 0
    const opened = hq.app.waitForEvent('window')
    await menu('Open widget')
    await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor()
    await click('Open widget')
    const win = await opened
    const inner = win.frameLocator('iframe')
    await expect(inner.getByText(/155/)).toBeVisible()
    await expect(inner.getByText(/^Blocked/)).toBeVisible()
    await expect(inner.getByText('undefined undefined')).toBeVisible()
    await expect(inner.locator('body')).not.toContainText('another-private-value')
    await expect(page.locator('body')).not.toContainText('private-ticket')
    expect(studio.calls.find((c) => c.method === 'board.data.read')?.params).toEqual({
      ticket: 'private-ticket',
      bindingId: 'press',
    })
    expect(requests).toEqual(['/count?ticket=private-ticket'])
    expect(studio.calls.filter((c) => c.method === 'config.patch')).toHaveLength(0)
    await win.close()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await click('Edit progress notes')
    await page.getByLabel('Markdown', { exact: true }).fill('Two orders')
    await click('Review changes')
    await click('Edit progress notes')
    await expect(page.getByText('Progress notes saved.')).toBeVisible()
    expect(studio.calls.find((c) => c.method === 'progressCard.put')?.params).toEqual({
      sessionKey: sid,
      agentId: 'main',
      expectedRevision: 5,
      markdown: 'Two orders',
      plan: [{ step: 'Cut paper', status: 'completed' }],
    })
    await expect(page.getByText('Two orders', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('task.png') })
  } finally {
    studio.close()
  }
})
