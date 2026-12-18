// Entirely fictional provider. Used by both the service and Electron tests.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import { record } from '../../src/shared/identity'

export const testPhoneKey = 'fake-example-telephone-credential'
export class PhoneFixture {
  keys = new Set([testPhoneKey])
  line = {
    id: 'line1',
    phone_number: '+12125550100',
    country_iso_alpha2: 'US',
    status: 'active',
    connection_id: 'app1',
  }
  app = {
    id: 'app1',
    active: true,
    application_name: 'Studio calls',
    webhook_event_url: 'https://voice.example.org/private-token',
    outbound: { outbound_voice_profile_id: 'out1' },
  }
  outbound = { id: 'out1', enabled: true, name: 'Studio outbound', whitelisted_destinations: ['US', 'CA'] }
  assistant = {
    id: 'asst1',
    name: 'Studio Assistant',
    model: 'example',
    enabled_features: ['telephony'],
    telephony_settings: {
      noise_suppression: 'aicoustics',
      recording_settings: { enabled: false, channels: 'dual' },
    },
  }
  balance = 50
  alive = true
  unknown = false
  denied = false
  control = 'v3:control-id'
  leg = 'private-leg'
  linked?: string
  duration = 37
  events: Record<string, unknown>[] = [
    { name: 'call.answered', occurred_at: '2026-11-21 12:36:49.554602', payload: { payload: {} } },
  ]
  messages: Record<string, unknown>[] = [
    {
      role: 'assistant',
      sent_at: '2026-11-21T12:36:52Z',
      tool_calls: ['first', 'second'].map((id) => ({
        id,
        function: {
          name: 'ask_owner',
          arguments: JSON.stringify({ question: 'Which day works?', choices: ['Monday', 'Tuesday'] }),
        },
      })),
    },
    { role: 'tool', sent_at: '2026-11-21T12:36:53Z', text: '{"http_status":200}' },
    { role: 'user', sent_at: '2026-11-21T12:36:51Z', text: '<emotion>Good afternoon.</emotion>' },
    { role: 'assistant', sent_at: '2026-11-21T12:36:50Z', text: 'Hello, I am an AI assistant.' },
  ]
  changes: { method: string; path: string; body: Record<string, unknown>; command: string | null }[] = []
  respond?: (path: string, method: string, url: URL) => Response | undefined | Promise<Response | undefined>
  count = 0
  fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const headers = new Headers(init?.headers)
    if (
      url.origin !== 'https://api.samplehost.invalid' ||
      ![...this.keys].some((key) => headers.get('authorization') === 'Bearer ' + key) ||
      init?.redirect !== 'error' ||
      init.credentials !== 'omit'
    )
      return Response.json({ error: testPhoneKey }, { status: 403 })
    const path = decodeURIComponent(url.pathname).replace(/^\/v2\//, '')
    const body = JSON.parse(String(init.body || '{}'))
    if (init.method !== 'GET')
      this.changes.push({ path, method: String(init.method), body, command: headers.get('idempotency-key') })
    if (path === 'calls') this.count++
    const response = await this.respond?.(path, String(init.method), url)
    if (response) return response
    const ok = (data: unknown) => Response.json({ data })
    switch (path) {
      case 'balance':
        return ok({ balance: String(this.balance), currency: 'USD' })
      case 'phone_numbers':
        return ok([this.line])
      case 'phone_numbers/line1':
        if (init.method === 'PATCH') this.line.connection_id = body.connection_id
        return ok(this.line)
      case 'ai/assistants':
        if (init.method === 'POST') {
          Object.assign(this.assistant, body)
          return ok(this.assistant)
        }
        return ok([this.assistant])
      case 'ai/assistants/asst1':
        if (init.method === 'POST') this.assistant.telephony_settings = body.telephony_settings
        return Response.json(this.assistant)
      case 'call_control_applications':
        if (init.method === 'POST') {
          Object.assign(this.app, body)
          return ok(this.app)
        }
        return ok([this.app])
      case 'call_control_applications/app1':
        if (init.method === 'PATCH') Object.assign(this.app, body)
        return ok(this.app)
      case 'outbound_voice_profiles':
        if (init.method === 'POST') {
          Object.assign(this.outbound, body)
          return ok(this.outbound)
        }
        return ok([this.outbound])
      case 'outbound_voice_profiles/out1':
        return ok(this.outbound)
      case 'calls':
        if (this.unknown) throw Error('connection dropped')
        if (this.denied) return Response.json({ errors: [{ title: testPhoneKey }] }, { status: 402 })
        return ok({ call_control_id: this.control, call_leg_id: this.leg })
      case 'calls/' + this.control:
        return ok({ is_alive: this.alive, ...(!this.alive ? { call_duration: this.duration } : {}) })
      case 'calls/' + this.control + '/actions/hangup':
        this.alive = false
        return ok({ result: 'ok' })
      case 'calls/' + this.control + '/actions/ai_assistant_add_messages':
        return ok({ result: 'ok' })
      case 'call_events':
        if (url.searchParams.get('filter[leg_id]') === this.leg) return ok(this.events)
        break
      case 'ai/conversations':
        if (url.searchParams.get('metadata->call_control_id') === 'eq.' + this.control)
          return ok([{ id: 'talk1', metadata: { call_control_id: this.linked ?? this.control } }])
        break
      case 'ai/conversations/talk1/messages':
        return ok(this.messages)
      case 'ai/conversations/talk1/conversations-insights':
        return ok([
          {
            status: 'completed',
            conversation_insights: [
              { result: { score: 10 } },
              { result: '["data"]' },
              { result: 'The shop has a Monday opening.' },
            ],
          },
        ])
    }
    return Response.json({ error: 'unexpected fixture request' }, { status: 404 })
  }
  async serve() {
    const server = createServer(async (req, res) => {
      const body: Buffer[] = []
      for await (const chunk of req) body.push(chunk)
      const response = await this.fetch(new URL(req.url!, 'https://api.samplehost.invalid'), {
        method: req.method,
        body: Buffer.concat(body).toString(),
        headers: {
          authorization: req.headers.authorization || '',
          'idempotency-key': String(req.headers['idempotency-key'] || ''),
        },
        redirect: 'error',
        credentials: 'omit',
      }).catch(() => undefined)
      if (!response) return void res.destroy()
      res.writeHead(response.status, { 'content-type': 'application/json' }).end(await response.text())
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return {
      base: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
      close: () => {
        server.closeAllConnections()
        server.close()
      },
    }
  }
}
export const bodyOf = (service: PhoneFixture, path: string) =>
  record(service.changes.find((c) => c.path === path)?.body)
