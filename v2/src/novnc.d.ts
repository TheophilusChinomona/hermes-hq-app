declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(root: HTMLElement, channel: object, options?: { shared?: boolean })
    viewOnly: boolean
    scaleViewport: boolean
    resizeSession: boolean
    showDotCursor: boolean
    focusOnClick: boolean
    sendKey(keysym: number, code: string, down?: boolean): void
    disconnect(): void
    focus(): void
  }
}
