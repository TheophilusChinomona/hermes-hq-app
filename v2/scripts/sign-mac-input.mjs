// Sign only the Electron portion. Workspace and the extensions have their own sandbox grants.
import { registerPlistCompatHook, entitlementsForFile } from './package.mjs'

registerPlistCompatHook()
const { sign } = await import('@electron/osx-sign')
if (!process.env.HQ_PREVIEW_SIGNING_SHA1) throw Error('Use the beta signing command.')
await sign({
  app: process.argv[2],
  platform: 'darwin',
  identity: process.env.HQ_PREVIEW_SIGNING_SHA1,
  continueOnError: false,
  preAutoEntitlements: false,
  preEmbedProvisioningProfile: false,
  optionsForFile: (path) => entitlementsForFile(path),
})
