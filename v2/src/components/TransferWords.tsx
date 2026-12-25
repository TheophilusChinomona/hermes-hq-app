import { uiText } from '../shared/localization'
import { transferAmount, type Transfer } from '../transfers'
import { formatBytes } from './Message'

export function TransferWords({ row }: { row: Transfer }) {
  const amount = transferAmount(row, formatBytes)
  const words = row.name ? uiText('Downloading %@…').replace('%@', () => row.name!) : uiText('Downloading…')
  // The amount changes many times a second. A screen reader hears that it started.
  return (
    <span>
      {words}
      {amount && <span aria-hidden> {amount}</span>}
    </span>
  )
}
