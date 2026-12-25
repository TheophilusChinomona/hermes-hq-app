import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import { Resvg } from '@resvg/resvg-js'
import jsQR from 'jsqr'
import { codesIn } from '../src/qrCodes'
import { copyScreenKeys } from '../src/shared/computer'

function picture(values: string[], paper = 'white', ink = 'black') {
  const codes = values.map((value, index) =>
    `<g transform="translate(${40 + index * 330} 60)">` +
    renderToStaticMarkup(createElement(QRCodeSVG, { value, size: 280, bgColor: paper, fgColor: ink, marginSize: 4 })) + '</g>')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${40 + values.length * 330}" height="400"><rect width="100%" height="100%" fill="${paper}"/>${codes.join('')}</svg>`
  const { pixels, width, height } = new Resvg(svg).render()
  return { data: new Uint8ClampedArray(pixels), width, height }
}

test('a PC without a code reader finds every QR code in a picture', () => {
  const link = 'hermes://connect?url=https%3A%2F%2Fhq.example.com%3A8443'
  assert.deepEqual(codesIn(jsQR, picture([link])), [link])
  assert.deepEqual(codesIn(jsQR, picture(['one', 'https://example.com/two', 'three'])).sort(), ['https://example.com/two', 'one', 'three'])
  // Light on dark, as a terminal prints it.
  assert.deepEqual(codesIn(jsQR, picture([link], '#111', '#eee')), [link])
  assert.deepEqual(codesIn(jsQR, picture([])), [])
})

test('the keys that copy part of the screen are the ones this computer has', () => {
  assert.equal(copyScreenKeys('darwin'), '⌃⇧⌘4')
  assert.equal(copyScreenKeys('win32'), 'Windows+Shift+S')
})
