// Match HermesKit NotificationText on iPhone and iPad. The synthetic examples
// in tests/support/notification-preview.json are shared with the native tests.
// Alerts mask the source before Markdown can change a key or truncate its value,
// then mask the plain text again in case formatting separated the label and value.

// A random-looking run: letters and digits together, 16 or more in a row. Words, paths, model and bundle ids
// don't have one, so a vendor prefix on its own ("sk-learn-…", "hf_transfer_…") never marks text private.
const random = (text: string) => /\d/.test(text) && /[A-Za-z]/.test(text) && /[A-Za-z0-9]{16,}/.test(text)
const TOKENS = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g, // OpenAI, Anthropic, OpenRouter, DeepSeek
  /(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{20,}/g, // Stripe
  /(?<![A-Za-z0-9])(?:xai-|gsk_|pplx-|r8_|hf_)[A-Za-z0-9]{20,}/g, // xAI, Groq, Perplexity, Replicate, Hugging Face
  /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{20,})/g, // GitHub, GitLab
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35}/g, // Google
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, // AWS access key ids
]
const JWT_ALL = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g
const REDACTED = '••••'
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g
// Shapes specific enough to mask as they are: Telegram bot tokens and SendGrid keys; Discord bot tokens with a random run.
const TELEGRAM = /(?<![0-9])[0-9]{8,10}:[A-Za-z0-9_-]{30,}/g
const SENDGRID = /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g
const DISCORD = /(?<![A-Za-z0-9_-])[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27,40}/g
const NPM = /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g
const AUTH_HEADER =
  /(authorization["']?\s*[:=]\s*["']?(?:basic|bearer|token|digest|negotiate|ntlm|apikey|key)\s+)([^\s"'`,;]+)/gi
const BEARER_ANY = /(?<![A-Za-z0-9_])(bearer\s+)([A-Za-z0-9._~+/-]{20,}=*)/gi
// `-u user:pass` and `--password …`: a quoted value is masked whole (spaces, and to the end when never closed).
const ARG = String.raw`("[^"]*"?|'[^']*'?|[^\s"']+)`
const CLI_USER =
  /(?<!\S)(-u|--user)(\s+|=)(?:"([^\s:"]+):([^"]*)("?)|'([^\s:']+):([^']*)('?)|([^\s:"']+):([^\s"']+))/g
const CLI_FLAG = new RegExp(
  String.raw`(?<!\S)(--(?:password|passwd|pass|passphrase|token|api-key|apikey|secret|client-secret|auth-token|access-token))(=|\s+)` +
    ARG,
  'g',
)
// The short flag whose value is the password: mysql -pS3cret (and its kin), mongo/sshpass/registry logins' -p, redis-cli -a.
const CLI_SHORT = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])((?:mysql[A-Za-z0-9_-]*|mariadb[A-Za-z0-9_-]*|mongo(?:sh|dump|restore|import|export)?|sshpass|(?:docker|podman|nerdctl|buildah|skopeo|oras)\s+login|helm\s+registry\s+login)\b[^\n|;&]{0,200}?\s-p|redis-cli\b[^\n|;&]{0,200}?\s-a)([ \t]*)` +
    ARG,
  'g',
)
// htpasswd -b (batch mode): the password is the command's last argument.
const HTPASSWD = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])(htpasswd\b[^\n|;&]{0,200}?\s-[A-Za-z]*b[A-Za-z]*\b[^\n|;&]{0,300}\s)("[^"]*"?|'[^']*'?|[^\s"'|;&]+)(?=[ \t]*(?:[|;&\n]|$))`,
  'g',
)
// user:password@ in any URL (the user may be empty; the password runs to the host's @), and a bare token as the user.
const URL_PASSWORD = /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s/:@?#]*):([^\s/?#]*)@/gi
const URL_TOKEN = /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^\s/:@?#]{8,})@/gi
const QUERY_SECRET =
  /([?&#](?:access_token|refresh_token|id_token|auth_token|session_token|token|api_key|apikey|key|secret|client_secret|password|passwd|pass|pwd|auth|jwt|code|sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token)=)[^&\s#]+/gi
// A value: quoted (any length, across lines; a quote never closed runs to the end of the text) or one run up to
// whitespace. A bare run is judged up to the punctuation that ends a value ("us," in "keyboard: us, …"), but a
// password or other credential is masked to the whitespace (Xy7&kL9;pQ2zR); what a kept value holds is scanned again.
const VALUE = String.raw`(?:"([^"]+)("?)|'([^']+)('?)|([^\s"'\x60<>]+))`
// "The API key is 4f9a…", "the password was hunter2".
const PROSE = new RegExp(
  String.raw`(?<![A-Za-z0-9_])(api[ _-]?key|access[ _-]?key|secret[ _-]?key|access[ _-]?token|auth[ _-]?token|password|passwd|passcode|passphrase|token|secret)(\s+(?:is|was)\s*:?\s+)` +
    VALUE,
  'gi',
)
const KEY = String.raw`(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{0,40}?(?:pass|pw|secret|token|key|auth|credential|sig)[A-Za-z0-9_.-]{0,40})`
// "password = correct horse battery staple": after `:` or a spaced `=`, a password written as words (see phrase).
const PASSPHRASE = new RegExp(
  KEY + String.raw`(["']?(?:[ \t]*:[ \t]*|[ \t]+=[ \t]*|=[ \t]+))([^\s"'\x60<>][^\n<\x60]*)`,
  'gi',
)
// key: value and KEY=value (env lines, YAML, JSON, headers), for any key naming a credential; secretKeyKind decides.
const ASSIGNMENT = new RegExp(KEY + String.raw`(["']?\s*[:=]\s*)` + VALUE, 'gi')
const STRONG_KEYS = new Set(
  `password passwd passphrase passcode secret secrets credential credentials apikey accesskey
privatekey secretkey authtoken accesstoken refreshtoken idtoken sessiontoken clientsecret
bearertoken`.split(/\s+/),
)
const PASSWORD_KEYS = new Set(['password', 'passwd', 'passphrase', 'passcode'])
const WEAK_KEYS = new Set(`token tokens key keys auth authorization bearer signature sig`.split(/\s+/))
// Words a password-named key is followed by in prose ("Password: the one you set", "password: required").
const PROSE_WORDS = new Set(
  `the a an i we you your my our their his her its it this that these those same not no none null
nil true false yes required optional hidden redacted empty blank unset unchanged provided
needed missing see use is was are be will should must can set reset changed stored saved sent
and or in on at for from with of to if when only also still just now here there below above as
by via`.split(/\s+/),
)

/** What a key names: a password (any literal value is masked, paths too), another credential (masked unless a
 *  path), a token or key (masked only when the value looks opaque), or nothing. */
function secretKeyKind(key: string): 'password' | 'strong' | 'weak' | '' {
  const caps = !/[a-z]/.test(key)
  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const pairs = parts.slice(1).map((part, index) => parts[index] + part)
  const last = parts[parts.length - 1] ?? ''
  if (
    parts.some((part) => PASSWORD_KEYS.has(part)) ||
    last === 'pass' ||
    last === 'pw' ||
    (last === 'pwd' && parts.length > 1) ||
    (caps && parts.some((part) => /(password|passwd)$/.test(part)))
  )
    return 'password'
  if (
    [...parts, ...pairs].some((part) => STRONG_KEYS.has(part)) ||
    (caps && parts.some((part) => part.endsWith('secret')))
  )
    return 'strong'
  return parts.some((part) => WEAK_KEYS.has(part)) || (caps && parts.some((part) => part.endsWith('token')))
    ? 'weak'
    : ''
}
const opaque = (value: string) =>
  random(value) ||
  (value.length >= 16 && /^[A-Fa-f0-9]+$/.test(value)) ||
  (value.length >= 20 && /^[A-Za-z0-9_./+=-]+$/.test(value)) ||
  (value.length >= 12 && [/[a-z]/, /[A-Z]/, /[0-9]/].filter((shape) => shape.test(value)).length >= 2)
// A variable or lookup names where the secret is ($DB_PASS, ${TOKEN}, process.env.X), not the secret itself.
const reference = (value: string) =>
  /^(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$|\$\(|\$\{\{|process\.env\.|os\.(?:getenv|environ))/.test(value)
const filePath = (value: string) =>
  /^(?:~|\.{1,2})?\/[A-Za-z0-9._/-]*$/.test(value) && !value.split('/').some(random)
const TRAIL = /[.,;:)\]}]+$/
/** A credential's value as an alert shows it: masked, or as written when it isn't one. */
function maskValue(kind: string, value: string, quoted: boolean): string {
  const trail = quoted ? '' : (TRAIL.exec(value)?.[0] ?? '')
  const core = value.slice(0, value.length - trail.length)
  if (!kind || !/[A-Za-z0-9]/.test(core) || reference(core)) return value
  if (
    kind === 'weak'
      ? !opaque(core) || filePath(core)
      : (!quoted && PROSE_WORDS.has(core.toLowerCase())) || (kind === 'strong' && filePath(core))
  )
    return value
  return REDACTED + trail
}
/** A VALUE match rebuilt, its value masked, or kept and scanned again (a kept run can hold the next key=value). */
function valued(
  depth: number,
  kind: string,
  double?: string,
  doubleEnd?: string,
  single?: string,
  singleEnd?: string,
  bare?: string,
): string {
  const quoted = (quote: string, content: string, end = '') => {
    const shown = maskValue(kind, content, true)
    return quote + (shown === content ? assignments(content, depth + 1) : shown) + end
  }
  if (double !== undefined) return quoted('"', double, doubleEnd)
  if (single !== undefined) return quoted("'", single, singleEnd)
  const value = bare ?? '',
    head = /^[^,;&]*/.exec(value)![0]
  if (kind === 'password' || kind === 'strong') {
    // A reference, path, word or mask before the punctuation is kept (the rest is its own text); a credential runs on.
    if (head && maskValue(kind, head, false) === head)
      return head + assignments(value.slice(head.length), depth + 1)
    return maskValue(kind, value, false)
  }
  return maskValue(kind, head, false) + assignments(value.slice(head.length), depth + 1)
}
function assignments(text: string, depth = 0): string {
  // A single unbroken value can itself contain thousands of assignments.
  // Keep a bound on nested rescans and omit an undecided tail.
  if (!text || depth >= 32) return text ? REDACTED : ''
  return text.replace(
    ASSIGNMENT,
    (_match, key, join, double, doubleEnd, single, singleEnd, bare) =>
      key + join + valued(depth, secretKeyKind(key), double, doubleEnd, single, singleEnd, bare),
  )
}
/** Where a password written as words ends: two or more words, none reading as prose ("and", "the", "(…"), up to one
 *  that ends a clause. 0 when it is one word (ASSIGNMENT's) or none. */
function phrase(value: string): number {
  let end = 0,
    words = 0
  for (const match of value.matchAll(/\S+/g)) {
    const word = match[0],
      core = word.replace(/[.,;:!?)\]}]+$/, '')
    if (!/[A-Za-z0-9]/.test(core) || PROSE_WORDS.has(core.toLowerCase()) || /^[([{]/.test(word)) break
    words++
    end = match.index! + core.length
    if (core !== word) break
  }
  return words >= 2 ? end : 0
}
/** A quoted or bare argument masked in place ("-p pw", '--password "a b"'), or null when it names no secret. */
function argument(value: string): string | null {
  const quote = /^["']/.test(value) ? value[0] : '',
    closed = quote && value.length > 1 && value.endsWith(quote)
  const content = quote ? value.slice(1, closed ? -1 : undefined) : value
  if (!/[A-Za-z0-9]/.test(content) || content.startsWith('-') || reference(content)) return null
  return quote ? quote + REDACTED + (closed ? quote : '') : REDACTED
}

/** Keys, tokens and passwords in notification text, masked in place: vendor keys, Telegram/Discord/npm/SendGrid tokens, JWTs, private keys, Authorization headers and bearer tokens,
 *  `-u user:pass` and `--password …` arguments, passwords and tokens in URLs, credential query values, "the API key is
 *  …" and every key: value or KEY=value whose key names a credential (secretKeyKind). */
export function redactPrivate(text: string): string {
  let out = text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(JWT_ALL, REDACTED)
    .replace(TELEGRAM, REDACTED)
    .replace(SENDGRID, REDACTED)
    .replace(DISCORD, (match) => (random(match) ? REDACTED : match))
  for (const shape of [...TOKENS, NPM])
    out = out.replace(shape, (match) => (random(match) ? REDACTED : match))
  out = out
    .replace(AUTH_HEADER, (match, head: string, value: string) =>
      /[A-Za-z0-9]/.test(value) ? head + REDACTED : match,
    )
    .replace(BEARER_ANY, `$1${REDACTED}`)
    .replace(
      CLI_USER,
      (
        _match,
        flag: string,
        gap: string,
        doubleUser?: string,
        _doubleSecret?: string,
        doubleEnd?: string,
        singleUser?: string,
        _singleSecret?: string,
        singleEnd?: string,
        user?: string,
      ) =>
        flag +
        gap +
        (doubleUser !== undefined
          ? `"${doubleUser}:${REDACTED}${doubleEnd}`
          : singleUser !== undefined
            ? `'${singleUser}:${REDACTED}${singleEnd}`
            : `${user}:${REDACTED}`),
    )
    .replace(CLI_FLAG, (match, flag: string, gap: string, value: string) => {
      const shown = argument(value)
      return shown === null ? match : flag + gap + shown
    })
    .replace(CLI_SHORT, (match, flag: string, gap: string, value: string) => {
      const shown = argument(value)
      return shown === null ? match : flag + gap + shown
    })
    .replace(HTPASSWD, (match, head: string, value: string) => {
      const shown = argument(value)
      return shown === null ? match : head + shown
    })
    .replace(URL_PASSWORD, (match, head: string, password: string) =>
      password ? `${head}:${REDACTED}@` : match,
    )
    .replace(URL_TOKEN, (match, head: string, token: string) =>
      opaque(token) ? `${head}${REDACTED}@` : match,
    )
    .replace(QUERY_SECRET, `$1${REDACTED}`)
    // Prose is only masked where the value can't be a word: quoted, opaque, or a password with a digit or symbol.
    .replace(
      PROSE,
      (
        match,
        key: string,
        joint: string,
        double?: string,
        doubleEnd?: string,
        single?: string,
        singleEnd?: string,
        bare?: string,
      ) => {
        const core = bare === undefined ? (double ?? single ?? '') : bare.replace(TRAIL, '')
        const hide =
          bare === undefined ||
          opaque(core) ||
          (/pass/i.test(key) && /[^A-Za-z]/.test(core) && core.length >= 4)
        return hide ? key + joint + valued(0, 'password', double, doubleEnd, single, singleEnd, bare) : match
      },
    )
    .replace(PASSPHRASE, (match, key: string, joint: string, value: string) => {
      const end = secretKeyKind(key) === 'password' ? phrase(value) : 0
      return end ? key + joint + REDACTED + value.slice(end) : match
    })
  return assignments(out)
}

const PREVIEW_MAX = 180
const SOURCE_MAX = 4000
const FENCE = /^\s*(`{3,}|~{3,})/
const RULE = /^([-*_]\s*){3,}$/
const TABLE_RULE = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/
const BLOCK_TAGS = /<\/?(?:br|p|div|li|ul|ol|tr|table|h[1-6]|blockquote|details|summary|pre)\b[^>]*>/gi
const TAGS =
  /<\/?(?:a|b|i|u|s|em|strong|span|sup|sub|small|code|kbd|mark|del|ins|thead|tbody|td|th)\b[^>]*>/gi
// Emphasis and tags outside inline code; `__init__` in backticks stays as written.
const inline = (text: string) =>
  text
    .replace(BLOCK_TAGS, ' ')
    .replace(TAGS, '')
    .replace(/(\*\*|__)(?=\S)([^\n]+?)(?<=\S)\1/g, '$2')
    .replace(/(?<![A-Za-z0-9_*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![A-Za-z0-9_*])/g, '$1')
    .replace(/(?<![A-Za-z0-9_])_(?=\S)([^_\n]+?)(?<=\S)_(?![A-Za-z0-9_])/g, '$1')
    .replace(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, '$1')

/** Markdown as plain text: code blocks are "[code]", images "[image]", links their words. A heading ends
 *  with ":" and a list item or table row with "." when more follows, so one line still reads as sentences. */
function plainText(markdown: string): string {
  const lines: { text: string; end: string }[] = []
  let fence = ''
  for (const raw of String(markdown ?? '')
    .slice(0, SOURCE_MAX)
    .replace(/\r\n?/g, '\n')
    .split('\n')) {
    const open = FENCE.exec(raw)
    if (fence) {
      if (
        open &&
        open[1][0] === fence[0] &&
        open[1].length >= fence.length &&
        !raw.trim().slice(open[1].length).trim()
      )
        fence = ''
      continue
    }
    if (open) {
      fence = open[1]
      lines.push({ text: '[code]', end: '' })
      continue
    }
    let line = raw.trim(),
      end = ''
    if (!line || RULE.test(line) || TABLE_RULE.test(line)) continue
    line = line.replace(/^(>\s?)+/, '')
    if (/^#{1,6}\s+/.test(line)) {
      line = line.replace(/^#{1,6}\s+/, '')
      end = ':'
    } else if (/^([-*+]|\d{1,3}[.)])\s+/.test(line)) {
      line = line.replace(/^([-*+]|\d{1,3}[.)])\s+/, '').replace(/^\[[ xX]\]\s+/, '')
      end = '.'
    } else if (line.startsWith('|')) {
      line = line
        .replace(/^\||\|$/g, '')
        .trim()
        .replace(/\s*\|\s*/g, ' · ')
      end = '.'
    }
    lines.push({ text: line, end })
  }
  return lines
    .map((line, index) =>
      index < lines.length - 1 && line.end && !/[.!?:;,…]$/.test(line.text)
        ? line.text + line.end
        : line.text,
    )
    .join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[image]')
    .replace(/<img\b[^>]*>/gi, '[image]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '$1')
    .split(/(`[^`\n]+`)/)
    .map((part, index) => (index % 2 ? part.slice(1, -1) : inline(part)))
    .join('')
}

/** At most `max` characters, cut at a word when one ends in the last 40%, with an ellipsis. */
function clip(text: string, max = PREVIEW_MAX): string {
  if (text.length <= max) return text
  let cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  if (space >= max * 0.6) cut = cut.slice(0, space)
  return cut.replace(/[\s,.;:!?\-–—]+$/, '') + '…'
}

/** A reply, question or result as its alert shows it: plain text, secrets masked, one line, clipped. */
export function notificationPreview(markdown: string, max = PREVIEW_MAX): string {
  return clip(
    redactPrivate(plainText(redactPrivate(String(markdown ?? ''))))
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  )
}
