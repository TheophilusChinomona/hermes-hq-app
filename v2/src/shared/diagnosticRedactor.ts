// What leaves this Mac through Diagnostics keeps an error's own words and loses recognizable private
// values. The rules and their order match the iPhone app's DiagnosticRedactor.
const mask = '[redacted]'
const limit = 64 * 1024
const quoted = [
  String.raw`(?<!\\)"(?:[^"\\]|\\[\s\S])*"`,
  String.raw`(?<!\\)'(?:[^'\\]|\\[\s\S])*'`,
  '“[^“”]*”',
  '‘[^‘’]*’',
  '`[^`]*`',
  String.raw`\\"(?:[^"\\]|\\[^"])*\\"`,
].join('|')
const unclosed =
  String.raw`(?<!\\)"[^"]*$|(?<!\\)'[^']*$|“[^”]*$|‘[^’]*$|` + '`[^`]*$' + String.raw`|\\"[^"]*$`
const keys =
  'password|passwd|pwd|passphrase|secret|token|api[ _-]?key|x-api-key|private_key|credentials?|signature|sig|ticket|otp|session|sessionid|sid|authorization|cookie'
const pem =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g
const quotedRun = new RegExp(quoted, 'g')
const content = new RegExp(
  String.raw`(\\?["'](?:text|content|body|prompt|transcript|delta|input|output|arguments)\\?["'][ \t\r\n]*:[ \t\r\n]*)(?:(${quoted})|([\[{]))`,
  'gi',
)
const header = /\b((?:Proxy-Authorization|Authorization|Set-Cookie|Cookie)[ \t]*:[ \t]*)[^\r\n]*/gi
const userInfo = /\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s/?#@"'<>`“”‘’]*@/gi
const query =
  /((?:^|[^\w/])\/[^\s"'<>`“”‘’?#]*|\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s"'<>`“”‘’?#]*)([?#])[^\s"'<>`“”‘’)]+/gi
const assigned = new RegExp(
  String.raw`(\b[A-Za-z0-9_]*?(?:${keys})(?:\\?["'])?[ \t\r\n]*[:=][ \t\r\n]*)(?:${quoted}|${unclosed}|\[redacted\]|[^\s,;"'` +
    '`' +
    String.raw`}\]\)\\]+)`,
  'gi',
)
const bearer = /\b(Bearer)[ \t]+(?:\[redacted\]|[^\s,;"'`}\])]+)/gi
const scheme = /\b(Basic|Token)[ \t]+([A-Za-z0-9+/._~-]{12,}=*)/gi
const provider =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|[rs]k_(?:live|test)_[A-Za-z0-9]{20,}|(?:xai-|gsk_|pplx-|r8_|hf_)[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{8,}|AIza[0-9A-Za-z_-]{35}|(?:AKIA|ASIA)[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{2,1024}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)\b/g
const longRun = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|[A-Za-z0-9]{24,}/gi

function requote(run: string, inner: string) {
  const edge = run.startsWith('\\') ? 2 : 1
  return run.slice(0, edge) + inner + run.slice(run.length - edge)
}
/** A content key's array or object, to its closing bracket. A bracket inside a string doesn't count. */
function bracketEnd(text: string, start: number) {
  let depth = 0
  for (let at = start; at < text.length; at++) {
    const char = text[at]
    if (char === '"') {
      at++
      while (at < text.length && text[at] !== '"') at += text[at] === '\\' ? 2 : 1
    } else if (char === '[' || char === '{') depth++
    else if ((char === ']' || char === '}') && --depth === 0) return at + 1
  }
  return text.length
}
function redactContent(text: string) {
  let out = ''
  let last = 0
  content.lastIndex = 0
  for (let match = content.exec(text); match; match = content.exec(text)) {
    const prefix = match[1]
    const end = match[2] ? match.index + match[0].length : bracketEnd(text, match.index + prefix.length)
    out += text.slice(last, match.index) + prefix + (match[2] ? requote(match[2], mask) : mask)
    last = content.lastIndex = end
  }
  return out + text.slice(last)
}
function once(input: string) {
  let text = input.replace(pem, mask)
  // Long quoted text in an error is echoed input, not the error's own words.
  text = text.replace(quotedRun, (run) =>
    run.length - (run.startsWith('\\') ? 4 : 2) > 80 ? requote(run, mask) : run,
  )
  text = redactContent(text)
    .replace(header, '$1' + mask)
    .replace(userInfo, '$1' + mask + '@')
    .replace(query, '$1$2' + mask)
    .replace(assigned, '$1' + mask)
    .replace(bearer, '$1 ' + mask)
  // "Token expired" and "Basic auth" are words. A credential has a digit, padding or mixed case.
  text = text.replace(scheme, (all, name: string, value: string) =>
    /\d/.test(value) || value.endsWith('=') || (/[a-z]/.test(value) && /[A-Z]/.test(value.slice(1)))
      ? name + ' ' + mask
      : all,
  )
  text = text.replace(provider, mask)
  return text.replace(longRun, (run) =>
    run.includes('-') ||
    (/\d/.test(run) && /[a-z]/i.test(run)) ||
    (run.length >= 32 && /^[0-9a-f]+$/i.test(run))
      ? mask
      : run,
  )
}
function openQuote(text: string, cut: boolean) {
  const opens = cut ? '"\'“‘`' : '"“‘`'
  const closes = cut ? '"\'”’`' : '"”’`'
  let at = text.length - 1
  while (at >= 0 && !closes.includes(text[at])) at--
  if (at < 0 || !opens.includes(text[at])) {
    at++
    while (at < text.length && !opens.includes(text[at])) at++
  }
  return at < text.length && text.length - at - 1 >= 80 ? text.slice(0, at + 1) + mask : text
}
export function redactDiagnostic(input: string) {
  const cut = input.length > limit
  let text = input.slice(0, limit)
  for (let pass = 0; pass < 4; pass++) {
    const safe = once(text)
    if (safe === text) break
    text = safe
  }
  return openQuote(text, cut)
}
/** A log line can also name this account, a gateway or a file. */
export function redactLogLine(input: string) {
  return (
    redactDiagnostic(input)
      .replace(/\b(https?|wss?):\/\/(?!127\.0\.0\.1|localhost)[^\s/"'<>)]+/gi, '$1://[address]')
      .replace(/(\/Users|\/home)\/[^/\s"'<>]+/g, '$1/[name]')
      .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip === '127.0.0.1' ? ip : '[address]'))
      .replace(
        /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|DNS:|Host:)(\s*)(?!\[)[\w-]+(?:\.[\w-]+)+/gi,
        '$1$2[address]',
      )
      // Eight groups, or a shortened address. A clock time has neither.
      .replace(
        /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:)+(?::[0-9a-f]{1,4})+)(?![\w:])/gi,
        '[address]',
      )
      .replace(/\b[\w.-]+\.(?:ts\.net|local|lan|home\.arpa|agents\.nousresearch\.com)\b/gi, '[address]')
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
  )
}
