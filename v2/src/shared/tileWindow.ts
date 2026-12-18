import type { Dashboard } from './dashboard'

// The detached renderer only sees presentation data, never a pin, a file
// path, a session ID, an approval, or a gateway reference.
export type ReportItem = { title: string; owner: string; data?: Dashboard; html?: string; error?: boolean }
export type ReportPage = { name: string; dark: boolean; contrast: boolean; items: ReportItem[] }
export type WindowRequest =
  { id: string; action: 'open' | 'close' | 'check' } | { id: string; action: 'show'; page: ReportPage }
