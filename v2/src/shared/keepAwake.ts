export type AwakeReason = 'screen' | 'reply' | 'voice' | 'note' | 'microphone'
/** 'display' keeps the screen on. 'app' lets it turn off but keeps HQ running. */
export type AwakeLevel = 'display' | 'app'
export type AwakeRequest = { token: string; reason: AwakeReason; level?: AwakeLevel }

/** Out of sight, only sound goes on. A picture or a reply nobody can see needs no lit screen. */
export const awakeLevel = (reason: AwakeReason, visible: boolean): AwakeLevel | undefined =>
  visible ? 'display' : reason === 'screen' || reason === 'reply' ? undefined : 'app'
