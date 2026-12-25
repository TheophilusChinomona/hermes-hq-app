import { uiText } from '../shared/localization'
import { Dialog, Row, Section } from './ui'

/** The steps in macOS's own words. An app can't place a widget itself. */
export const desktopSteps = (name: string) =>
  [
    'Control-click an empty spot on your desktop.',
    'Choose Edit Widgets.',
    'Find HQ, then drag a Tile in the size you want to the desktop.',
    'Control-click the new widget, choose Edit “Tile”, and choose “{name}”.',
  ].map((step) => uiText(step).replace('{name}', () => name))

export function AddToDesktop({ name, close }: { name: string; close: () => void }) {
  return (
    <Dialog
      header
      label={uiText('Add to Desktop')}
      className="add-to-desktop"
      onClose={close}
      footer={
        <button className="primary" data-focus onClick={close}>
          {uiText('Done')}
        </button>
      }
    >
      <div className="dialog-body">
        <p>
          {uiText('A Tile widget shows this tile as it last looked in HQ, and opens it when you click it.')}
        </p>
        <Section title={uiText('“{name}” on Your Desktop').replace('{name}', () => name)}>
          {desktopSteps(name).map((step, at) => (
            <Row key={step} leading={<strong className="muted">{at + 1}</strong>}>
              {step}
            </Row>
          ))}
        </Section>
        <p className="hint">{uiText('Its pictures for each widget size are being drawn now.')}</p>
      </div>
    </Dialog>
  )
}
