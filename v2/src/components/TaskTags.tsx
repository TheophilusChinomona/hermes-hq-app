import { Check } from 'lucide-react'
import { useMemo } from 'react'
import { uiText } from '../shared/localization'
import { allTags, tagChoices, tagLimit, toggleTag } from '../shared/taskTags'
import type { HQTask } from '../shared/tasks'

/** Type new tags, or switch the ones already in use on and off. */
export function TaskTags({
  text,
  change,
  tasks,
}: {
  text: string
  change: (text: string) => void
  tasks: HQTask[]
}) {
  const known = useMemo(() => allTags(tasks), [tasks])
  const { selected, filter, slots, shown } = tagChoices(text, known)
  const has = (tag: string) => selected.some((item) => item.toLowerCase() === tag.toLowerCase())
  return (
    <div className="task-notes">
      <label>
        {uiText('Tags')}
        <input
          className="field"
          value={text}
          placeholder={uiText('Separate with commas')}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {!!shown.length && (
        <div className="task-tags" role="group" aria-label={uiText('Existing Tags')}>
          {shown.map((tag) => (
            <button
              key={tag.toLowerCase()}
              type="button"
              className="pill small"
              aria-pressed={has(tag)}
              disabled={!has(tag) && !slots && !filter}
              onClick={() => change(toggleTag(text, tag, known))}
            >
              {has(tag) && <Check size={13} />}
              {tag}
            </button>
          ))}
        </div>
      )}
      {selected.length >= tagLimit && (
        <small role={selected.length > tagLimit ? 'alert' : undefined}>
          {uiText('Up to 10 tags. Remove one to add another.')}
        </small>
      )}
    </div>
  )
}
