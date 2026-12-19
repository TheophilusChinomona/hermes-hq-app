import { indexEntry, type Batch } from './utilityIndex'

self.onmessage = ({ data: { mode, rows } }: MessageEvent<Batch>) => {
  self.postMessage(rows.map((row) => indexEntry(mode, row)))
}
