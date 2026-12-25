export type VoiceHelpIcon = 'talk' | 'interrupt' | 'chat' | 'away' | 'mic' | 'pause'

/** The first conversation is introduced with these rows alone. */
export const introRows = 4
/** The rows of How Voice Works, in order. "%@" is the bot's name. */
export function voiceHelp(
  mic: 'memo' | 'dictate',
  sendOnRelease: boolean,
): { icon: VoiceHelpIcon; title: string; body: string }[] {
  return [
    { icon: 'talk', title: 'Just Talk', body: 'Pause when you’re done, and %@ answers out loud.' },
    {
      icon: 'interrupt',
      title: 'Interrupt Anytime',
      body: 'Start talking or click the stop button to cut in.',
    },
    {
      icon: 'chat',
      title: 'It’s all in the chat',
      body: 'What you say and what %@ answers appear in the chat as messages.',
    },
    {
      icon: 'away',
      title: 'Keeps Going in the Background',
      body: 'Switch chats or apps and the conversation carries on. Locking your Mac or quitting HQ stops it.',
    },
    mic === 'memo'
      ? {
          icon: 'mic',
          title: 'Voice Memos',
          body: sendOnRelease
            ? 'Click and hold the mic and talk, then let go to send. A quick click records hands-free. Click Stop when you’re done.'
            : 'Click and hold the mic and talk. Letting go stops it, so you can play it back before you send. A quick click records hands-free.',
        }
      : {
          icon: 'mic',
          title: 'Dictation',
          body: sendOnRelease
            ? 'Click and hold the mic and speak, then let go to send. A quick click dictates hands-free. Click Finish to edit, or send right away.'
            : 'Click and hold the mic and speak. Letting go puts your words in the message box to edit. A quick click dictates hands-free.',
        },
    {
      icon: 'pause',
      title: 'If a Conversation Pauses',
      body: 'Two minutes of silence or a lost connection pauses the conversation. Click Resume above the message field. Copy Details shows what went wrong.',
    },
  ]
}
