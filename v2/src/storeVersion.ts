import { leaveOutPayments } from './shared/payments'

// Loaded before anything draws, so no screen shows a payment choice first.
if (window.hq?.storeApp) leaveOutPayments()
