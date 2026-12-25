import { create } from 'zustand'

/** The message whose words are being read, and whether any sound has started. */
export type Reading = { key: string; id: string; phase: 'preparing' | 'speaking' }
/** Which message a reading belongs to. A voice preview belongs to none. */
export type ReadingMark = Pick<Reading, 'key' | 'id'>
export const useReadAloud = create<{ reading?: Reading }>(() => ({}))

export const beginReading = (mark?: ReadingMark) =>
  useReadAloud.setState({ reading: mark && { key: mark.key, id: mark.id, phase: 'preparing' } })
export function readingStarted() {
  const { reading } = useReadAloud.getState()
  if (reading?.phase === 'preparing') useReadAloud.setState({ reading: { ...reading, phase: 'speaking' } })
}
export function endReading() {
  if (useReadAloud.getState().reading) useReadAloud.setState({ reading: undefined })
}
