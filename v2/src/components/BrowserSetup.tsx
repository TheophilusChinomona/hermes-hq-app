import { uiText } from '../shared/localization'
import { useState } from 'react'
import { ArrowLeft, Settings2 } from 'lucide-react'
import { browserInstallPrompt, browserUpdatePrompt, wantedVersion } from '../shared/browserSetup'
import { onThisComputer } from '../shared/computer'
import { fill } from '../shared/modelFallback'
import { localMainBot } from '../shared/mainBot'
import type { BrowserConfig } from '../shared/watch'
import { get, startDraft, useHQ } from '../store'

/** What to do when this gateway has no browser add-on, or one too old to watch. */
export function BrowserSetup({ data }: { data: BrowserConfig }) {
  const [settings, show] = useState(false)
  const mainId = useHQ(localMainBot)
  const helper = useHQ((s) =>
    s.host?.readOnly
      ? undefined
      : s.bots.find((b) => b.id === mainId && !b.hidden && !b.members && !b.gatewayReadOnly),
  )
  const missing = data.setup === 'missing'
  const off = data.setup === 'off'
  // Reinstalling a current add-on brings back the same version, still off.
  const ask = helper && (!off || data.fixable) && (
    <>
      <div className="agent-actions left">
        <button
          className="primary"
          onClick={() =>
            startDraft(
              helper.id,
              onThisComputer(off ? browserUpdatePrompt : browserInstallPrompt, get().host?.platform),
            )
          }
        >
          {uiText(off ? 'Ask %@ to Update It' : 'Ask %@ to Install It').replace('%@', () => helper.name)}
        </button>
      </div>
      <p className="settings-note">{uiText('Opens a draft for review. Nothing is sent automatically.')}</p>
    </>
  )
  if (missing && data.cloudHost)
    return settings ? (
      <div className="dialog-body">
        <button className="secondary" onClick={() => show(false)}>
          <ArrowLeft size={15} />
          {uiText('Back')}
        </button>
        <h3>{uiText('Browser Use Cloud')}</h3>
        <p className="settings-note">
          {uiText(
            'Your bots can browse in cloud browsers on your own Browser Use account, where you can watch them and take over. It needs Hermes HQ’s small browser add-on on the computer running Hermes.',
          )}
        </p>
        {ask}
      </div>
    ) : (
      <div className="dialog-body">
        <h3>{uiText('Bots Browse in the Cloud Here')}</h3>
        <p className="settings-note">
          {uiText(
            'On Hermes Cloud, a bot uses a cloud browser that can’t be shown live. To watch your bots and take over, switch them to your own Browser Use account in Browser settings. You can still follow each page a bot visits in its steps.',
          )}
        </p>
        <div className="agent-actions left">
          <button className="secondary" onClick={() => show(true)}>
            <Settings2 size={15} />
            {uiText('Browser settings')}
          </button>
        </div>
      </div>
    )
  if (off) {
    const why = data.reason
      ? fill('This version of Hermes changed something the browser add-on needs: %@.', data.reason)
      : uiText('This version of Hermes changed something the browser add-on needs.')
    return (
      <div className="dialog-body">
        <h3>{uiText('Browser Add-on Is Off')}</h3>
        <p className="settings-note">
          {why}{' '}
          {data.fixable
            ? fill('Add-on %@ fixes this. Update it to watch your bots’ browsers again.', wantedVersion)
            : uiText('Reinstalling won’t help — an add-on update for this Hermes is on the way.')}
        </p>
        {ask}
      </div>
    )
  }
  return (
    <div className="dialog-body">
      <h3>{uiText(missing ? 'Watch Your Bots Browse' : 'Update Browser Watching')}</h3>
      <p className="settings-note">
        {uiText(
          missing
            ? 'See the browser a bot is using, live, and take over when it needs you to sign in or enter a code. It needs a small add-on on the computer running Hermes.'
            : 'The computer running Hermes has an older browser add-on from a test build. The new one leaves your bots’ own browser tools alone and needs no Chrome extension.',
        )}
      </p>
      {ask}
    </div>
  )
}
