import { uiText } from '../shared/localization'
import type { CSSProperties } from 'react'
import { Brain, ChevronRight, MessagesSquare } from 'lucide-react'
import type { ModelCapabilities } from '../../vendor/hermes/gateway-contract.generated'
import type { Bot, Thread } from '../shared/types'
import { headerModel } from '../shared/header-model'
import { effortLabel, effortOptions, levels } from '../shared/effort'
import { Face } from './Face'
import {useHQ} from '../store'
import {alias} from '../shared/providerMenus'
import '../model-controls.css'
export { effortLabel, effortOptions }

export function EffortControl({
  value,
  change,
  disabled,
  capabilities,
  profileOptions,
}: {
  value: string
  change: (value: string) => void
  disabled: string
  capabilities?: ModelCapabilities
  profileOptions?: string[]
}) {
  const preference=useHQ(s=>s.prefs.appearance['hqn.thinkingDrive'])
  const drive=preference==='afterburner'||preference==='calm'?preference:'lightspeed'
  const options = profileOptions
    ? profileOptions.map((id) => {
        if (!id) return ['', 'Default', 'Model default']
        return levels.find(([key]) => key === id) ?? [id, id, id]
      })
    : effortOptions(capabilities)
  const reason = disabled || (options.length === 1 ? 'This model has no adjustable effort.' : '')
  return (
    <fieldset className="model-effort" disabled={!!reason}>
      <legend>
        <Brain size={16} />
        {uiText("Reasoning effort")}
      </legend>
      {reason ? (
        <small>{reason}</small>
      ) : (
        <>
          <small>{profileOptions && !value ? uiText("Model default") : effortLabel(value)}</small>
          <div className="effort-scale" data-drive={drive}
            style={{'--drive-duration': (1.3 - Math.max(0,options.findIndex(([key])=>key===value)) / Math.max(1,options.length-1) * 0.9)+'s'} as CSSProperties}>
            {options.map(([id, short, name]) => (
              <label key={id} title={name}>
                <input
                  type="radio"
                  name={profileOptions ? 'profile-effort' : 'chat-effort'}
                  value={id}
                  aria-label={name}
                  checked={value === id}
                  onChange={() => change(id)}
                />
                <span>{short}</span>
              </label>
            ))}
          </div>
        </>
      )}
    </fieldset>
  )
}

export function ModelTarget({ bot, t, action }: { bot: Bot; t?: Thread; action: () => void }) {
  const model = headerModel(bot, t || {})
  const menus=useHQ(s=>s.prefs.providerPrefs)
  const name=model?alias(menus,t?.modelOverride?.provider||t?.provider||bot.provider,model.id):''
  return (
    <button className="model-target" onClick={action}>
      {t ? <MessagesSquare size={22} /> : <Face bot={bot} size={26} still />}
      <span>
        <small>{t ? uiText("Current chat") : 'Default for ' + bot.name}</small>
        <strong title={model?.id}>{name||model?.name || uiText("Choose model")}</strong>
      </span>
      <ChevronRight size={16} />
    </button>
  )
}
