import { buildNotes } from '../buildNotes'
import { uiText } from '../shared/localization'
import { modal, useHQ } from '../store'
import { Dialog, Row, Section } from './ui'

/** What changed in each build, newest first. The notes themselves are in English. */
export function BuildNotes({ close = () => modal() }: { close?: () => void }) {
  const installed = useHQ((s) => s.host?.version)
  return (
    <Dialog
      header
      label={uiText('What Changed')}
      onClose={close}
      className="build-notes"
      footer={
        <button className="primary" data-focus onClick={close}>
          {uiText('Done')}
        </button>
      }
    >
      <div className="dialog-body">
        {buildNotes.map((note, i) => (
          <details key={note.build} open={!i}>
            <summary className="row">
              <span className="row-body">
                <span>
                  {uiText('Build %@').replace('%@', note.build)}
                  {note.build === installed && <b className="build-installed">{uiText('Installed')}</b>}
                </span>
                <small>{note.summary}</small>
              </span>
            </summary>
            {note.groups.map((group) => (
              <Section key={group.name} title={uiText(group.name)}>
                {group.changes.map((change) => (
                  <Row key={change.title} detail={change.detail}>
                    {change.title}
                  </Row>
                ))}
              </Section>
            ))}
            {note.test.length > 0 && (
              <Section title={uiText('Try this')}>
                {note.test.map((step) => (
                  <Row key={step}>{step}</Row>
                ))}
              </Section>
            )}
          </details>
        ))}
      </div>
    </Dialog>
  )
}
