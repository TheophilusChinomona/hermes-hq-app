// A conversation that nobody is in gives the microphone back. The iPhone uses the same two limits.
export const silenceLimit = 120_000
export const mutedAwayLimit = 600_000

export type TalkIdle = { heardAt: number; mutedAwayAt?: number }

export function talkIdle(
  state: TalkIdle,
  { now, muted, waiting, away }: { now: number; muted: boolean; waiting: boolean; away: boolean },
): TalkIdle & { reason?: 'silence' | 'muted' } {
  // Only quiet time while it waits for the person counts.
  const heardAt = muted || waiting ? now : state.heardAt
  // So does a long mute, but not while the Bot is still working on a request.
  const mutedAwayAt = muted && away && !waiting ? (state.mutedAwayAt ?? now) : undefined
  const reason =
    now - heardAt >= silenceLimit
      ? 'silence'
      : mutedAwayAt !== undefined && now - mutedAwayAt >= mutedAwayLimit
        ? 'muted'
        : undefined
  return { heardAt, mutedAwayAt, reason }
}
