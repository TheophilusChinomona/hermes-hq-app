"""Export a local comparison from the fictional iPhone workspace tests."""
import argparse
import base64
import html
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("previous", type=Path)
parser.add_argument("current", nargs='+', type=Path)
parser.add_argument("--out", type=Path, default=Path("release/HQ-iOS-review.html"))
args = parser.parse_args()


def load(run):
    folder = run / 'screenshots'
    return {a['suggestedHumanReadableName'].split('_')[0]: folder/a['exportedFileName']
            for test in json.loads((folder/'manifest.json').read_text())
            for a in test['attachments'] if not a['isAssociatedWithFailure'] and a['exportedFileName'].endswith('.png')}


old = load(args.previous)
new = {}
for run in args.current:
    new.update(load(run))

pairs = [
    ('Tasks', 'More → Tasks', 'tasks', 'Light Tasks'),
    ('Kanban', 'More → Kanban', 'kanban', 'Light Kanban'),
    ('More', 'More', 'More', 'Light more'),
    ('Chat actions', 'Chat → •••', 'Menu', 'Chat actions'),
    ('Chat', 'Bots → Ivy', 'Chat', 'Light chat'),
    ('Jobs', 'Jobs', 'Jobs', 'Light jobs'),
    ('Settings', 'More → Settings', 'settings', 'Light Settings'),
]
extras = [
    ('Capture', 'Tasks → Add task', 'Task saved', 'Upcoming'),
    ('Board controls', 'Kanban → New Task or Assignees', 'Blocked by default', 'Assignees'),
    ('Filtered list', 'Kanban → Unassigned → Show list', 'Light Kanban', 'Kanban list'),
    ('Inspector', 'Chat → ⋯ → Inspector → Library', 'Inspector', 'Library'),
    ('Dark mode', 'Tasks and Kanban', 'Dark Tasks', 'Dark Kanban'),
    ('Navigation', 'More and Chat', 'Dark more', 'Dark chat'),
    ('Dark controls', 'Jobs and Settings', 'Dark jobs', 'Dark Settings'),
    ('iPhone SE', 'Tasks · Reduce Motion enabled', 'Small Light Tasks', 'Small Dark Tasks'),
    ('iPad', 'The board opens on the left while Tasks stays open on the right.', 'iPad Tasks', 'iPad Kanban'),
]


def capture(path, label):
    b64 = base64.b64encode(path.read_bytes()).decode('ascii')
    return f'<figure><figcaption>{html.escape(label)}</figcaption><img src="data:image/png;base64,{b64}" alt="{html.escape(label)}" /></figure>'


nav, sections = [], []
for item in pairs + extras:
    title, route, left, right = item
    compare = item in pairs
    first = old if compare else new
    if left not in first or right not in new:
        print(f'Omitted {title} — missing capture')
        continue
    anchor = 'view-' + str(len(nav))
    nav.append(f'<a href="#{anchor}">{title}</a>')
    labels = {'Blocked by default': 'New task', 'Small Light Tasks': 'Light', 'Small Dark Tasks': 'Dark',
              'Task saved': 'Inline entry', 'Light Kanban': 'All assignees', 'Kanban list': 'Unassigned · Blocked'}
    shots = capture(first[left], 'Previous build' if compare else labels.get(left, left)) + capture(new[right], 'New preview' if compare else labels.get(right, right))
    sections.append(f'<section id="{anchor}"><h2>{title}</h2><p>{route}</p><div>{shots}</div></section>')
if not sections:
    raise SystemExit('No complete capture pairs')
args.out.parent.mkdir(parents=True, exist_ok=True)
args.out.write_text('''<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>HQ · iOS preview</title>
<style>
*{box-sizing:border-box}html{color-scheme:light dark}body{margin:0;background:light-dark(#f5f5f5,#101010);color:light-dark(#1c1c1c,#f5f5f5);font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
main{max-width:1100px;margin:auto;padding:0 24px}header{padding:40px 0 22px}h1,h2,p,figure{margin:0}h1{font-size:clamp(28px,5vw,44px);letter-spacing:-.04em;line-height:1.25}h2{font-size:26px;letter-spacing:-.025em}
p{color:light-dark(#626262,#bdbdbd)}nav{background:light-dark(#f5f5f5,#101010);border-bottom:1px solid #8885;display:flex;gap:8px;overflow-x:auto;position:sticky;top:0;padding:8px 0;z-index:1}a{color:inherit;text-decoration:none;white-space:nowrap;background:#8882;padding:10px 14px;font-size:14px;font-weight:550;border-radius:12px}a:hover,a:focus-visible{background:#167ada;color:white}
section{padding:28px 0 44px;border-bottom:1px solid #8884;scroll-margin:60px}div{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:26px;margin:16px auto 0}
figure{text-align:center}figcaption{font-weight:600;font-size:15px;margin:0 0 14px}img{max-height:78vh;max-width:100%;border-radius:clamp(12px,3vw,28px);box-shadow:0 0 0 1px #8884,0 6px 28px #0001}
@media(max-width:580px){div{gap:12px}main{padding:0 12px}figcaption{font-size:13px}section{padding:18px 0 26px}}
</style><main><header><h1>HQ for iOS</h1><p>Simulator preview · Fictional gateway and conversations</p></header><nav aria-label="Screens">'''
                    + ''.join(nav) + '</nav>' + ''.join(sections) + '</main></html>')
print(f'{len(sections)} pairs saved to {args.out}')
