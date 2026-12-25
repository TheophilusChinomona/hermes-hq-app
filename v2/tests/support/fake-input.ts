import type { Page } from 'playwright'

export async function fakeInput(page: Page, delayed = false) {
  await page.evaluate((delayed) => {
    const root = document.documentElement
    const audio = new AudioContext()
    const oscillator = audio.createOscillator()
    oscillator.frequency.value = 341
    // `data-quiet` on the page silences the room without closing the microphone.
    const room = audio.createGain()
    oscillator.connect(room)
    oscillator.start()
    let requests = 0
    const tracks: MediaStreamTrack[] = []
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      async value() {
        requests++
        const source = audio.createMediaStreamDestination()
        room.connect(source)
        tracks.push(...source.stream.getTracks())
        root.dataset.mics = String(requests)
        if (delayed)
          await new Promise((resolve) => root.addEventListener('grant-test-mic', resolve, { once: true }))
        return source.stream
      },
    })
    root.dataset.live = '0'
    setInterval(() => {
      room.gain.value = root.dataset.quiet === 'true' ? 0 : 1
      root.dataset.live = String(tracks.filter((t) => t.readyState === 'live').length)
    }, 40)
  }, delayed)
}
