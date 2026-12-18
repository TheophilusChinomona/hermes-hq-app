import type { ShellPhase, ShellSize } from './shells'

export type LiveView =
  | { kind: 'terminal'; name: string; detail: string; upload: boolean }
  | { kind: 'desktop'; name: string; control: boolean }
  | { kind: 'browser'; name: string; url: string; control: boolean }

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
  | { action: 'resize'; size: ShellSize }
  | { action: 'screen'; bytes: ArrayBuffer }
  | { action: 'click' | 'wheel'; x: number; y: number }
  | { action: 'ack'; bytes: number; invalid?: boolean }

export type LiveInput = { profile: string; page: string; input: LiveAction }
export type LiveData =
  | { kind: 'status'; message: string; phase: ShellPhase; reset?: boolean }
  | { kind: 'paths'; value: string }
  | { kind: 'output'; data: Uint8Array }
  | { kind: 'frame'; data: Uint8Array; width: number; height: number; url: string; fallback: boolean }
  | { kind: 'display'; type: 'open' | 'close' }
  | { kind: 'pixels'; data: ArrayBuffer }
export type LivePacket = { page: string; data: LiveData }
