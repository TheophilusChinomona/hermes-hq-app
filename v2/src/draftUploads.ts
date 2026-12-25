import { create } from 'zustand'
import type { Attachment, DesktopEvent } from './shared/types'

type Progress = Pick<Attachment, 'upload' | 'uploadPercent'>
/** Files of drafts that are on their way to the gateway, by attachment. The drafts themselves are not touched. */
export const useDraftUploads = create<Record<string, Progress>>(() => ({}))

export function noteDraftUpload({ file, state, percent }: Extract<DesktopEvent, { kind: 'draftUpload' }>) {
  const all = useDraftUploads.getState()
  if (state && state !== 'uploaded')
    return useDraftUploads.setState({ [file]: { upload: state, uploadPercent: percent } })
  if (!(file in all)) return
  const { [file]: _done, ...rest } = all
  useDraftUploads.setState(rest, true)
}
