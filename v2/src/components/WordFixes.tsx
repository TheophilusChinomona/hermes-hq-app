import { computerText } from '../computerText'
import { useState } from 'react'
import { uiText } from '../shared/localization'
import { addWordFix, editWordFix, type WordFix } from '../shared/talk'
import { get, pref, useHQ } from '../store'
import { Dialog, Row, Section } from './ui'

const limit = 100
function FixEditor({ fix, index, close }: { fix: WordFix; index: number; close: () => void }) {
  const [heard, setHeard] = useState(fix.heard)
  const [meant, setMeant] = useState(fix.meant)
  const entry = { heard, meant }
  const valid = addWordFix([], entry).length > 0
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid) return
        const { wordFixes } = get().prefs
        // Another device may have changed the list while this row was open.
        const at =
          wordFixes[index]?.heard === fix.heard ? index : wordFixes.findIndex((f) => f.heard === fix.heard)
        pref({ wordFixes: at < 0 ? addWordFix(wordFixes, entry) : editWordFix(wordFixes, at, entry) })
        close()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      <Row>
        <label className="field-label">
          {uiText('Heard as')}
          <input
            autoFocus
            aria-label={uiText('Heard as') + ' · ' + fix.heard}
            className="field"
            maxLength={limit}
            value={heard}
            onChange={(e) => setHeard(e.target.value)}
          />
        </label>
      </Row>
      <Row
        right={
          <>
            <button className="secondary" type="button" onClick={close}>
              {uiText('Cancel')}
            </button>
            <button className="primary" type="submit" disabled={!valid}>
              {uiText('Save')}
            </button>
          </>
        }
      >
        <label className="field-label">
          {uiText('Replace with')}
          <input
            aria-label={uiText('Replace with') + ' · ' + fix.heard}
            className="field"
            maxLength={limit}
            value={meant}
            onChange={(e) => setMeant(e.target.value)}
          />
        </label>
      </Row>
    </form>
  )
}

export function WordFixes() {
  const fixes = useHQ((s) => s.prefs.wordFixes)
  const [heard, setHeard] = useState('')
  const [meant, setMeant] = useState('')
  const [editing, edit] = useState<string>()
  const [clearing, confirm] = useState(false)
  const next = addWordFix(fixes, { heard, meant })
  return (
    <Section title={uiText('Dictation corrections')}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (next === fixes) return
          pref({ wordFixes: next })
          setHeard('')
          setMeant('')
          e.currentTarget.querySelector('input')?.focus()
        }}
      >
        <Row>
          <label className="field-label">
            {uiText('Heard as')}
            <input
              aria-label={uiText('Heard as')}
              data-setting-focus="Dictation corrections"
              className="field"
              placeholder="har miss"
              maxLength={limit}
              value={heard}
              onChange={(e) => setHeard(e.target.value)}
            />
          </label>
        </Row>
        <Row
          right={
            <button className="secondary" type="submit" disabled={next === fixes}>
              {uiText('Save correction')}
            </button>
          }
        >
          <label className="field-label">
            {uiText('Replace with')}
            <input
              aria-label={uiText('Replace with')}
              className="field"
              placeholder="Hermes"
              maxLength={limit}
              value={meant}
              onChange={(e) => setMeant(e.target.value)}
            />
          </label>
        </Row>
      </form>
      {fixes.map((f, i) =>
        editing === f.heard ? (
          <FixEditor key={f.heard + i} fix={f} index={i} close={() => edit(undefined)} />
        ) : (
          <Row
            key={f.heard + i}
            detail={uiText('Replaces “%@”').replace('%@', () => f.heard)}
            right={
              <>
                <button
                  className="secondary"
                  aria-label={uiText('Edit correction for %@').replace('%@', () => f.heard)}
                  onClick={() => edit(f.heard)}
                >
                  {uiText('Edit')}
                </button>
                <button
                  className="secondary"
                  aria-label={uiText('Remove correction for %@').replace('%@', () => f.heard)}
                  onClick={() =>
                    pref({ wordFixes: get().prefs.wordFixes.filter((w) => w.heard !== f.heard) })
                  }
                >
                  {uiText('Remove')}
                </button>
              </>
            }
          >
            {f.meant}
          </Row>
        ),
      )}
      {fixes.length > 0 && (
        <Row>
          <button className="secondary danger" onClick={() => confirm(true)}>
            {uiText('Remove All Corrections…')}
          </button>
        </Row>
      )}
      {clearing && (
        <Dialog
          header
          label={uiText('Remove all %@ corrections?').replace('%@', String(fixes.length))}
          onClose={() => confirm(false)}
          footer={
            <>
              <button className="secondary" data-focus onClick={() => confirm(false)}>
                {uiText('Cancel')}
              </button>
              <button
                className="secondary danger"
                onClick={() => {
                  pref({ wordFixes: [] })
                  edit(undefined)
                  confirm(false)
                }}
              >
                {uiText('Remove All')}
              </button>
            </>
          }
        >
          <div className="dialog-body">
            <p>
              {computerText('Words you say are written as this Mac hears them until you fix them again.')}
            </p>
          </div>
        </Dialog>
      )}
    </Section>
  )
}
