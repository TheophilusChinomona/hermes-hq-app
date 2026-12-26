import { createSocket, type Socket } from 'node:dgram'
import { networkInterfaces } from 'node:os'

// The Mac asks its own dns-sd. Windows and Linux have no such command, so this
// asks the network itself. On Windows an ordinary port keeps the Windows
// firewall from asking a question; answers come straight back to it. On Linux
// Avahi only answers mDNS queries sent from port 5353 with TTL 255, bound to
// the wildcard address with address reuse, so Linux uses that path.
const pointer = 12
const text = 16
type Label = string[]
type Answer = { name: Label; type: number; at: number; end: number }

const same = (a: Label, b: Label) =>
  a.length === b.length && a.every((label, i) => label.toLowerCase() === b[i].toLowerCase())

export function question(name: Label, type: number) {
  const parts = name.flatMap((label) => {
    const bytes = Buffer.from(label)
    return [Buffer.from([bytes.length]), bytes]
  })
  // The top bit of the class asks for an answer to this address only.
  return Buffer.concat([
    Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...parts, Buffer.from([0, 0, type, 0x80, 1]),
  ])
}

function readName(packet: Buffer, start: number): { name: Label; next: number } {
  const name: Label = []
  let at = start, next = 0
  for (let steps = 0; steps < 128; steps++) {
    const size = packet.readUInt8(at)
    if (size >= 0xc0) {
      next ||= at + 2
      at = packet.readUInt16BE(at) & 0x3fff
    } else if (size > 63) break
    else if (!size) return { name, next: next || at + 1 }
    else {
      if (at + 1 + size > packet.length) break
      name.push(packet.toString('utf8', at + 1, at + 1 + size))
      at += 1 + size
    }
  }
  throw Error('bad name')
}
function answers(packet: Buffer): Answer[] {
  if (!(packet.readUInt8(2) & 0x80)) return []
  let at = 12
  for (let left = packet.readUInt16BE(4); left > 0; left--) at = readName(packet, at).next + 4
  const found: Answer[] = []
  for (let left = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10); left > 0; left--) {
    const { name, next } = readName(packet, at)
    const type = packet.readUInt16BE(next), start = next + 10
    at = start + packet.readUInt16BE(next + 8)
    if (at > packet.length) throw Error('bad answer')
    found.push({ name, type, at: start, end: at })
  }
  return found
}
function fields(packet: Buffer, { at, end }: Answer) {
  const found: Record<string, string> = Object.create(null)
  while (at < end) {
    const stop = Math.min(end, at + 1 + packet[at])
    const pair = packet.toString('utf8', at + 1, stop), equals = pair.indexOf('=')
    // The first of two with one name counts.
    if (equals > 0 && !(pair.slice(0, equals) in found)) found[pair.slice(0, equals)] = pair.slice(equals + 1)
    at = stop
  }
  return found
}

const group = { address: '224.0.0.251', port: 5353 }
function interfaces() {
  return Object.values(networkInterfaces()).flatMap((all) =>
    (all ?? []).filter((one) => one.family === 'IPv4' && !one.internal).map((one) => one.address))
}

