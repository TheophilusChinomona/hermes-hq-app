import type { Lesson } from '../voiceLessons'

/** The words of the iPhone app's tips on a Mac. "%@" is the bot's name. */
export function voiceTip(tip: Exclude<Lesson, 'intro'>, mic: 'memo' | 'dictate') {
  switch (tip) {
    case 'nowHold':
      return {
        title: 'Now Click and Hold to Record',
        body: 'Click and hold the mic and talk, then let go to send.',
      }
    case 'holdToRecord':
      return {
        title: 'Click and Hold to Record',
        body: 'Next time, click and hold the mic and let go to send.',
      }
    case 'talk':
      return {
        title: 'Talk with %@',
        body:
          mic === 'memo'
            ? 'Click the waveform to talk out loud. Click and hold the mic for a voice memo.'
            : 'Click the waveform to talk out loud. Click and hold the mic to dictate.',
      }
  }
}
