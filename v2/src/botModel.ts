import { useEffect, useState } from 'react'
import { botActions } from './shared/gatewayActions'
import { errorText } from './shared/identity'
import { get, patchBot, useHQ } from './store'
import type { Bot } from './shared/types'

type Choice = { provider: string; model: string }
type Editor = { page: string; id: string }
type Pending = Editor & Choice & { token: string }

// Bind the management action to the roster at picker open. A replacement
// connection, missing target, or expired review must require a fresh selection.
export function useBotModel(bot: Bot, manage: boolean) {
  const profile = bot.id
  const gatewayId = useHQ((s) => s.host?.gatewayId)
  const online = useHQ((s) => s.status === 'online')
  const scope = useHQ((s) => botActions(s.host).defaultModel)
  const [editor, open] = useState<Editor>()
  const [error, fail] = useState('')
  const [pending, review] = useState<Pending>()
  const agent = manage && scope === 'agent'
  useEffect(() => {
    if (!agent || !online) {
      open(undefined)
      review(undefined)
      fail('')
      return
    }
    let active = true
    let page: string | undefined
    const close = () => {
      if (page) void window.hq.call('clawTool', { action: 'close', profile, page }).catch(() => {})
    }
    open(undefined)
    review(undefined)
    fail('')
    void window.hq
      .call('clawTool', { action: 'botModel', profile })
      .then(({ panel }) => {
        page = panel?.id
        if (!active) return close()
        const action = panel?.groups[0]?.rows[0]?.actions?.[0]
        if (!page || !action?.edit) throw Error('Reopen Bot Info to check management access.')
        const current = Object.fromEntries(action.fields.map((field) => [field.key, field.initial || '']))
        if (current.model !== (bot.model || '') || current.provider !== (bot.provider || ''))
          throw Error('The Bot’s default changed. Reopen Bot Info to review it.')
        open({ page, id: action.id })
      })
      .catch((e) => {
        if (active) fail(errorText(e))
      })
    return () => {
      active = false
      close()
    }
  }, [agent, profile, gatewayId, online])

  async function save(choice: Choice, confirmed: boolean) {
    const s = get()
    if (
      s.target !== profile ||
      s.modal !== 'model' ||
      s.status !== 'online' ||
      s.host?.gatewayId !== gatewayId ||
      scope === 'readOnly' ||
      botActions(s.host).defaultModel !== scope ||
      !s.bots.some((b) => b.id === profile && !b.members)
    )
      throw Error('Reopen Bot Info to review this Bot’s model.')
    if (scope === 'agent') {
      if (!editor) throw Error('Reopen Bot Info to check management access.')
      const { page, id } = editor
      if (!confirmed) {
        const result = await window.hq.call('clawTool', {
          action: 'review',
          profile,
          page,
          id,
          values: choice,
        })
        const ticket = result.review
        if (!ticket) throw Error('Couldn’t review this change.')
        review({ ...editor, ...choice, token: ticket.token })
        return [ticket.explanation, ...ticket.items.map(([key, value]) => key + ' · ' + value)].join(' ')
      }
      if (
        !pending ||
        pending.page !== page ||
        pending.provider !== choice.provider ||
        pending.model !== choice.model
      )
        throw Error('Choose the model again to review this change.')
      review(undefined)
      const { panel } = await window.hq.call('clawTool', {
        action: 'confirm',
        profile,
        page,
        token: pending.token,
      })
      if (panel) void window.hq.call('clawTool', { action: 'close', profile, page: panel.id }).catch(() => {})
    } else {
      const res = await window.hq.call('configure', {
        profile,
        changes: { ...choice, confirm_expensive_model: confirmed },
      })
      if (res.confirm_required) return res.confirm_message || 'Hermes requires confirmation for this model.'
      if (!res.ok || !res.applied?.model) throw Error('Hermes could not change the profile model.')
    }
    patchBot(profile, choice)
  }
  return { save, error, available: !manage || scope === 'profile' || (agent && !!editor) }
}
