import { leaveOutPayments } from '../src/shared/payments'

// True in the Microsoft Store package. Tests set HQ_STORE_APP to see the same version elsewhere.
export const storeVersion = process.windowsStore === true || process.env.HQ_STORE_APP === '1'
if (storeVersion) leaveOutPayments()
