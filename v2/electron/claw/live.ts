import { row, screen, type Page } from './page'
import { browserHome } from './liveBrowser'
import { desktops } from './liveDesktop'
import { terminals } from './terminal'
export async function liveWorkspace(p: Page) {
  if (!p.writable() || !p.wire.allows('admin', '')) {
    p.group('Live workspace', [
      row(
        'Management access required',
        'Allow changes and request management access when signing in to this gateway.',
      ),
    ])
    return
  }
  p.group('Live workspace', [
    p.can('browser.request', 'admin') &&
      row(
        'Browser',
        'Start or stop a browser, choose a profile and open tabs',
        p.link('Browser', browserHome()),
      ),
    p.can('desktop.observe', 'admin') &&
      row(
        'Desktop',
        'Watch or control the host, a node or a cloud worker',
        p.link('Desktop', screen('Desktop', desktops)),
      ),
    p.can('terminal.list', 'admin') || p.can('terminal.open', 'admin')
      ? row('Terminal', 'Connect to a gateway shell', p.link('Terminal', screen('Terminal', terminals)))
      : undefined,
  ])
}