/** Every service of this kind that answers in time, with the details it publishes about itself. */
export async function localServices(
  service: string, signal: AbortSignal, wait = 2600, to = group, from = interfaces(), linuxBindPort = 5353,
): Promise<{ name: string; fields: Record<string, string> }[]> {
  const kind = service.split('.')
  const found = new Map<string, { name: string; fields?: Record<string, string> }>()
  const sockets: Socket[] = []
  const timers: NodeJS.Timeout[] = []
  const send = (socket: Socket, packet: Buffer) => socket.send(packet, to.port, to.address, () => {})
  const linux = process.platform === 'linux'
  const addresses = from.slice(0, 16)
  let discover = (_packet: Buffer) => {}
  let rejectBind: (error: Error) => void = () => {}
  const bindFailure = new Promise<never>((_, reject) => {
    rejectBind = reject
  })

  if (linux) {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    sockets.push(socket)
    let bound = false
    socket.on('error', (error) => {
      if (bound) return
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') return rejectBind(error)
      const busy = new Error(
        `Could not search for nearby gateways: UDP port ${linuxBindPort} is already in use. ` +
          'Close the app using it and try again.',
        { cause: error },
      ) as NodeJS.ErrnoException
      busy.code = 'EADDRINUSE'
      rejectBind(busy)
    })
    socket.on('message', (packet) => {
      try {
        const all = answers(packet)
        for (const answer of all)
          if (answer.type === pointer && same(answer.name, kind)) {
            const { name } = readName(packet, answer.at)
            const label = name[0]
            if (!same(name.slice(1), kind) || !label || found.has(label) || found.size >= 12) continue
            if (label.length > 100 || /[\x00-\x1f\x7f]/.test(label)) continue
            found.set(label, { name: label })
            if (!all.some((other) => other.type === text && same(other.name, name)))
              discover(question(name, text))
          }
        for (const answer of all) {
          const row = answer.type === text && same(answer.name.slice(1), kind) && found.get(answer.name[0])
          if (row) row.fields = fields(packet, answer)
        }
      } catch { /* Not an answer this can read. */ }
    })
    // Send once per interface, one after another: changing the multicast
    // interface while an earlier send is still queued can send both out of the
    // last interface. Fall back to the default route for loopback and unusual
    // interfaces.
    let sending: Promise<void> = Promise.resolve()
    discover = (packet) => {
      sending = sending.then(
        () =>
          new Promise<void>((resolve) => {
            const queue = [...addresses]
            let sent = false
            const next = () => {
              const address = queue.shift()
              if (!address) {
                if (!sent) try { send(socket, packet) } catch { /* It never opened. */ }
                return resolve()
              }
              try {
                socket.setMulticastInterface(address)
                sent = true
                socket.send(packet, to.port, to.address, () => next())
              } catch {
                next()
              }
            }
            next()
          }),
      )
    }
    socket.bind(linuxBindPort, () => {
      bound = true
      try { socket.setMulticastTTL(255) } catch { /* Not supported here. */ }
      for (const address of addresses) {
        try { socket.addMembership(group.address, address) } catch { /* It is gone again. */ }
      }
      discover(question(kind, pointer))
    })
    timers.push(setTimeout(() => discover(question(kind, pointer)), wait / 3))
  } else {
    for (const address of addresses) {
      const socket = createSocket('udp4')
      sockets.push(socket)
      socket.on('error', () => {}) // An adapter that is off, or a virtual one.
      socket.on('message', (packet) => {
        try {
          const all = answers(packet)
          for (const answer of all)
            if (answer.type === pointer && same(answer.name, kind)) {
              const { name } = readName(packet, answer.at)
              const label = name[0]
              if (!same(name.slice(1), kind) || !label || found.has(label) || found.size >= 12) continue
              if (label.length > 100 || /[\x00-\x1f\x7f]/.test(label)) continue
              found.set(label, { name: label })
              if (!all.some((other) => other.type === text && same(other.name, name))) send(socket, question(name, text))
            }
          for (const answer of all) {
            const row = answer.type === text && same(answer.name.slice(1), kind) && found.get(answer.name[0])
            if (row) row.fields = fields(packet, answer)
          }
        } catch { /* Not an answer this can read. */ }
      })
      socket.bind(0, address, () => {
        try { socket.setMulticastInterface(address) } catch { /* It is gone again. */ }
        send(socket, question(kind, pointer))
      })
      timers.push(setTimeout(() => {
        try { send(socket, question(kind, pointer)) } catch { /* It never opened. */ }
      }, wait / 3))
    }
  }
  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        if (signal.aborted) return resolve()
        signal.addEventListener('abort', () => resolve(), { once: true })
        timers.push(setTimeout(resolve, wait))
      }),
      bindFailure,
    ])
    return [...found.values()].flatMap((row) => (row.fields ? [{ name: row.name, fields: row.fields }] : []))
  } finally {
    timers.forEach(clearTimeout)
    for (const socket of sockets) try { socket.close() } catch { /* It never opened. */ }
  }
}
