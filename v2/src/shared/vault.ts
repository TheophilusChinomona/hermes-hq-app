export type VaultKind = 'login' | 'payment' | 'address'
export const vaultFields = {
  login: {
    identifier_type: 'Sign-in method',
    identifier: 'Username, email or phone',
    password: 'Password',
    otp_secret: 'One-time password seed',
  },
  payment: {
    card_number: 'Card number',
    cardholder_name: 'Name on card',
    exp_month: 'Expiration month',
    exp_year: 'Expiration year',
    cvc: 'Security code',
    billing_postal_code: 'Billing postal code',
  },
  address: {
    address_line1: 'Street address',
    address_line2: 'Apartment or suite',
    city: 'City',
    state: 'State or region',
    postal_code: 'Postal code',
    country: 'Country',
  },
} as const
export const requiredFields: Record<VaultKind, string[]> = {
  login: ['identifier', 'identifier_type', 'password'],
  payment: ['card_number', 'exp_month', 'exp_year', 'cvc'],
  address: ['address_line1', 'city', 'postal_code', 'country'],
}
export function websiteOrigin(raw: unknown) {
  if (
    typeof raw !== 'string' ||
    raw.length > 2048 ||
    /[\x00-\x20\\*?#%]/.test(raw) ||
    !/^https:\/\/[^/]+\/?$/i.test(raw)
  )
    return
  try {
    const url = new URL(raw)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hostname.endsWith('.') ||
      raw.includes('@') ||
      url.pathname !== '/'
    )
      return
    return url.origin
  } catch {
    return
  }
}
export type VaultRecord = { kind: VaultKind; label: string; origin: string; secret: Record<string, string> }
export type VaultChange =
  | { action: 'add'; record: VaultRecord }
  | { action: 'update'; id: string; record: VaultRecord }
  | { action: 'remove'; id: string }
  | { action: 'enable' | 'disable' | 'lock'; name: string }
  | { action: 'unlock'; name: string; password: string }
export type VaultQuery = { profile: string; edit?: VaultChange & { revision: string } }
export type VaultOps = {
  vault: [VaultQuery, import('../../electron/vault').VaultView]
  onePassword: [
    import('../../electron/onePassword').ManagerQuery,
    import('../../electron/onePassword').ManagerResponse,
  ]
}
