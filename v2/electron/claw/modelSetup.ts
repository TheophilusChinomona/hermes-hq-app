import { randomUUID } from 'node:crypto'
import { label, ours, parts, rows, text, type Data } from './fields'
import { row, screen, type Page } from './page'
import { wizard } from './wizard'

export function guidedSetup(p: Page) {
  const onboarding = wizard(p, 'Run full CLI onboarding wizard…', 'wizard.start', {flow:'setup'},
    'Start the first-time setup for this whole gateway. It asks about models, channels and other settings, one step at a time.')
  p.group('Model setup', [
    p.can('openclaw.setup.detect', 'admin') && row('@' + p.profile, 'Find models and sign-in options on this gateway.',
      p.link('Guided setup', screen('Guided setup', setup))),
    !!onboarding && ours(row('OpenClaw Onboarding', 'Set up this gateway from the beginning.', onboarding)),
  ])
}

async function setup(p: Page) {
  const agentId = p.profile
  const data = await p.call('openclaw.setup.detect', {agentId}, 'admin', 25000)
  const current = label(data, 'configuredModel', 'setupModel')
  p.group('Model for @' + agentId, [
    row(current || 'No model configured', data.setupComplete ? 'Setup complete' : 'Setup incomplete',
      p.operation('Verify model', 'openclaw.setup.verify', [],
        'Test the active model for @' + agentId + '. Provider charges may apply.', {agentId},
        {done:r=>{
          if (r.ok !== true) throw Error('OpenClaw could not verify this model.')
          return parts('Verified', r.modelRef || current, typeof r.latencyMs === 'number' ? r.latencyMs + ' ms' : '')
        }})),
  ])
  const target = (d:Data) => ({sessionId:randomUUID(), agentId, ...(d.modelTarget === 'utility' ? {modelTarget:'utility'} : {})})
  p.group('Available models', rows(data.candidates).map(d=>{
    const modelRef = text(d.modelRef), kind = text(d.kind)
    return !!modelRef && !!kind && row(text(d.label) || modelRef,
      parts(modelRef, d.detail, d.recommended ? 'Recommended' : '', d.credentials === false ? 'Sign in required' : ''),
      wizard(p,'Activate model','openclaw.setup.activate.start',{...target(d),kind,modelRef},
        'Start setup to activate ' + modelRef + ' for @' + agentId + '.'))
  }))
  for (const [title,method,options] of [
    ['Sign in','openclaw.setup.auth.start',data.authOptions],
    ['Prepare model','openclaw.setup.prepare.start',data.prepareOptions ?? data.recommendedInstalls],
  ] as const) {
    p.group(title,rows(options).map(d=>{
      const authChoice = label(d,'authChoice','id')
      return !!authChoice && row(text(d.label) || authChoice, label(d,'hint','detail'),
        wizard(p,title,method,{...target(d),authChoice},title + ' for @' + agentId + ' using ' + authChoice + '.'))
    }))
  }
  p.group('Unavailable models',rows(data.unavailableCandidates).map(d=>row(label(d,'label','id'),parts(d.detail,d.reason))))
}
