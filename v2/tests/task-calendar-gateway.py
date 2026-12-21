"""Run the add-on's POST, PATCH and GET handlers over a temporary SQLite database."""
import ast
from datetime import datetime
import importlib.util
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError


def exercise(root, src):
    addon = root / 'hermes-hq-push'
    (addon / 'dashboard').mkdir(parents=True)
    for name in ('tasks.py', 'task_titles.py', 'dashboard/plugin_api.py'):
        shutil.copyfile(src / name, addon / name)
    native = Path(__file__).resolve().parents[1] / 'native'
    subprocess.run(['git', 'apply', native / 'hermes-hq-recurrence.patch',
                    native / 'hermes-hq-task-api.patch'], cwd=root, check=True)
    spec = importlib.util.spec_from_file_location('fixture_tasks', addon / 'tasks.py')
    tasks = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tasks)

    class Store(tasks.Store):
        def _schedule_title_work(self):
            pass

    def store():
        return Store(root / 'fixture.db', clock=lambda: datetime.fromisoformat('2027-03-14T05:45:00+00:00').timestamp())

    # Skip unrelated handlers and the add-on's production bootstrap.
    path = addon / 'dashboard/plugin_api.py'
    tree = ast.parse(path.read_text())
    keep = {'StepIn', 'MadeIn', 'TaskCalendarIn', 'TaskCalendarEditIn', 'SourceIn', 'ChatIn',
            'TaskIn', 'TaskPatchIn', 'tasks_list', 'tasks_create', 'tasks_patch'}
    tree.body = [n for n in tree.body if getattr(n, 'name', '') in keep]
    for node in tree.body:
        node.decorator_list = []
    api = dict(tasks=tasks, _tasks_store=store, BaseModel=BaseModel, Field=Field, HTTPException=HTTPException)
    exec(compile(tree, str(path), 'exec', dont_inherit=True), api)
    assert api['tasks_list']()['custom_repeat'] is True
    due = '2027-03-13T09:15:00-06:00'
    for rule in ('daily', 'every:1:days', 'after:1:days'):
        anchor = dict(due=due, repeat=rule, zone='America/Chicago', rev=1)
        row = api['tasks_create'](api['TaskIn'](title='Review proofs', due=due, repeat=rule,
                                   source={'kind': 'app', 'hq_recurrence': anchor}))
        assert row['source']['hq_recurrence'] == anchor and row['repeat'] == rule
        done = api['tasks_patch'](row['id'], api['TaskPatchIn'](rev=1, status='done'))
        assert done['due'] == '2027-03-14T09:15:00-05:00', done
        read = next(t for t in api['tasks_list']()['tasks'] if t['id'] == row['id'])
        assert read['due'] == done['due'] == read['source']['hq_recurrence']['due']
        updated = dict(anchor, repeat='every:2:weeks', rev=3)
        edit = api['TaskPatchIn'](rev=2, due=due, repeat=updated['repeat'],
                                  source={'kind': 'reminders', 'hq_recurrence': updated})
        changed = api['tasks_patch'](row['id'], edit)
        assert changed['source']['hq_recurrence'] == updated and changed['source']['kind'] == 'app'
        rolled = api['tasks_patch'](row['id'], api['TaskPatchIn'](rev=3, status='done'))
        assert rolled['due'] == '2027-03-27T09:15:00-05:00'
        try:
            api['tasks_patch'](row['id'], edit)
            raise AssertionError('accepted a stale edit')
        except HTTPException as e:
            assert e.status_code == 409
    for bad in ('every:0:days', 'after:1000:weeks', 'every:3:hours'):
        try:
            api['TaskPatchIn'](rev=1, repeat=bad)
            raise AssertionError('accepted an invalid interval')
        except ValidationError:
            pass


with TemporaryDirectory() as directory:
    exercise(Path(directory), Path(sys.argv[1]))
print('Gateway task calendars survived POST, completion, reload, reschedule and concurrent edits.')
