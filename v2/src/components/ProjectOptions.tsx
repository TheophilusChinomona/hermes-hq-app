import { useState } from 'react'
import { record, string } from '../shared/identity'
import { get, useHQ } from '../store'
import { ProjectAppearance } from './ProjectIconPicker'
import { saveView } from './SessionView'
import { Feedback, Row, Select, Toggle, useResource } from './ui'

export function ProjectOptions({ id, name, profile }: { id: string; name: string; profile: string }) {
  const p = useHQ((s) => s.prefs.sessionPrefs)
  const [expand, open] = useState(false)
  const read = (field: string) => record(p[field])[id]
  const write = (field: string, value: unknown) =>
    saveView({ [field]: { ...record(get().prefs.sessionPrefs[field]), [id]: value } })
  const defaults = record(read('projectNewChat'))
  const catalog = useResource(
    async () =>
      expand ? window.hq.rpc(profile, 'model.options', { include_unconfigured: false }) : undefined,
    [profile, expand],
  )
  const models = (catalog.value?.providers ?? []).flatMap((provider) =>
    (provider.models ?? [])
      .filter((m) => !provider.unavailable_models?.includes(m))
      .map((model) => ({ model, provider: provider.slug })),
  )
  const selected = models.findIndex((m) => m.provider === defaults.provider && m.model === defaults.model)
  const rule = string(read('projectAutoDone')).split('+')
  const branch = read('projectBranchRows') === true
  return (
    <>
      <Row
        right={
          <Select
            label="Project notifications"
            value={string(read('projectNotify')) || 'all'}
            options={[
              ['all', 'All'],
              ['needsMe', 'Only when needed'],
              ['mute', 'Mute'],
            ]}
            change={(v) => write('projectNotify', v)}
          />
        }
        detail="Approvals and questions still appear."
      >
        Notifications
      </Row>
      <Row
        right={
          <Select
            label="Move quiet chats to Done"
            value={rule[0] || 'never'}
            options={[
              ['never', 'Never'],
              ['3', 'After 3 days'],
              ['7', 'After 7 days'],
              ['14', 'After 14 days'],
            ]}
            change={(v) => write('projectAutoDone', v + (rule.includes('merged') ? '+merged' : ''))}
          />
        }
        detail="Only in this project. Chats stay in history."
      >
        Move quiet chats to Done
      </Row>
      <Row detail="Use the pull request status reported by the HQ gateway add-on." right={
        <Toggle label="Move merged chats to Done" on={rule.includes('merged')}
        change={v=>write('projectAutoDone',(rule[0]||'never')+(v?'+merged':''))}/>}>Move merged chats to Done</Row>
        <Row
          detail="Hide quiet chats in this project from Recent. Search and requests stay available."
          right={
            <Toggle
              label="Keep chats in this project"
              on={read('projectKeep') === true}
              change={(v) => write('projectKeep', v)}
            />
          }
        >
          Keep chats in this project
        </Row>
      <Row
        right={
          <Toggle
            label="Pins stay in project"
            on={read('projectPinsLocal') === true}
            change={(v) => write('projectPinsLocal', v)}
          />
        }
      >
        Pins stay in project
      </Row>
      <Row
        right={
          <Toggle label="Show branch on rows" on={branch} change={(v) => write('projectBranchRows', v)} />
        }
      >
        Show branch on rows
      </Row>
      <Row action={() => open(!expand)}>
        {expand ? 'Hide appearance and defaults' : 'Appearance and new chat defaults'}
      </Row>
      {expand && (
        <>
          <ProjectAppearance id={id} name={name} />
          <Feedback {...catalog} />
          <Row
            right={
              <Select
                label="Project model"
                value={selected < 0 ? '' : String(selected)}
                options={[
                  ['', 'Bot default'],
                  ...models.map((m, i) => [String(i), m.provider + ' · ' + m.model] as [string, string]),
                ]}
                change={(v) =>
                  write('projectNewChat', {
                    ...defaults,
                    ...(v ? models[Number(v)] : { model: undefined, provider: undefined }),
                  })
                }
              />
            }
            detail={
              selected < 0 && defaults.model
                ? 'Saved model unavailable for this Bot. Review before sending.'
                : 'Applies to new drafts. Model prices vary.'
            }
          >
            Model
          </Row>
          <Row
            right={
              <Select
                label="Project reasoning"
                value={string(defaults.reasoning)}
                options={[
                  ['', 'Bot default'],
                  ['none', 'None'],
                  ['low', 'Low'],
                  ['medium', 'Medium'],
                  ['high', 'High'],
                  ['xhigh', 'Extra high'],
                ]}
                change={(v) => write('projectNewChat', { ...defaults, reasoning: v || undefined })}
              />
            }
          >
            Reasoning
          </Row>
        </>
      )}
    </>
  )
}
