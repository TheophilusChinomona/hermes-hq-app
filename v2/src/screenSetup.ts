import { modal } from './store'

// A setup request made while watching. The draft belongs to the main window, so it opens there.
let waiting: string | undefined

/** Open Bot's computer in this window with the setup review already showing. */
export function openScreenSetup(profile: string) {
  waiting = profile
  modal('computer', profile)
}
export function takeScreenSetup(profile: string) {
  const asked = waiting === profile
  waiting = undefined
  return asked
}
