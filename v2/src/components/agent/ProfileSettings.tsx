import { uiText } from '../../shared/localization'
import { useEffect } from 'react'
import { BookOpen, History, PenLine, SlidersHorizontal } from 'lucide-react'
import { isRemote } from '../../shared/availability'
import { modal, navigate, useHQ } from '../../store'
import { MessageColor } from '../MacTheme'
import { Face } from '../Face'
import { Row, Section } from '../ui'
import { BotInstructions, useBotInstructions } from '../BotInstructions'
import type { FeatureProps } from './AgentHub'

export function ProfileSettings({ bot, go, leave, protect }: FeatureProps) {
  const profile = bot.id
  const remote = useHQ((s) => isRemote(s.host))
  const editor = useBotInstructions(profile)
  const changed = !!editor.draft
  useEffect(() => {
    if (changed) protect('profile edit')
    return () => protect()
  }, [changed, protect])
  return (
    <>
      <Section>
        <Row
          action={() => leave(() => modal('edit', profile))}
          right={<PenLine size={15} />}
          detail={bot.description || 'Edit name, appearance, and description'}
        >
          <span className="agent-tag">
            <Face bot={bot} size={25} />
            {bot.name} · @{profile}
          </span>
        </Row>
        <Row action={() => leave(() => modal('editFace', profile))}>{uiText("Edit Face")}</Row>
        <MessageColor profile={profile} name={bot.name}/>
      </Section>
      <BotInstructions editor={editor} />
      <Section title={uiText("This Bot")}>
        {remote ? (
          <Row icon={BookOpen} action={() => go('memory', 'learning')}>
            {uiText("Learning history")}
          </Row>
        ) : (
          <>
            <Row icon={SlidersHorizontal} action={() => go('settings', '#behavior')}>
              Personality and behavior
            </Row>
            <Row icon={BookOpen} action={() => leave(() => navigate('memory', profile))}>
              {uiText("Memory")}
            </Row>
          </>
        )}
        <Row icon={History} action={() => leave(() => modal('sessions', profile))}>
          {uiText("Chat history")}
        </Row>
      </Section>
    </>
  )
}
