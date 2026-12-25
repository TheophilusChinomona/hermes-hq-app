import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import { powershell } from './powershell'

// A program the Store package starts keeps its new folders and settings inside that package, hidden
// from the person's own terminal and deleted with HQ. Windows itself can start it as if from the Start menu.
const script = `$start = New-CimInstance -ClientOnly -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 }
$made = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:HQ_START; CurrentDirectory = $env:HQ_START_IN; ProcessStartupInformation = $start }
if ($made.ReturnValue -ne 0) { throw "Windows could not start it ($($made.ReturnValue))." }`

// A command from another Store package is a link that only lstat can see.
const present = (file: string) => !!lstatSync(file, { throwIfNoEntry: false })

/** The full path of the Hermes command. Windows won't search HQ's own list of folders for it. */
export function hermesProgram(bin: string, path = '', exists: (file: string) => boolean = present) {
  if (win32.isAbsolute(bin)) return exists(bin) ? bin : undefined
  for (const dir of path.split(';')) {
    const file = win32.join(dir.trim().replace(/^"(.*)"$/, '$1'), bin + (/\.exe$/i.test(bin) ? '' : '.exe'))
    if (win32.isAbsolute(file) && exists(file)) return file
  }
}

export const startLine = (program: string, profile: string) =>
  `"${program}" --profile ${profile} gateway attach --json --start`

export async function startOutsideStore(program: string, profile: string, cwd: string, run = powershell) {
  await run(script, { HQ_START: startLine(program, profile), HQ_START_IN: cwd }, 30_000)
}

/** Asks until Hermes answers, because nothing reports back from a program Windows started. */
export async function untilAnswered<T>(ask: () => Promise<T>, deadline: number, signal?: AbortSignal,
  pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))) {
  for (;;) {
    signal?.throwIfAborted()
    try {
      return await ask()
    } catch (error) {
      if (Date.now() + 1500 >= deadline) throw error
      await pause(1500)
    }
  }
}
