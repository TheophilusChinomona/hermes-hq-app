// Used only in exported, offline HTML. The report itself is always scriptless.
document.querySelector('form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const password = document.querySelector('input')
  const error = document.querySelector('[role=alert]')
  const bytes = (name) => Uint8Array.from(atob(document.body.dataset[name]), (c) => c.charCodeAt(0))
  try {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(password.value),
      'PBKDF2',
      false,
      ['deriveKey'],
    )
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: bytes('salt'), hash: 'SHA-256', iterations: 600000 },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    )
    const contents = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes('iv') }, key, bytes('report'))
    const frame = document.createElement('iframe')
    frame.title = 'Dashboard report'
    frame.setAttribute('sandbox', '')
    frame.srcdoc = new TextDecoder().decode(contents)
    document.body.replaceChildren(frame)
  } catch {
    error.textContent = 'Check your password and the report file.'
    password.focus()
  }
})
