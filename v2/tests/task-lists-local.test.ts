import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

// A small stand-in for the add-on's Store. It keeps only what these two writes touch.
const addon = `
import sqlite3
EDIT_KEYS = ()
class TaskError(Exception):
    status_code = 400
class Store:
    def __init__(self, path):
        self.path = path
    def _write_db(self):
        db = sqlite3.connect(self.path)
        db.executescript("create table if not exists sections(id,name,extra,n); create table if not exists meta(key,value); create table if not exists log(entry)")
        if not db.execute("select 1 from meta where key='rev'").fetchone():
            db.execute("insert into meta values('rev','4')")
            db.executemany("insert into sections values(?,?,?,?)", [("a","Home","kept",0),("b","Work",None,1),("c","Shop",None,2)])
            db.commit()
        db.execute("begin immediate")
        return db
    def _sections(self, db):
        return [dict(id=i, name=n, extra=e) for i, n, e in db.execute("select id,name,extra from sections order by n")]
    _read_sections = _sections
    def _save_sections(self, db, rows):
        db.execute("delete from sections")
        db.executemany("insert into sections values(?,?,?,?)", [(r["id"], r["name"], r["extra"], n) for n, r in enumerate(rows)])
    def _bump_rev(self, db):
        db.execute("update meta set value=value+1 where key='rev'")
    def rev(self):
        with sqlite3.connect(self.path) as db:
            row = db.execute("select value from meta where key='rev'").fetchone()
            return int(row[0]) if row else 4
    def get_settings(self): return {}
    def get(self, id): return {"id": id, "rev": 2, "title": "Old", "who": "together", "bot": "ivy", "steps": []}
    def update_route(self, id, rev, fields, by):
        return {**self.get(id), "rev": rev + 1, "fields": fields, "by": by}
    def list_response(self, since):
        with sqlite3.connect(self.path) as db:
            return {"rev": self.rev(), "tasks": [], "sections": self._sections(db)}
`
const python = `
import json, os, runpy, sys, tempfile
from pathlib import Path
m = runpy.run_path('electron/agent.py')
os.environ.pop('HERMES_HQ_PUSH_DATA_DIR', None); os.environ.pop('DISPATCH_PUSH_DATA_DIR', None)
with tempfile.TemporaryDirectory(**({'ignore_cleanup_errors': True} if os.name == 'nt' else {})) as root:
    home = Path(root).resolve(); plugin = home / 'plugins' / 'hermes-hq-push'; plugin.mkdir(parents=True)
    (plugin / 'tasks.py').write_text(sys.argv[1])
    def call(op, **request):
        try: return m['shared_tasks']({'profile': 'default', **request}, home, op)
        except m['Refusal'] as error: return str(error)
    order = lambda rev, ids: call('taskChange', change={'kind': 'sectionOrder', 'rev': rev, 'ids': ids})
    print(json.dumps([order(3, ['c','a','b']), order(4, ['c','a']), order(4, ['c','a','x']), order(4, ['c','a','b']),
        call('taskUpdate', id='t', rev=2, fields={'keep': True})]))
`

test('on this Mac lists are reordered in one write that keeps their own fields, and Keep only touches the task', () => {
  const [old, short, unknown, saved, kept] = JSON.parse(
    execFileSync('python3', ['-c', python, addon], { encoding: 'utf8' }),
  )
  for (const refusal of [old, short, unknown]) assert.match(refusal, /changed in HQ/)
  assert.deepEqual(saved.sections, [
    { id: 'c', name: 'Shop', extra: null },
    { id: 'a', name: 'Home', extra: 'kept' },
    { id: 'b', name: 'Work', extra: null },
  ])
  assert.equal(saved.rev, 5)
  assert.deepEqual([kept.rev, kept.fields, kept.by], [3, {}, 'you'])
})
