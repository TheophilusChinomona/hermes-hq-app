import { record, string } from '../../src/shared/identity'
import type { ClawField } from '../../src/shared/clawTools'
import { whatsappHandoff } from './whatsapp'
import { authorizationPage } from '../authorizationPage'
import { rows, parts, text, secretField, pick, textField, toggle, type Data, type Values } from './fields'
import { row, screen, type Page, type Completed, type Grant } from './page'

export function openLink(
  p: Page,
  url: string,
  method: string,
  grant: Grant = 'admin',
  name = 'Open sign-in page',
) {
  let page: ReturnType<typeof authorizationPage>
  try {
    page = authorizationPage(url)
  } catch {
    return
  }
  return p.edit(
    name,
    method,
    [],
    'Continue on ' + page.host + ' in your default browser.',
    async () => {
      await p.host.open(page.url)
      return 'Return here to continue.'
    },
    { grant },
  )
}
export function wizardFields(step: Data, hosted = false) {
  const options = rows(step.options)
  const waiting = !step.id || (!hosted && (step.executor === 'gateway' || step.type === 'progress'))
  const fields: ClawField[] = []
  const choice = (index: number) => options[index]?.value ?? options[index]?.label
  let answer = (v: Values): unknown => {
    void v
    return undefined
  }
  if (!waiting)
    switch (step.type) {
      case 'select':
        fields.push(
          pick(
            'choice',
            'Choose an option',
            options.map((o, i) => [String(i), parts(o.label, o.hint)]),
            String(options.findIndex((o) => o.value === step.initialValue)),
          ),
        )
        answer = (v) => choice(Number(v.choice))
        break
      case 'multiselect':
        fields.push(
          ...options.map((o, i) =>
            toggle(
              'value' + i,
              text(o.label),
              Array.isArray(step.initialValue) && step.initialValue.includes(o.value),
              text(o.hint),
            ),
          ),
        )
        answer = (v) => options.flatMap((_, i) => (v['value' + i] === 'true' ? [choice(i)] : []))
        break
      case 'confirm':
        fields.push(
          pick('answer', 'Decision', [
            ['no', 'No'],
            ['yes', 'Yes'],
          ]),
        )
        answer = (v) => v.answer === 'yes'
        break
      case 'text':
        fields.push(
          step.sensitive || step.format === 'password'
            ? { ...secretField('value', 'Private answer'), verbatim: true }
            : textField('value', text(step.placeholder) || 'Your answer', step.initialValue, true),
        )
        answer = (v) => v.value
    }
  return { waiting, fields, answer }
}
function wizardResult(result: Data, previous: string, grant: Grant, replace: boolean): Completed {
  const sessionId = string(result.sessionId) || previous
  if (!sessionId && !result.done) throw Error('The gateway did not return a setup session.')
  if (previous && sessionId !== previous) throw Error('The setup session changed. Start again.')
  const ended = result.done === true || result.status === 'cancelled'
  // A refused answer leaves the same step open and says what to correct.
  const refused = !ended && result.status === 'running' && !!record(result.step).id && !!result.error
  if (
    (result.error && !refused && result.status !== 'cancelled') ||
    result.status === 'error' ||
    result.status === 'failed'
  )
    throw Error('OpenClaw setup failed. Check the account and try again.')
  if (result.done === true || ['done', 'completed', 'cancelled'].includes(string(result.status)))
    return {
      notice:
        result.status === 'cancelled'
          ? 'Setup cancelled.'
          : 'Setup complete. Refresh the account to verify the change.',
      next: (result.status !== 'cancelled' && whatsappHandoff(result)) || (replace ? 'back' : undefined),
      replace,
    }
  const step = record(result.step)
  const title = text(step.title) || 'OpenClaw setup'
  const device = record(step.deviceCode)
  const url = text(step.externalUrl ?? device.verificationUriComplete ?? device.verificationUri)
  const { waiting, fields, answer } = wizardFields(step)
  return {
    notice: refused ? text(result.error) : '',
    replace,
    next: screen(title, async (page) => {
      const code = string(device.code ?? device.userCode)
      page.group('Setup', [
        row(title, step.sensitive ? 'Enter the requested value privately.' : text(step.message)),
        code && /^[A-Za-z0-9 -]{3,20}$/.test(code) ? row('Device code', code) : undefined,
        url
          ? row('Authorization', text(device.message), openLink(page, url, 'wizard.next', grant))
          : undefined,
        row(
          waiting ? 'Waiting for the gateway' : 'Next step',
          waiting ? 'Finish the step with the provider, then check for a response.' : '',
          page.edit(
            waiting ? 'Check progress' : 'Continue setup',
            'wizard.next',
            fields,
            'Continue the current OpenClaw setup session.',
            async (v) => {
              const response = await page.call(
                'wizard.next',
                { sessionId, ...(waiting ? {} : { answer: { stepId: step.id, value: answer(v) } }) },
                grant,
                185000,
              )
              return wizardResult(
                {
                  ...response,
                  accounts: rows(response.accounts).length ? response.accounts : result.accounts,
                },
                sessionId,
                grant,
                true,
              )
            },
            { grant },
          ),
        ),
        row(
          'End setup',
          'Stop this session on the gateway.',
          page.operation(
            'Cancel setup',
            'wizard.cancel',
            [],
            'Cancel the current setup session.',
            { sessionId, closeInput: true },
            { grant, done: () => ({ notice: 'Setup cancelled.', next: 'back' }) },
          ),
        ),
      ])
    }),
  }
}

export function wizard(
  page: Page,
  label: string,
  method: string,
  params: Data,
  reason: string,
  grant: Grant = 'admin',
) {
  if (!page.can('wizard.next', grant)) return
  return page.edit(
    label,
    method,
    [],
    reason,
    async () =>
      wizardResult(await page.call(method, params, grant, 45000), string(params.sessionId), grant, false),
    { grant },
  )
}
