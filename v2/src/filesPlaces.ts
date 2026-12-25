import { get, guardWorkspace, navigate, set, workProfile } from './store'

export type FilesView = { page: 'library' | 'changes'; at: number }

export const filesDetails: Record<string, string> = {
  artifacts: 'Pages, pictures and files your Bots made',
  review: 'Git changes in a working folder',
}

let visits = 0
// Artifacts and Changes are parts of the Files page, each with its own pin.
export function openFilesPlace(page: FilesView['page']) {
  guardWorkspace(() => {
    set({ filesView: { page, at: ++visits } })
    // A group has no working folder, so Changes opens on the working Bot.
    navigate('files', page === 'changes' ? workProfile() : undefined)
    if (get().workspace?.page !== 'files') set({ filesView: undefined })
  })
}
