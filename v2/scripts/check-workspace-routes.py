"""Check every Mac URL scheme against the actual native destination table."""
import json
import subprocess
import tempfile
from pathlib import Path

from workspace import BASE, REV, SOURCE

native = BASE / 'native'
source = (native / 'WorkspaceRoute.swift').read_text()
groups = json.loads((native / 'places.json').read_text())
places = [key for group in groups.values() for key in group]
assert len(set(places)) == len(places)
claw = {key for key in places if key.startswith('openclaw:')}
navigator = subprocess.check_output(['git', '-C', SOURCE, 'show',
                                     REV + ':App/Settings/SettingsNavigator+OpenClaw.swift'], text=True)
cases = {line.split('"')[1] for line in navigator.splitlines()
         if line.strip().startswith('case "openclaw:') and '": ' in line}
assert cases == claw, cases.symmetric_difference(claw)
assert 'gateway' in places and 'workspace-gateways' in places
assert source.count('"hqbot-workspace"') == 1
source = source.replace('[/* HQ_BOT_PLACES */]', json.dumps(places))

with tempfile.TemporaryDirectory() as folder:
    tmp = Path(folder)
    for scheme in ('hqbot-workspace', 'hqbot-preview2-workspace', 'hqbot-local2-workspace'):
        route = source.replace('"hqbot-workspace"', json.dumps(scheme))
        (tmp / 'WorkspaceRoute.swift').write_text(route)
        (tmp / 'main.swift').write_text('import Foundation\nlet scheme = ' + json.dumps(scheme) + r'''
for id in WorkspaceLink.places {
    for foreign in ["hqbot-workspace", "hqbot-preview2-workspace", "hqbot-local2-workspace"] where foreign != scheme {
        precondition(WorkspaceLink.destination(URL(string: foreign + "://open/" + id)!) == nil)
    }
    let url = URL(string: scheme + "://open/" + id)!
    precondition(WorkspaceLink.destination(url) == id)
    if id.hasPrefix("openclaw:") {
        precondition(WorkspaceLink.needsOpenClaw(id))
        precondition(WorkspaceLink.pageID(id) == id.replacingOccurrences(of: ":", with: "-"))
    } else {
        precondition(!WorkspaceLink.needsOpenClaw(id))
        precondition(WorkspaceLink.pageID(id) == id)
    }
}
for bad in ["open/home?account=other", "open/../settings", "open//home", "open:443/tasks",
            "other/home", "open/home#file", "me@open/terminal", "open/%68ome", "open/unknown",
            "open/openclaw:files?path=x", "open/settings/", "open/tasks/new"] {
    precondition(WorkspaceLink.destination(URL(string: scheme + "://" + bad)!) == nil)
}
precondition(WorkspaceLink.destination(URL(string: "other://open/tasks")!) == nil)
print("Checked", WorkspaceLink.places.count, "routes and invalid links for", scheme)
''')
        subprocess.run(['swiftc', '-D', 'HQ_WORKSPACE_ROUTE_TEST', 'WorkspaceRoute.swift',
                        'main.swift', '-o', 'routes'], cwd=tmp, check=True)
        subprocess.run([tmp / 'routes'], cwd=tmp, check=True)
