import { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import type { Bot } from '../shared/types'
import type { GroupCapabilities } from '../shared/appGroups'
import { errorText } from '../shared/identity'
import { cleanGroupName, groupMembership, joinRows, leavableGroups } from '../shared/groupJoin'
import { createSolo, setMembership } from '../groupMembers'
import { get, modal, stableGatewayScope, syncGroups, useHQ } from '../store'
import { GroupFace } from './Sidebar'
import { Dialog, Feedback, Row, Section, Spinner, Toggle, useResource } from './ui'

const named = (key: string, name: string | number) => uiText(key).replace('%@', () => String(name))

/** One switch per group for a Bot, a group of its own, and leaving every group at once. */
export function AddToGroup({ bot }: { bot: Bot }) {
  const bots = useHQ((s) => s.bots)
  const online = useHQ((s) => s.status === 'online' && !s.host?.readOnly)
  const capabilities = useResource<GroupCapabilities>(
    () => window.hq.rpc('default', 'groups.capabilities', {}),
    [],
  )
  const [busy, wait] = useState<string>()
  const [name, type] = useState('')
  const [problem, warn] = useState('')
  const [failed, fail] = useState<{ error: string; retry: () => void }>()
  const [leaving, confirm] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    void syncGroups()
    return () => {
      alive.current = false
    }
  }, [])
  const rows = joinRows(bots, bot.id)
  const data = capabilities.value
  const gateway = {
    canEdit: !data || (!!data.driver && !!data.methods?.includes('groups.members.update')),
    seatable: (room: Bot) =>
      !!room.appRoom || !data?.seatable_profiles || data.seatable_profiles.includes(bot.id),
  }
  const leavable = leavableGroups(
    rows.map((row) => row.room),
    bot.id,
  )
  const owner = () => stableGatewayScope(get().host, get().gatewayTabs?.id)

  async function run(id: string, work: () => Promise<void>) {
    if (busy || !online) return
    wait(id)
    fail(undefined)
    try {
      await work()
    } catch (e) {
      // The switch reads the group itself, so it is back where it was.
      if (!alive.current) return
      if ((e as { taken?: boolean }).taken) warn(errorText(e))
      else
        fail({
          error: errorText(e).startsWith('This group changed')
            ? uiText('This group changed. Check its switch and try again.')
            : uiText(errorText(e)),
          retry: () => void run(id, work),
        })
      void syncGroups()
    } finally {
      if (alive.current) wait(undefined)
    }
  }
  const change = (id: string, member: boolean) => {
    const scope = owner()
    void run(id, () => setMembership(bot.id, id, member, data, () => owner() === scope))
  }
  const create = () => {
    if (!cleanGroupName(name)) return
    void run('create', async () => {
      await createSolo(name, bot.id)
      if (alive.current) type('')
    })
  }
  const removeAll = () => {
    confirm(false)
    const scope = owner()
    void run('all', async () => {
      for (const { room } of joinRows(get().bots, bot.id).filter((row) => row.member)) {
        if (owner() !== scope)
          throw Error(uiText('The gateway changed. Check the group chats before trying again.'))
        await setMembership(bot.id, room.id, false, data, () => owner() === scope)
      }
    })
  }
  return (
    <Dialog
      header
      label={named('%@ · Groups', bot.name)}
      className="add-to-group"
      footer={
        <>
          {/* The full editor starts a group with several Bots and a photo. It lists only Bots that show. */}
          <button
            className="secondary"
            disabled={!!busy || !online || bot.hidden}
            onClick={() => modal('group', bot.id)}
          >
            <Plus size={15} /> {uiText('New Group Chat')}
          </button>
          <button className="secondary" onClick={() => modal()}>
            {uiText('Done')}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <p className="hint">{uiText('A bot can be in several group chats.')}</p>
        <Feedback {...capabilities} />
        {rows.length > 0 && (
          <Section>
            {rows.map(({ room, member }) => {
              const { locked, note } = groupMembership(room, bot.id, gateway)
              return (
                <Row
                  key={room.id}
                  leading={<GroupFace bot={room} size={32} />}
                  detail={note}
                  right={
                    busy === room.id ? (
                      <Spinner />
                    ) : (
                      <Toggle
                        label={room.name}
                        on={member}
                        change={(on) => change(room.id, on)}
                        disabled={locked || !online || !!busy || (!room.appRoom && !data)}
                      />
                    )
                  }
                >
                  {room.name}
                </Row>
              )
            })}
          </Section>
        )}
        {!rows.some((row) => row.member) && (
          <p className="hint">
            {named(
              rows.length
                ? '%@ isn’t in any of these group chats yet. Turn one on, or name a new one.'
                : '%@ isn’t in any group chats yet. Name one below to create it.',
              bot.name,
            )}
          </p>
        )}
        <form
          className="add-to-group-new"
          onSubmit={(e) => {
            e.preventDefault()
            create()
          }}
        >
          <input
            className="field"
            aria-label={uiText('New group chat…')}
            placeholder={uiText('New group chat…')}
            value={name}
            onChange={(e) => {
              type(Array.from(e.target.value).slice(0, 64).join(''))
              warn('')
            }}
          />
          <button type="submit" className="secondary" disabled={!cleanGroupName(name) || !!busy || !online}>
            {busy === 'create' ? <Spinner /> : uiText('Create and Join')}
          </button>
        </form>
        {problem && (
          <p className="error" role="alert">
            {errorWords(problem)}
          </p>
        )}
        {!online && <p className="hint">{uiText('Connect to a writable gateway to change members.')}</p>}
        {failed && (
          <p className="error" role="alert">
            {named('Couldn’t Change %@’s Group Chats', bot.name)}. {errorWords(failed.error)}{' '}
            <button className="link" disabled={!!busy || !online} onClick={failed.retry}>
              {uiText('Try Again')}
            </button>
          </p>
        )}
        {leavable.length > 0 && !!data && (
          <button className="secondary danger" disabled={!!busy || !online} onClick={() => confirm(true)}>
            {busy === 'all' ? <Spinner /> : uiText('Remove from All Group Chats')}
          </button>
        )}
      </div>
      {leaving && (
        <Dialog
          header
          label={named('Remove %@ from all group chats?', bot.name)}
          onClose={() => confirm(false)}
          footer={
            <>
              <button className="secondary" data-focus onClick={() => confirm(false)}>
                {uiText('Cancel')}
              </button>
              <button className="secondary danger" onClick={removeAll}>
                {uiText('Remove from All Group Chats')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>{uiText('The group chats and their history are kept.')}</p>
          </div>
        </Dialog>
      )}
    </Dialog>
  )
}
