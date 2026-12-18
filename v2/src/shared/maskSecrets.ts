export const maskSecrets=(s:string)=>s
  .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,'[private key]')
  .replace(/(?:\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:\s*)[^\n]*/gi,'[private header]')
  .replace(/\b(?:bearer|basic)\s+[-\w./+=~]+/ig,'[credentials]')
  .replace(/\b(?:sk-(?:proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[\w.-]{8,}/g,'[key]')
  .replace(/\beyJ[\w_-]{3,}\.[\w_-]{3,}\.[\w_-]{3,}/g,'[token]')
  .replace(/((?:^|\b)(?:[\w-]{0,32}[_-])?(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|password|passcode|pwd|verification code|one[- ]time code|otp|pin)["']?\s*(?:is\s+|[:=]\s*))(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,'$1[redacted]')
  .replace(/\bhttps?:\/\/[^/\s:@]+:[^/\s]*@/gi,'https://[private]@')
