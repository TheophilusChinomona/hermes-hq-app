#!/usr/bin/env python3
"""One short note per build, used by the app, the website, Discord and TestFlight.

Notes live in release-notes/<platform>-<build>.json. Write the note before building:
a TestFlight or App Store build of HQ 2 for iPhone and iPad does not assemble without one.

  release-notes.py check ios 1752       is there a complete note for this build?
  release-notes.py testflight ios 1752  What to Test text
  release-notes.py discord ios 1752     plain text for the updates channel
  release-notes.py site ios 1752        the changelog entry

Add --credits FILE to thank people from Discord or an issue: {"ios-1752": {"Change title": "Requested by name on Discord"}}.
Keep that file outside the repo, which is published. Pull request authors go in the note itself.
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GROUPS = (('new', 'New'), ('improved', 'Improved'), ('fixed', 'Fixed'))
NAMES = {'ios': 'iPhone and iPad', 'mac': 'Mac', 'windows': 'Windows'}
REPO = 'https://github.com/mrcharlesiv/hermes-hq-app/pull/'
INSTALL = {'ios': 'https://testflight.apple.com/join/vUsk6C3U', 'mac': 'https://gethqapp.com/download/Hermes-HQ.dmg',
           'windows': 'https://gethqapp.com/#windows'}
IN_APP = 12


class NotesError(Exception):
    pass


def load(platform, build, folder=None):
    path = (folder or ROOT / 'release-notes') / f'{platform}-{build}.json'
    if not path.is_file():
        raise NotesError(f'Build {build} has no release note. Write {path.name} first: what is new, improved or fixed, and what to test.')
    try:
        note = json.loads(path.read_text())
    except ValueError as error:
        raise NotesError(f'{path.name} is not valid JSON: {error}') from None
    problems = check(note, platform, str(build))
    if problems:
        raise NotesError(f'{path.name}: ' + '; '.join(problems))
    return note


def check(note, platform, build):
    """What still stops a tester from following this note."""
    if not isinstance(note, dict):
        return ['write one object']
    bad = []

    def words(value, limit, where):
        if not isinstance(value, str) or not value.strip():
            bad.append(f'{where} is empty')
        elif value != value.strip() or '\n' in value or re.search(r'[*`<>]|\bTODO\b', value):
            bad.append(f'{where} must be one line of plain text')
        elif len(value) > limit:
            bad.append(f'{where} is {len(value)} characters, over {limit}')

    if note.get('build') != build or note.get('platform') != platform:
        bad.append('build and platform must match the file name')
    if not re.fullmatch(r'\d+(\.\d+)+', str(note.get('version', ''))):
        bad.append('version is missing')
    # The date is the day testers got it, so it is unknown until then.
    if 'date' in note and not re.fullmatch(r'20\d\d-[01]\d-[0-3]\d', str(note['date'])):
        bad.append('date must be YYYY-MM-DD')
    words(note.get('summary'), 130, 'summary')
    unknown = set(note) - {'build', 'platform', 'version', 'date', 'summary', 'test', *(key for key, _ in GROUPS)}
    if unknown:
        bad.append('unknown field ' + ', '.join(sorted(unknown)))
    if not any(note.get(key) for key, _ in GROUPS):
        bad.append('say what is new, improved or fixed')
    for key, name in GROUPS:
        for n, item in enumerate(note.get(key, []), 1):
            words(item.get('title'), 60, f'{name} {n} title')
            words(item.get('detail'), 190, f'{name} {n} detail')
            if set(item) - {'title', 'detail', 'prs'}:
                bad.append(f'{name} {n} has an unknown field')
            if 'prs' in item:
                prs = item['prs']
                if not isinstance(prs, list) or not prs:
                    bad.append(f'{name} {n} prs must be a non-empty list')
                else:
                    for idx, pr in enumerate(prs, 1):
                        if not isinstance(pr, dict) or set(pr) != {'number', 'by'}:
                            bad.append(f'{name} {n} pr {idx} must have only number and by')
                            continue
                        num = pr.get('number')
                        if isinstance(num, bool) or not isinstance(num, int) or num <= 0:
                            bad.append(f'{name} {n} pr {idx} number must be a positive integer')
                        by = pr.get('by')
                        if not isinstance(by, str) or not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?', by):
                            bad.append(f'{name} {n} pr {idx} by must be a valid GitHub login')
    test = note.get('test')
    if not isinstance(test, list) or not 1 <= len(test) <= 4:
        bad.append('list one to four things to test')
    else:
        for n, step in enumerate(test, 1):
            words(step, 160, f'test {n}')
    return bad


def add_credits(note, path):
    people = json.loads(Path(path).read_text()).get(f"{note['platform']}-{note['build']}", {})
    items = {item['title']: item for _, group in groups(note) for item in group}
    if missing := set(people) - set(items):
        raise NotesError('No change is called ' + ', '.join(sorted(missing)))
    for title, credit in people.items():
        items[title]['credit'] = credit


def groups(note):
    return [(name, note[key]) for key, name in GROUPS if note.get(key)]


def credits(note):
    return sorted({pr['by'] for _, items in groups(note) for item in items for pr in item.get('prs', [])})


def testflight(note):
    lines = [note['summary'], '', 'WHAT TO TEST', *('• ' + step for step in note['test'])]
    for name, items in groups(note):
        lines += ['', name.upper(), *(f"• {item['title']}. {item['detail']}" for item in items)]
    text = '\n'.join(lines)
    if len(text) > 4000:
        raise NotesError(f'TestFlight allows 4,000 characters and this is {len(text)}.')
    return text


def discord(note):
    """Plain text: bold and headings are hard to read there. Details give way before titles do."""
    platform, build = note['platform'], note['build']
    label = f' ({build})' if build.isdigit() else ''
    top = [f"HQ {note['version']}{label} for {NAMES[platform]}", note['summary']]
    end = ['', 'What to test', *('• ' + step for step in note['test'])]
    thanks = credits(note)
    if thanks:
        end += ['', 'Thanks to ' + ', '.join(thanks) + ' on GitHub.']
    asked = sorted({item['credit'] for _, items in groups(note) for item in items if 'credit' in item})
    end += ([] if thanks or not asked else ['']) + [credit.rstrip('.') + ('' if 'https://' in credit else '.') for credit in asked]
    end += ['', 'Get it: ' + INSTALL[platform]]
    if platform == 'ios':
        end.append('Full changelog: https://gethqapp.com/changelog')
    end.append('Discuss: <#1574538571522637967>')
    total = sum(len(items) for _, items in groups(note))
    for detailed in range(total, -1, -1):
        lines, n = list(top), 0
        for name, items in groups(note):
            lines += ['', name]
            for item in items:
                lines.append(f"• {item['title']}" + (f": {item['detail']}" if n < detailed else ''))
                n += 1
        text = '\n'.join(lines + end)
        if len(text.encode('utf-16-le')) // 2 <= 2000:
            return text
    raise NotesError('This is too long for one Discord post. Shorten the titles or what to test.')


def site(note):
    from datetime import date
    if 'date' not in note:
        raise NotesError(f"Build {note['build']} is not public yet. Add its date once testers have it.")
    day = date.fromisoformat(note['date'])
    build = str(note['build'])
    if not re.fullmatch(r'[A-Za-z0-9._-]+', build):
        raise NotesError(f'Invalid build identifier: {build!r}')
    e = lambda text: html.escape(str(text), quote=True)
    eb = e(build)
    out = [f'<article id="build-{eb}" class="chapter-block release" data-month="{day:%Y-%m}"><h2><a href="#build-{eb}">Build {eb}</a> '
           f'<time datetime="{day}">{day.day} {day:%B %Y}</time></h2><p>{e(note["summary"])}</p>']
    for name, items in groups(note):
        rows = []
        for item in items:
            extra = [e(item['credit']) + '.'] if 'credit' in item else []
            prs = item.get('prs', [])
            if prs:
                link_parts = []
                for pr in prs:
                    num = pr.get('number')
                    if isinstance(num, bool) or not isinstance(num, int) or num <= 0:
                        raise NotesError(f'Invalid PR number: {num!r}')
                    link_parts.append(f'<a href="{REPO}{num}">PR #{num}</a>')
                links = ' and '.join(link_parts)
                extra.append(f'Original {links} by {e(prs[0]["by"])}.')
            rows.append(f'<li><strong>{e(item["title"])}.</strong> {e(item["detail"])}' + (f' <em>{" ".join(extra)}</em>' if extra else '') + '</li>')
        out.append(f'<p class="group-title"><strong>{e(name)}</strong></p>\n<ul>\n' + '\n'.join(rows) + '\n</ul>')
    out.append('<p class="group-title"><strong>What to test</strong></p>\n<ul>\n' + '\n'.join(f'<li>{e(step)}</li>' for step in note['test']) + '\n</ul>')
    return '\n'.join(out) + '</article>'


def bundle(platform='ios', build=None, folder=None):
    """The newest notes for the app itself. A numbered build never carries a later build's note."""
    folder = folder or ROOT / 'release-notes'
    numbers = sorted((int(path.stem.split('-')[1]) for path in folder.glob(platform + '-*.json')), reverse=True)
    if build:
        load(platform, build, folder)
        numbers = [n for n in numbers if n <= int(build)]
    keep = ('build', 'version', 'date', 'summary', 'new', 'improved', 'fixed', 'test')
    out = []
    for note in (load(platform, n, folder) for n in numbers[:IN_APP]):
        row = {key: note[key] for key in keep if key in note}
        for key, _ in GROUPS:
            if key in row:
                row[key] = [{'title': item['title'], 'detail': item['detail']} for item in row[key]]
        out.append(row)
    return out


def main(argv):
    actions = {'testflight': testflight, 'discord': discord, 'site': site}
    credits_file = None
    if len(argv) == 5 and argv[3] == '--credits':
        argv, credits_file = argv[:3], argv[4]
    if len(argv) != 3 or argv[0] not in ('check', *actions) or argv[1] not in NAMES:
        print(__doc__)
        return 2
    try:
        note = load(argv[1], argv[2])
        if credits_file:
            add_credits(note, credits_file)
        print('Release note is complete.' if argv[0] == 'check' else actions[argv[0]](note))
    except NotesError as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
