"""Verify the optional compact projection on disposable, offline Hermes source."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CHECKS = ROOT / 'docs/parity-v2/checks'


def check(source, report):
    original = source / 'gateway/session_controls.py'
    if hashlib.sha256(original.read_bytes()).hexdigest() not in {
        '7dc73fb68452be8587b497bdd6197b29165264fe5597f4abfd8ce7d29708e1a1',  # v1.0.4
        'f0bbe8b047953d10610636986ff01826b9bc1b9e439c6b2391ef244b30308d2a',  # v1.0.5 and v1.0.6
        '1539078f58a4d7cc47b49ca362f4c764ece14ed32e62850b2dbbb0bcf926d0c4',  # v1.0.7
        'a1e19942961ea547a39608ac0e372b9365f1ad70bd47ece8eba6c4a7c9b45355',  # v1.0.8
        '07de6a2c7d89fd63abca9a9fdd299e8c8ef134b3e78c8efdce85c2d2efcc6c96',  # v1.1.0
    }:
        raise ValueError('Expected reviewed Hermes v1.0.4 through v1.1.0 session controls')
    with TemporaryDirectory(prefix='hq-compact-source-') as temp:
        target = Path(temp)
        # Bootstrap uses its resolved file location as the first import root.
        # Copy it alongside the patched package, then link the other import roots.
        for f in source.iterdir():
            if f.name == 'gateway':
                shutil.copytree(f, target / f.name, ignore=shutil.ignore_patterns('__pycache__', '*.pyc'))
            elif f.name == 'hermes_bootstrap.py':
                shutil.copyfile(f, target / f.name)
            elif not f.name.startswith('.') and (f.is_dir() or f.suffix == '.py'):
                (target / f.name).symlink_to(f.resolve())
        subprocess.run(['git', 'apply', ROOT / 'native/hermes-compact-history.patch'], cwd=target, check=True)
        rows = [
            dict(role='user', display_kind='model_switch',
                 content='[System: The active model for this chat has changed to oak via provider demo. From this point PRIVATE_TEXT]'),
            dict(role='user', display_kind='hidden', content='PRIVATE_TEXT'),
        ]

        def step(name, call, value, **flags):
            rows.append(dict(role='tool', name=name, timestamp=len(rows), tool_call_id=call,
                             content=json.dumps(value), **flags))

        task = dict(id='t1', title='Sample', rev=2, notes='PRIVATE_TEXT')
        step('tasks_add', 'task', task)
        step('tasks_add', 'dup', task)
        step('tasks_add', 'dup', task)
        step('tasks_add', 'protected', task, display_content=None)
        step('tasks_add', 'archived', task, archived=True)
        step('tasks_add', 'partial', task, truncated=True)
        step('tasks_add', 'hidden', task, display_kind='hidden')
        step('tasks_offer', 'offer', dict(offer=dict(
            id='o1', list='Paper', tasks=[task], why='Sample plan', meta='PRIVATE_TEXT')))
        step('todo', 'failed', dict(ok=False, error='PRIVATE_TEXT'))
        step('order_card', 'order', dict(ok=True, url='PRIVATE_TEXT'))
        step('unknown', 'other', task)
        with TemporaryDirectory(prefix='hq-display-check-') as work:
            env = dict(HOME=work, TMPDIR=work, PATH='/usr/bin:/bin:/opt/homebrew/bin', LANG='en_US.UTF-8')
            output = subprocess.check_output([target / 'venv/bin/python', '-IB', CHECKS / 'project.py', target],
                                             cwd=work, env=env, input=json.dumps(rows), text=True, timeout=60)
        visible = json.loads(output)['rows']
        assert 'PRIVATE_TEXT' not in json.dumps(visible)
        assert visible[0].get('display_metadata',{}).get('display_text') == 'Model changed to oak · demo', visible
        outcomes = [(row['tool_call_id'], json.loads(row['result'])) for row in visible if 'result' in row]
        assert outcomes == [
            ('task', {'id': 't1', 'title': 'Sample', 'rev': 2}),
            ('offer', {'id': 'o1', 'list': 'Paper', 'why': 'Sample plan', 'tasks': [{'title': 'Sample'}]}),
        ]
        assert [row['tool_call_id'] for row in visible if row.get('is_error')] == ['failed']
        print('Compact history restores only verified labels, failures, receipts and proposal titles.', flush=True)
        if report:
            subprocess.run([sys.executable, '-B', CHECKS / 'replay.py', '--built', '--strict', '--gateway',
                            target, '--report', report], cwd=ROOT, check=True, env=os.environ.copy())
        subprocess.run(['git', 'apply', '--reverse', ROOT / 'native/hermes-compact-history.patch'],
                       cwd=target, check=True)
        assert (target / 'gateway/session_controls.py').read_bytes() == original.read_bytes()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('--report', type=Path, help='Also run the strict 72-case Mac replay against the patch')
    args = parser.parse_args()
    check(args.source.resolve(), args.report.resolve() if args.report else None)
