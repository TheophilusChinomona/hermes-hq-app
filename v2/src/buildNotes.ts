import { readBuildNotes } from './shared/buildNotes'

// vite.config.ts puts release-notes/mac-*.json here, so the list opens offline and describes the installed build.
declare const __MAC_RELEASE_NOTES__: unknown[]
export const buildNotes = readBuildNotes(
  typeof __MAC_RELEASE_NOTES__ === 'undefined' ? [] : __MAC_RELEASE_NOTES__,
)
