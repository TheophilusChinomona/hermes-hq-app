// Split only for opt-in recovery so finished sentences are never replayed.
export function spokenParts(text: string, recover: boolean) {
  const segments = recover
    ? [...new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text)].map((s) => s.segment)
    : [text]
  return segments
    .flatMap((s) => s.match(/[\s\S]{1,1600}(?:\s+|$)|[\s\S]{1,1600}/g) ?? [])
    .filter((s) => s.trim())
}
