import {
  cloudAsleep,
  cloudFailed,
  cloudOnline,
  cloudReady,
  type CloudAgent,
  type CloudBuilding,
} from '../shared/cloud'
import { elapsedWords, fillWords, type UpdateStepState } from '../shared/hermesUpdate'
import { uiText } from '../shared/localization'
import { StepList, useNow } from './HermesUpdate'

/** What Nous says the agent is doing, in plain words. */
export function cloudLive(agent: CloudAgent) {
  const status = agent.status.toLowerCase()
  const has = (...words: string[]) => words.some((word) => status.includes(word))
  if (cloudReady(agent)) return uiText('It’s up. Opening the door…')
  if (cloudFailed(status)) return uiText('Nous says it failed')
  if (has('provision', 'creat', 'pending', 'queue', 'schedul', 'alloc'))
    return uiText('Nous is getting a machine ready')
  if (has('deploy', 'build', 'image', 'install', 'pull')) return uiText('Installing Hermes')
  if (cloudOnline(status))
    return uiText(agent.address ? 'Running. Waiting for it to answer' : 'Running. Waiting for its address')
  if (has('start', 'boot', 'launch', 'initial')) return uiText('Starting Hermes')
  if (cloudAsleep(status)) return uiText('Stopped')
  return fillWords(uiText('Nous says: %@'), agent.status)
}

/** A new agent coming up, step by step. */
export function CloudBuild({
  building,
  agent,
  signingIn,
  waiting,
}: {
  building: CloudBuilding
  agent?: CloudAgent
  signingIn: boolean
  waiting: boolean
}) {
  const now = useNow(waiting)
  const ready = !!agent && (cloudReady(agent) || signingIn)
  const state = (done: boolean, active: boolean): UpdateStepState =>
    done ? 'done' : active ? 'active' : 'waiting'
  return (
    <>
      <p className="gateway-instructions">
        {uiText('Nous is building it from scratch. This can take up to 20 minutes.')}
      </p>
      <StepList
        steps={[
          {
            id: 'create',
            title: uiText('Ask Nous for a machine'),
            state: state(!!agent, waiting),
            detail: uiText('Waiting for Nous to answer'),
          },
          {
            id: 'start',
            title: fillWords(uiText('Build and start %@'), building.name),
            state: state(ready, !!agent && waiting),
            detail: agent && !ready ? cloudLive(agent) : undefined,
          },
          {
            id: 'signin',
            title: uiText('Sign you in'),
            state: state(false, signingIn),
            detail: signingIn ? uiText('Finish sign-in in your browser…') : undefined,
          },
        ].map((step) => (step.state === 'waiting' ? { ...step, detail: undefined } : step))}
      />
      {waiting && (
        <p className="step-elapsed" aria-hidden="true">
          {fillWords(uiText('%@ so far'), elapsedWords(now - building.made))}
        </p>
      )}
      {waiting && now - building.made > 20 * 60_000 && !signingIn && (
        <p className="hint" role="status">
          {uiText('Taking longer than usual. Nous is still on it.')}
        </p>
      )}
      <p className="hint">
        {uiText('You can close this. Nous keeps building, and Hermes Cloud picks up where it left off.')}
      </p>
    </>
  )
}
