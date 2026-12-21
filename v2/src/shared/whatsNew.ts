// Keep the ID stable across maintenance builds, as on iPhone and iPad.
export const highlightsRelease = '2.0'

export function launchHighlights(seen: string | undefined, returning: boolean, occupied: boolean) {
  if (seen === highlightsRelease) return 'skip'
  if (!returning) return 'stamp'
  return occupied ? 'skip' : 'show'
}
