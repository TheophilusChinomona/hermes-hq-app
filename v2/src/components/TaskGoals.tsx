import { uiText } from '../shared/localization'
import { useMemo, useState } from 'react'
import { ChevronLeft, Plus, X } from 'lucide-react'
import { guardWorkspace, selectBot, startDraft, useHQ } from '../store'
import type { GoalFields } from '../shared/taskActions'
import { quickGoal, taskCalendar } from '../shared/taskSchedule'
import type { HQTask, ListedGoal } from '../shared/tasks'
import { Button, Row, Section, Feedback, useResource } from './ui'
import { useToday } from './useToday'
import { move, Reorder, useProtect, type SubpageProps } from './TaskTools'

const status = { active: 'Active', paused: 'Paused', achieved: 'Achieved', let_go: 'Let go' }
const blank: GoalFields = {
  title: '',
  why: '',
  due: null,
  status: 'active',
  lead: null,
  helpers: [],
  milestones: [],
  measure: null,
  adds: 'ask',
  review: null,
  known_to_all: true,
}
function metric(goal: GoalFields) {
  const m = goal.measure
  return m ? m.now + ' of ' + m.target + ' ' + m.unit : ''
}
function GoalPage({ goal }: { goal: ListedGoal }) {
  const page = useResource(() => window.hq.call('taskPage', { profile: 'default', id: 'goal:' + goal.id }), [goal.id, goal.rev])
  const data = page.value
  // Read a gateway-rendered report as inert text. Never attach the document or its resources.
  const text = useMemo(() => {
    if (!data?.html) return ''
    const template = document.createElement('template')
    template.innerHTML = data.html
    template.content.querySelectorAll('head,script,style,title,noscript,iframe,object').forEach(n => n.remove())
    template.content.querySelectorAll('br,p,div,li,tr,h1,h2,h3').forEach(n => n.after('\n'))
    return template.content.textContent?.trim()
  }, [data?.html])
  return <div className="task-panel">
    <Feedback {...page} />
    {text ? <p style={{ whiteSpace: 'pre-line' }}>{text}</p> : data && <>
      <p>{data.summary || goal.stands || 'No goal update yet.'}</p>
      {data.next && <p>Next · {data.next}</p>}
      {data.blocks.map((block, i) => <section key={i}><h4>{block.title}</h4><p>{block.text}</p>
        {block.numbers.map((n, j) => <p key={j}>{[n.label, n.value, n.note].join(' ')}</p>)}
        {block.table && [block.table.columns, ...block.table.rows].map((row, j) => <p key={j}>{row.join(' · ')}</p>)}
      </section>)}
    </>}
  </div>
}

