import assert from 'node:assert/strict'
import { test } from 'node:test'
import { storeFolder } from '../electron/windowsDesktop'

test('a Store package keeps its AppData in its own folder', () => {
  const local = 'C:\\Users\\sam\\AppData\\Local'
  const program = 'C:\\Program Files\\WindowsApps\\HQ.HQ2_2.0.47.0_x64__rh7k8x4a1gxng\\HQ 2 Preview.exe'
  assert.equal(storeFolder(program, local), local + '\\Packages\\HQ.HQ2_rh7k8x4a1gxng\\LocalCache')
  assert.equal(storeFolder('C:\\Users\\sam\\AppData\\Local\\Programs\\HQ 2 Preview\\HQ 2 Preview.exe', local), undefined)
  assert.equal(storeFolder(program, undefined), undefined)
})
