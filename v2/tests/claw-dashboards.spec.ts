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
    <h1>Live print count</h1><p id="value">Connecting</p><p id="state"></p><p id="isolation"></p>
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
    </script></body></html>`)
  })
  try {
    let markdown = 'One order'
    const normal = studio.methods['sessions.list']
    Object.assign(studio.methods, {
      'sessions.list': (q: Record<string, unknown>) =>
        q.hasBoard
          ? { sessions: [{ key: sid, label: 'Orders', hasBoard: true, agentId: 'main' }] }
          : normal(q),
      'board.get': () => ({
        sessionKey: sid,
        revision: 2,
        tabs: [{ tabId: 'main', title: 'Today' }],
        widgets: [
          {
            name: 'press',
            title: 'Current job',
            tabId: 'main',
            grantState: 'granted',
            revision: 4,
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
    const { click, item, apply, open } = toolbox(page)
    await open('OpenClaw Dashboards')
    await item('Orders').click()
    await item('Paper usage').click()
    const chart = page.getByRole('slider', { name: 'Printed sheets' })
    await chart.press('ArrowRight')
    await expect(chart).toHaveAttribute('aria-valuetext', /Afternoon · 37/)
    await expect(page.getByRole('cell', { name: 'Thin' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('report.png') })
    await click('Orders')
    const opened = hq.app.waitForEvent('window')
    await apply('Open widget')
    const win = await opened
    const inner = win.frameLocator('iframe')
    await expect(inner.getByText(/155/)).toBeVisible()
    await expect(inner.getByText('Blocked')).toBeVisible()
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
    await click('Task progress')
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
