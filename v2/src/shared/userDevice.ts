/** Whether one Bot on another machine may use this Mac. Distinct from Device Access, which shares Mac services. */
export interface UserDeviceView {
  /** The gateway can ask, or an answer is already saved for this Bot. */
  offered: boolean
  mode?: 'unset' | 'on' | 'off'
  gateway?: string
}
export type UserDeviceOps = {
  userDevice: [{ profile: string; action: 'status' } | { profile: string; action: 'set'; on: boolean }, UserDeviceView]
}
