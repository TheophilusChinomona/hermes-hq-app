export type RecordingMime = 'audio/webm' | 'audio/mp4' | 'audio/wav'

export function recordingMime(raw: string): RecordingMime {
  switch (raw.split(';')[0].trim().toLowerCase()) {
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'audio/mp4'
    case 'audio/wav':
      return 'audio/wav'
    case 'audio/webm':
      return 'audio/webm'
    default:
      throw Error('Unsupported recording format.')
  }
}

// Some Chromium builds advertise Opus but reject it at construction or start.
// Recorder events are queued tasks. Install listeners in the same turn as start.
export function startRecorder(stream: MediaStream) {
  if (typeof MediaRecorder === 'undefined') return
  for (const mimeType of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', '']) {
    try {
      if (mimeType && MediaRecorder.isTypeSupported?.(mimeType) === false) continue
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorder.start(200)
      return recorder
    } catch {
      // Try the next container, then the platform default.
    }
  }
}
