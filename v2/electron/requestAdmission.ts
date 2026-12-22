// Auth refresh and SSH admission can wait after a view has been covered.
// Keep the guard attached to retries and sample it just before dispatch.
export type GuardedRequestInit = RequestInit & { current?: () => boolean }
export function checkRequest(init: RequestInit) {
  const current = (init as GuardedRequestInit).current
  if (current && !current()) throw Error('The request is no longer current.')
}
