// The Microsoft Store does not let a personal developer account ask for card details,
// so that version of HQ leaves out saved cards, wallets and paying for orders.
// The main process and each window set this once, before anything else runs.
let available = true
export const paymentsAvailable = () => available
export function leaveOutPayments() {
  available = false
}
export const noPayments = 'Payments aren’t available in the Microsoft Store version of HQ.'
