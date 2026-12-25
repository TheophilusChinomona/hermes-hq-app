import type { ShellPhase, ShellSize } from './shells'

export type LiveView =
  | { kind: 'terminal'; shell: string; name: string; detail: string; upload: boolean }
  | { kind: 'desktop'; name: string; control: boolean }
  | { kind: 'browser'; name: string; url: string; control: boolean }

// Every live shell on the gateway, and one open here that has ended.
export type ShellTab = {
  id: string
  title: string
  detail: string
  agent: boolean
  attached: boolean
  // This page is connected to it. Another one asks before it is taken over.
  open: boolean
  // Still running on the gateway, as far as the last list says.
  live: boolean
  // Changes when the same shell is taken over again.
  run: number
}

export type LiveAction =
  | {
      action:
        | 'start'
        | 'disconnect'
        | 'retry'
        | 'snapshot'
        | 'upload'
        | 'reload'
        | 'stopLoading'
        | 'back'
        | 'forward'
    }
  | { action: 'keys' | 'type' | 'press' | 'navigate'; value: string }
  | { action: 'tabs' | 'newShell' }
  | { action: 'takeShell' | 'endShell' | 'hideShell'; value: string }
  | { action: 'resize'; size: ShellSize }
  | { action: 'screen'; bytes: ArrayBuffer }
  | { action: 'copyAddress' | 'openAddress' }
  | { action: 'click' | 'wheel'; x: number; y: number }
  | { action: 'ack'; bytes: number; invalid?: boolean }

// A terminal page holds several shells. The action is for the one named.
export type LiveInput = { profile: string; page: string; input: LiveAction; shell?: string }
export type LiveData =
  | { kind: 'status'; message: string; phase: ShellPhase; reset?: boolean }
  | { kind: 'paths'; value: string }
  | { kind: 'shells'; tabs: ShellTab[]; front?: string; error?: string }
  | { kind: 'output'; data: Uint8Array }
  | { kind: 'frame'; data: Uint8Array; width: number; height: number; url: string; fallback: boolean }
  | { kind: 'display'; type: 'open' | 'close' }
  | { kind: 'pixels'; data: ArrayBuffer }
  | { kind: 'tab'; tab: string }
  | { kind: 'tools'; feed: string; events: import('./clawTools').ClawToolEvent[] }
export type LivePacket = { page: string; data: LiveData; shell?: string }
