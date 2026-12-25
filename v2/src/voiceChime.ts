import { onConversationSpeaker } from './audioDevices'
import { get } from './store'

/** The live voice is connected and listening. It plays where the conversation does. */
export function playConnectedChime() {
  const chime = new Audio(new URL('../assets/voice-connected.wav', import.meta.url).href)
  const output = onConversationSpeaker(chime)
  chime.onended = chime.onerror = output.release
  const play = () => void chime.play().catch(output.release)
  if (get().prefs.speaker) void output.ready.then(play)
  else play()
}
