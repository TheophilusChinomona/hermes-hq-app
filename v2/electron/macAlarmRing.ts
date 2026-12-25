import { Notification, shell } from 'electron'
import { execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'

const tone = '/System/Library/Sounds/Glass.aiff'
const longest = 10 * 60_000
/** A notification with Stop and a sound that repeats until someone stops it. */
export function ringAlarm(
  alarm: { title: string; kind: 'alarm' | 'timer' },
  words: { alarm: string; timer: string; stop: string },
  stopped: () => void,
  open: () => void,
  silent = false,
) {
  let over = false
  let playing: ChildProcess | undefined
  let pause: ReturnType<typeof setTimeout> | undefined
  const play = () => {
    if (over || silent) return
    if (!existsSync(tone)) {
      shell.beep()
      pause = setTimeout(play, 1500)
      return
    }
    playing = execFile('/usr/bin/afplay', [tone], (error) => {
      if (error && !over) shell.beep()
      if (!over) pause = setTimeout(play, 500)
    })
  }
  const notice = Notification.isSupported()
    ? new Notification({
        title: alarm.title,
        body: alarm.kind === 'timer' ? words.timer : words.alarm,
        silent: true,
        timeoutType: 'never',
        actions: [{ type: 'button', text: words.stop }],
      })
    : undefined
  const finish = () => {
    if (over) return
    over = true
    clearTimeout(limit)
    clearTimeout(pause)
    playing?.kill()
    notice?.close()
    stopped()
  }
  const limit = setTimeout(finish, longest)
  notice?.once('action', finish)
  notice?.once('close', finish)
  notice?.once('click', () => {
    finish()
    open()
  })
  // Notifications are off for HQ. Its list of alarms has Stop too.
  notice?.once('failed', open)
  if (!notice) open()
  notice?.show()
  play()
  return finish
}
