import { parseArgs } from 'node:util'

export function macArch(args = process.argv.slice(2), fallback = process.env.HQ_MAC_ARCH ?? process.arch) {
  const { values } = parseArgs({ args, options: { arch: { type: 'string' } }, strict: false })
  const arch = values.arch ?? fallback
  if (arch !== 'arm64' && arch !== 'x64') throw Error('Choose --arch=arm64 or --arch=x64 for the Mac build.')
  return arch
}

export function macTarget(arch, minimum = '13.0') {
  return (arch === 'x64' ? 'x86_64' : 'arm64') + '-apple-macosx' + minimum
}
