import unlock from './unlock-report.js?raw'
import tokens from '../tokens.css?inline'
import styling from './nativeTile.css?inline'

export function reportDocument(markup: string) {
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src ' +
    "'none'; style-src 'unsafe-inline'" +
    '"><style>' +
    tokens +
    styling +
    '*{box-sizing:border-box}body{font:1rem system-ui;margin:auto;max-width:960px}section{min-height:0!important}.native-tile{height:auto}.native-tile header{display:block}</style>' +
    markup
  )
}
export function protectedEnvelope(nonce: string, iv: string, salt: string, data: string) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-src 'self' about:; form-action 'none'; base-uri 'none'">
  <title>Protected report</title>
  <style>body{margin:0;display:grid;place-items:center;height:100vh;font:1rem system-ui;color-scheme:light dark}iframe{width:100%;height:100%;border:0}input,button{padding:.6em;font:inherit}</style>
  <body data-iv="${iv}" data-salt="${salt}" data-report="${data}">
  <form><h1>Protected report</h1><label>Password <input type="password" required autocomplete="off"></label>
  <button>Open report</button><p role="alert"></p></form><script nonce="${nonce}">${unlock}</script>`
}