export function TaskGoals(props: SubpageProps & { open: (t: HQTask) => void }) {
  const [current, edit] = useState<ListedGoal | null>()
  const [q, search] = useState('')
  const { list, open, bots, busy, protect, apply } = props
  const goals =
    list.goals?.filter((g) =>
      [g.title, g.why, g.lead, ...g.helpers, ...g.milestones.map((m) => m.title)]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase()),
    ) || []
  const [fields, update] = useState<GoalFields>(blank)
  const [page, showPage] = useState(false)
  const [dirty, touch] = useState(false)
  const [literal, keepLiteral] = useState(false)
  const language = useHQ((s) => s.prefs.language)
  const timezone = useHQ((s) => s.prefs.timezone)
  const today = useToday(timezone)
  const dates = useMemo(() => taskCalendar(language, timezone), [language, timezone, today])
  useProtect(dirty, protect, 'goal')
  function choose(next?: ListedGoal | null) {
    showPage(false)
    edit(next)
    update(next || blank)
    touch(false)
    keepLiteral(false)
  }
  function patch(changes: Partial<GoalFields>) {
    update({ ...fields, ...changes })
    touch(true)
  }
  if (list.enabled === false) return <p className="tasks-empty">{uiText("Tasks is turned off in HQ.")}</p>
  if (list.settings?.goals === false)
    return <p className="tasks-empty">{uiText("Enable Goals in Task settings to view goals.")}</p>
  if (current === undefined)
    return (
      <>
        <div className="task-quick">
          <input
            type="search"
            className="field"
            aria-label={uiText("Search goals")}
            value={q}
            placeholder={uiText("Search goals")}
            onChange={(e) => search(e.target.value)}
          />
          <button className="primary" disabled={busy} onClick={() => choose(null)}>
            <Plus size={16} /> {uiText("New goal")}
          </button>
        </div>
        {Object.entries(status).map(([id, label]) => {
          const matches = goals.filter((g) => g.status === id)
          return matches.length ? (
            <Section key={id} title={label}>
              {matches.map((g) => {
                const tasks = list.tasks.filter((t) => t.goal === g.id)
                const details = [
                  g.due,
                  metric(g),
                  g.milestones.length
                    ? g.milestones.filter((m) => m.done).length + '/' + g.milestones.length + ' milestones'
                    : '',
                  tasks.length
                    ? tasks.filter((t) => t.status === 'done').length + '/' + tasks.length + ' tasks'
                    : '',
                  g.lead && '@' + g.lead,
                  g.why,
                ]
                return (
                  <Row key={g.id} action={() => choose(g)} detail={details.filter(Boolean).join(' · ')}>
                    {g.title}
                  </Row>
                )
              })}
            </Section>
          ) : null
        })}
        {!goals.length && (
          <p className="tasks-empty">
            {q ? uiText("No matching goals.") : 'Add a goal, then link tasks to its milestones.'}
          </p>
        )}
      </>
    )
  const proposed = !current && !literal && !fields.due && quickGoal(fields.title, dates)
  const lead = bots.find((b) => b.id === fields.lead)
  const missingHelpers = fields.helpers.filter((id) => !bots.some((b) => b.id === id))
  const chat = current?.chat
  const measure = fields.measure
  const review = fields.review
  const linked = current ? list.tasks.filter((t) => t.goal === current.id) : []
  const latest = list.goals?.find((g) => g.id === current?.id)
  const stale = !!current && latest?.rev !== current.rev
  return (
    <>
      <form
        className="task-form expanded"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!dirty || busy || stale || !fields.title.trim()) return
          if (
            await apply(
              { kind: 'goal', task: current ? { id: current.id, rev: current.rev } : undefined, fields },
              'Goal saved',
            )
          )
            choose()
        }}
      >
        <div className="task-inline">
          <Button
            label={uiText("Back to goals")}
            plain
            icon={ChevronLeft}
            onClick={() => guardWorkspace(() => choose())}
          />
          <h3>{current ? uiText("Goal details") : uiText("New goal")}</h3>
          {current && <button type="button" className="secondary" aria-expanded={page}
            onClick={() => showPage(!page)}>{page ? 'Hide goal page' : 'View goal page'}</button>}
        </div>
        {current && page && <GoalPage goal={current} />}
        <fieldset className="task-fields" disabled={busy}>
          <label className="task-notes">
            {uiText("Goal title")}
            <input
              autoFocus
              required
              className="field"
              maxLength={200}
              value={fields.title}
              onChange={(e) => {
                keepLiteral(false)
                patch({ title: e.target.value })
              }}
            />
          </label>
          {proposed && (
            <div className="task-inline task-preview task-notes">
              <span>
                {proposed.title} · {dates.label(proposed.due)}
              </span>
              <button type="button" className="secondary" onClick={() => patch(proposed)}>
                {uiText("Use details")}
              </button>
              <button type="button" onClick={() => keepLiteral(true)}>
                {uiText("Keep as typed")}
              </button>
            </div>
          )}
          <label className="task-notes">
            {uiText("Why this matters")}
            <input
              className="field"
              maxLength={300}
              value={fields.why}
              onChange={(e) => patch({ why: e.target.value })}
            />
          </label>
          <label>
            {uiText("Goal due date")}
            <input
              type="date"
              className="field"
              value={fields.due || ''}
              onChange={(e) => {
                keepLiteral(true)
                patch({ due: e.target.value || null })
              }}
            />
          </label>
          {current && (
            <label>
              {uiText("Goal status")}
              <select
                className="field"
                value={fields.status}
                onChange={(e) => patch({ status: e.target.value as GoalFields['status'] })}
              >
                {Object.entries(status).map(([s, label]) => (
                  <option key={s} value={s}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="task-notes">
            <input
              type="checkbox"
              checked={!!measure}
              onChange={(e) =>
                patch({ measure: e.target.checked ? { start: 0, now: 0, target: 100, unit: '' } : null })
              }
            />{' '}
            {uiText("Track a number")}
          </label>
          {measure && (
            <>
              {(['start', 'now', 'target'] as const).map((key) => (
                <label key={key}>
                  {{ start: 'Starting value', now: 'Current value', target: 'Target value' }[key]}
                  <input
                    type="number"
                    required
                    step="any"
                    className="field"
                    value={Number.isFinite(measure[key]) ? measure[key] : ''}
                    onChange={(e) => patch({ measure: { ...measure, [key]: e.target.valueAsNumber } })}
                  />
                </label>
              ))}
              <label>
                {uiText("Unit")}
                <input
                  type="text"
                  className="field"
                  placeholder={uiText("e.g. pages")}
                  maxLength={20}
                  value={measure.unit}
                  onChange={(e) => patch({ measure: { ...measure, unit: e.target.value } })}
                />
              </label>
            </>
          )}
        </fieldset>
        <Section
          title={uiText("Milestones")}
          action={
            <button
              type="button"
              disabled={busy || fields.milestones.length >= 30}
              onClick={() =>
                patch({
                  milestones: [
                    ...fields.milestones,
                    { id: crypto.randomUUID(), title: '', done: false, due: null },
                  ],
                })
              }
            >
              <Plus size={15} />
              {uiText("Add milestone")}
            </button>
          }
        >
          {fields.milestones.map((m, i) => {
            const set = (changes: Partial<typeof m>) =>
              patch({
                milestones: fields.milestones.map((item) => (item === m ? { ...item, ...changes } : item)),
              })
            return (
              <div className="row task-step" key={m.id}>
                <input
                  type="checkbox"
                  aria-label={'Complete milestone ' + (m.title || i + 1)}
                  checked={m.done}
                  onChange={(e) => set({ done: e.target.checked })}
                />
                <input
                  className="field"
                  required
                  maxLength={120}
                  aria-label={'Milestone ' + (i + 1)}
                  placeholder={uiText("Milestone")}
                  value={m.title}
                  onChange={(e) => set({ title: e.target.value })}
                />
                <input
                  type="date"
                  className="field"
                  aria-label={'Milestone date ' + (i + 1)}
                  value={m.due || ''}
                  onChange={(e) => set({ due: e.target.value || null })}
                />
                <Reorder
                  index={i}
                  count={fields.milestones.length}
                  label={'milestone ' + (i + 1)}
                  onMove={(d) => patch({ milestones: move(fields.milestones, i, d) })}
                />
                <Button
                  plain
                  label={'Remove milestone ' + (i + 1)}
                  icon={X}
                  onClick={() => patch({ milestones: fields.milestones.filter((item) => item !== m) })}
                />
              </div>
            )
          })}
        </Section>
        {list.teams && (
          <fieldset className="task-fields" disabled={busy}>
            <label>
              {uiText("Lead Bot")}
              <select
                className="field"
                value={fields.lead || ''}
                onChange={(e) =>
                  patch({
                    lead: e.target.value || null,
                    // Promoting a helper swaps roles without dropping the former lead.
                    helpers: fields.helpers.flatMap((id) =>
                      id !== e.target.value ? [id] : lead ? [lead.id] : [],
                    ),
                    review: e.target.value ? review : null,
                  })
                }
              >
                <option value="">{uiText("No lead")}</option>
                {fields.lead && !lead && (
                  <option value={fields.lead} disabled>
                    {fields.lead} {uiText("(Unavailable)")}
                  </option>
                )}
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} · @{b.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {uiText("When a Bot adds tasks")}
              <select
                className="field"
                value={fields.adds}
                onChange={(e) => patch({ adds: e.target.value === 'auto' ? 'auto' : 'ask' })}
              >
                <option value="ask">{uiText("Ask me first")}</option>
                <option value="auto">{uiText("Add automatically")}</option>
              </select>
            </label>
            <div className="task-notes">
              {uiText("Helpers · up to five")}
              <div className="task-inline">
                {[
                  ...bots.filter((b) => b !== lead),
                  ...missingHelpers.map((id) => ({ id, name: id + ' (Unavailable)' })),
                ].map((b) => (
                  <label key={b.id}>
                    <input
                      type="checkbox"
                      checked={fields.helpers.includes(b.id)}
                      disabled={fields.helpers.length >= 5 && !fields.helpers.includes(b.id)}
                      onChange={(e) =>
                        patch({
                          helpers: e.target.checked
                            ? [...fields.helpers, b.id]
                            : fields.helpers.filter((id) => id !== b.id),
                        })
                      }
                    />{' '}
                    {b.name}
                  </label>
                ))}
              </div>
            </div>
            <label className="task-notes">
              <input
                type="checkbox"
                checked={fields.known_to_all}
                onChange={(e) => patch({ known_to_all: e.target.checked })}
              />{' '}
              Share the goal name and reason with all Bots
            </label>
            {lead && (
              <label className="task-notes">
                <input
                  type="checkbox"
                  checked={!!review}
                  onChange={(e) => patch({ review: e.target.checked ? { day: 0, time: '08:00' } : null })}
                />{' '}
                Schedule a weekly check-in by {lead.name}
              </label>
            )}
            {lead && review && (
              <>
                <label>
                  {uiText("Review day")}
                  <select
                    className="field"
                    value={review.day}
                    onChange={(e) => patch({ review: { ...review, day: Number(e.target.value) } })}
                  >
                    {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(
                      (s, i) => (
                        <option key={s} value={i}>
                          {s}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  {uiText("Review time on gateway")}
                  <input
                    required
                    type="time"
                    className="field"
                    value={review.time}
                    onChange={(e) => patch({ review: { ...review, time: e.target.value } })}
                  />
                </label>
              </>
            )}
          </fieldset>
        )}
        {stale && (
          <p role="alert">
            {uiText("This goal changed in HQ.")}{' '}
            <button type="button" onClick={() => guardWorkspace(() => choose(latest))}>
              {uiText("Reload goal")}
            </button>
          </p>
        )}
        <div className="task-actions">
          {current && lead && (
            <button
              type="button"
              className="secondary"
              disabled={dirty || busy || stale}
              onClick={() =>
                startDraft(
                  lead.id,
                  'Please propose a plan for my goal “' +
                    current.title +
                    '” (goal id ' +
                    current.id +
                    '). Use goals_offer so I can review it before accepting.',
                )
              }
            >
              {uiText("Ask for a plan")}
            </button>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={() => choose()}>
            {uiText("Cancel")}
          </button>
          <button className="primary" disabled={!dirty || !fields.title.trim() || stale || busy}>
            {uiText("Save goal")}
          </button>
        </div>
      </form>
      {current?.stands && (
        <Section title={uiText("Progress update")}>
          <Row detail={current.next && 'Next · ' + current.next}>{current.stands}</Row>
        </Section>
      )}
      {chat && bots.some((b) => b.id === chat.profile) && (
        <button className="secondary" onClick={() => void selectBot(chat.profile, chat.session_id)}>
          {uiText("Continue goal chat")}
        </button>
      )}
      {current && (
        <Section title={uiText("Contributing tasks")}>
          {linked.map((t) => (
            <Row
              key={t.id}
              detail={fields.milestones.find((m) => m.id === t.milestone)?.title}
              right={
                <button
                  aria-label={(t.status === 'done' ? 'Reopen ' : 'Complete ') + t.title}
                  disabled={busy || dirty || stale}
                  onClick={(e) => {
                    e.stopPropagation()
                    void apply(
                      {
                        kind: 'batch',
                        items: [
                          { id: t.id, rev: t.rev, fields: { status: t.status === 'done' ? 'open' : 'done' } },
                        ],
                      },
                      'Task updated',
                    )
                  }}
                >
                  {t.status === 'done' ? uiText("Reopen") : uiText("Complete")}
                </button>
              }
            >
              <button type="button" onClick={() => open(t)}>
                {t.title}
              </button>
            </Row>
          ))}
          {!linked.length && <Row>{uiText("Choose this goal in a task’s options to link it.")}</Row>}
        </Section>
      )}
    </>
  )
}
