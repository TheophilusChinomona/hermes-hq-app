import { uiText } from '../shared/localization'
import { authExpired, authUnchecked } from '../shared/providerAuth'
import { useProviderAuth } from '../providerAuth'
import { modal, openAgent } from '../store'

/** Under a provider in the model menu, only when its sign-in needs attention. */
export function ProviderAuthNote({ profile, slug }: { profile: string; slug: string }) {
  const auth = useProviderAuth(profile)[slug]
  if (authUnchecked(auth)) return <p className="hint picker-usage">{uiText('Could not check this sign-in.')}</p>
  if (!authExpired(auth)) return null
  return (
    <p className="hint picker-usage">
      <span className="danger">{uiText('Sign-in expired')}</span>
      <button className="link" onClick={() => { modal(); openAgent('model', 'provider-accounts', profile) }}>
        {uiText('Sign in again')}
      </button>
    </p>
  )
}
