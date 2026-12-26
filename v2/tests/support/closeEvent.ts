// Node versions without the DOM CloseEvent need it for DisplayChannel's close callback.
const scope = globalThis as unknown as {
  CloseEvent?: new (type: string, init?: { code?: number; reason?: string; wasClean?: boolean }) => Event
}
if (typeof scope.CloseEvent === 'undefined')
  scope.CloseEvent = class CloseEvent extends Event {
    code: number
    reason: string
    wasClean: boolean
    constructor(type: string, init: { code?: number; reason?: string; wasClean?: boolean } = {}) {
      super(type)
      this.code = init.code ?? 0
      this.reason = init.reason ?? ''
      this.wasClean = init.wasClean ?? false
    }
  }
