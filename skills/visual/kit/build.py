"""Check and pack a template, or your own markup file, into one offline UTF-8 visual on stdout."""
import argparse
from datetime import date
from html.parser import HTMLParser
import json
import math
from pathlib import Path
import re
import sys

BUDGET = 1_000_000
TONES = {'blue', 'orange', 'violet', 'teal', 'amber', 'rose', 'good', 'warn', 'bad'}
# The browser enforces the offline promise. The checks below only explain it earlier.
POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'"
REMOTE = re.compile(r'(^|[\s,])(https?:)?//', re.I)
REMOTE_CSS = re.compile(r'@import|url\(\s*["\']?\s*(https?:)?//', re.I)
REMOTE_JS = re.compile(r'\bfetch\s*\(|\bimport\s*\(|\bimport\b[^;\n]*["\'](https?:)?//|\b(XMLHttpRequest|WebSocket|EventSource|importScripts)\b')
DATE = re.compile(r'\d{4}-\d{2}(-\d{2})?')
kit = Path(__file__).resolve().parent
templates = {p.stem: p for p in sorted((kit/'templates').glob('*.html'))}
icons = json.loads((kit/'icons.json').read_text(encoding='utf-8'))


def number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def text(value):
    return isinstance(value, str) and value.strip() != ''


def refuse_constant(name):
    raise ValueError(f'{name} is not allowed. Use null for a missing value')


class Markup(HTMLParser):
    """Collects what visual.js will read: chart and diagram specs, icons, ids and tabs."""
    def __init__(self):
        super().__init__()
        self.specs, self.icons, self.ids, self.controls, self.problems = [], set(), set(), set(), []
        self.kind, self.block, self.body, self.runtime = None, None, '', False

    def missing(self):
        if self.kind: self.problems.append(f'a {self.kind} has no <script type="application/json"> with its data')
        self.kind = None

    def handle_starttag(self, tag, attrs):
        a = {key: value or '' for key, value in attrs}
        self.runtime |= a.get('role') == 'tablist' or 'scrolls' in a.get('class', '').split() or any(k in a for k in ('data-chart', 'data-diagram', 'data-icon', 'data-spark'))
        if a.get('id') in self.ids: self.problems.append(f'id "{a["id"]}" is used twice')
        if a.get('id'): self.ids.add(a['id'])
        if a.get('data-icon'): self.icons.add(a['data-icon'])
        if a.get('role') == 'tab':
            self.controls.add(a.get('aria-controls'))
            if not a.get('id'): self.problems.append('a tab needs its own id')
        if a.get('data-tone') and a['data-tone'] not in TONES: self.problems.append(f'unknown tone "{a["data-tone"]}"')
        if 'data-spark' in a:
            try: values = [float(v) for v in a['data-spark'].split(',')]
            except ValueError: values = []
            if len(values) < 2 or not all(map(math.isfinite, values)): self.problems.append(f'data-spark="{a["data-spark"]}" needs at least two numbers, like 3,5,4')
        for key in ('src', 'srcset', 'data', 'poster', 'href', 'xlink:href'):
            if tag != 'a' and REMOTE.search(a.get(key, '').strip()): self.problems.append(f'<{tag}> loads {a[key].strip()}, but visuals work offline')
        if REMOTE_CSS.search(a.get('style', '')): self.problems.append(f'the style of <{tag}> loads a file, but visuals work offline')
        for kind in ('chart', 'diagram'):
            if f'data-{kind}' in a:
                self.missing()
                self.kind = kind
        if tag in ('script', 'style'):
            self.block, self.body = 'json' if a.get('type') == 'application/json' else tag, ''

    def handle_data(self, data):
        if self.block: self.body += data

    def handle_endtag(self, tag):
        if tag not in ('script', 'style') or not self.block: return
        if self.block == 'json' and self.kind:
            try: self.specs.append((self.kind, json.loads(self.body, parse_constant=refuse_constant)))
            except ValueError as error: self.problems.append(f'{self.kind} JSON: {error}')
            self.kind = None
        elif self.block == 'style' and REMOTE_CSS.search(self.body): self.problems.append('<style> loads a file, but visuals work offline')
        elif self.block == 'script' and REMOTE_JS.search(self.body): self.problems.append('<script> uses the network, but visuals work offline. Put the data in the file')
        self.block = None


def objects(spec, key, where, found):
    """The list under key, or an empty one with an explanation when its shape is wrong."""
    items = spec.get(key)
    if items is None: return []
    if isinstance(items, list) and all(isinstance(i, dict) for i in items): return items
    found.append(f'{where}: {key} must be a list of objects')
    return []


def tones(items, where):
    return [f'{where}: unknown tone "{i["tone"]}"' for i in items if i.get('tone') is not None and str(i['tone']) not in TONES]


def check_x(x, where, ordered):
    if not isinstance(x, list) or not x: return [f'{where}: x must be a list with at least one name, number or date']
    if not (all(map(number, x)) or all(isinstance(v, str) for v in x)): return [f'{where}: x must hold only text or only numbers']
    dates = [v for v in x if isinstance(v, str) and DATE.fullmatch(v)]
    if len(dates) == len(x):
        if len({len(v) for v in x}) > 1: return [f'{where}: use either 2026-11 or 2026-11-02 for every x, not both']
        for v in x:
            try: date.fromisoformat(v if len(v) == 10 else v + '-01')
            except ValueError: return [f'{where}: {v} is not a real date']
    if ordered and (len(dates) == len(x) or number(x[0])) and any(b <= a for a, b in zip(x, x[1:])): return [f'{where}: x must be in order, each value once']
    return []


def check_chart(spec):
    if not isinstance(spec, dict): return ['chart: the JSON must be an object']
    found, everyone = [], set()
    views = objects(spec, 'views', 'chart', found) or [{}]
    for view in views:
        data = {**spec, **view}
        where = f'chart view "{view["label"]}"' if view.get('label') else 'chart'
        if spec.get('views') and not text(view.get('label')): found.append('every chart view needs a label')
        kind, series = data.get('type', 'line'), objects(data, 'series', where, found)
        if kind not in ('line', 'area', 'bar', 'scatter'): found.append(f'{where}: type must be line, area, bar or scatter')
        if not series: found.append(f'{where}: no series')
        names = [s.get('name') for s in series]
        if not all(map(text, names)): found.append(f'{where}: every series needs a name')
        elif len(set(names)) != len(names): found.append(f'{where}: series need different names')
        else: everyone.update(names)
        found += tones(series, where)
        x = data.get('x')
        if kind != 'scatter': found += check_x(x, where, kind in ('line', 'area'))
        for s in series:
            name, values, points = s.get('name'), s.get('values'), s.get('points')
            if kind == 'scatter':
                if not isinstance(points, list) or not points or any(not isinstance(p, list) or len(p) < 2 or not all(map(number, p[:2])) for p in points): found.append(f'{where}: "{name}" needs points like [x, y, "name"]')
            elif not isinstance(values, list): found.append(f'{where}: "{name}" needs a list of values')
            elif isinstance(x, list) and len(values) != len(x): found.append(f'{where}: "{name}" has {len(values)} values for {len(x)} x positions')
            elif any(v is not None and not number(v) for v in values): found.append(f'{where}: "{name}" may only hold numbers and null')
            elif all(v is None for v in values): found.append(f'{where}: "{name}" has no values')
        if data.get('stacked') and kind in ('line', 'scatter'): found.append(f'{where}: only an area or bar chart can be stacked')
        targets = data.get('reference') or []
        for r in targets if isinstance(targets, list) else [targets]:
            if not isinstance(r, dict) or not text(r.get('label')) or not number(r.get('value')): found.append(f'{where}: a reference needs a label and a number as value')
        for key in ('unit', 'xUnit', 'xLabel', 'yLabel'):
            if data.get(key) is not None and not isinstance(data[key], str): found.append(f'{where}: {key} must be text')
        if data.get('decimals') is not None and data['decimals'] not in range(0, 11): found.append(f'{where}: decimals must be a whole number from 0 to 10')
        if data.get('height') is not None and not (number(data['height']) and 120 <= data['height'] <= 1200): found.append(f'{where}: height must be 120 to 1200')
    if len(everyone) > 6: found.append(f'chart: {len(everyone)} series, but six is the limit. Group the small ones as "Other"')
    return found


def check_diagram(spec):
    if not isinstance(spec, dict): return ['diagram: the JSON must be an object']
    found, places = [], {}
    nodes, edges, groups = (objects(spec, key, 'diagram', found) for key in ('nodes', 'edges', 'groups'))
    if not nodes: return found or ['diagram: no nodes']
    if not all(text(n.get('id')) for n in nodes): return found + ['diagram: every node needs an id']
    ids = [n['id'] for n in nodes]
    if len(set(ids)) != len(ids): found.append('diagram: node ids must be different')
    if len(nodes) > 14: found.append(f'diagram: {len(nodes)} nodes is too many to read. Split it into an overview and a detail')
    for n in nodes:
        at = n.get('at')
        if not text(n.get('label')): found.append(f'diagram: node "{n["id"]}" needs a label')
        if n.get('icon') and n['icon'] not in icons: found.append(f'unknown icon "{n["icon"]}"')
        if n.get('kind') not in (None, 'choice', 'external'): found.append(f'diagram: kind of "{n["id"]}" must be choice or external')
        if not (isinstance(at, list) and len(at) == 2 and all(number(v) and 0 <= v <= 20 and v * 2 == int(v * 2) for v in at)):
            found.append(f'diagram: node "{n["id"]}" needs "at": [column, row] in whole or half steps from 0')
            continue
        for other, place in places.items():
            if abs(place[0] - at[0]) < 1 and abs(place[1] - at[1]) < 1: found.append(f'diagram: "{other}" and "{n["id"]}" overlap at {place} and {at}')
        places[n['id']] = at
    seen_edges = set()
    for e in edges:
        ends = (e.get('from'), e.get('to'))
        for end, name in zip(('from', 'to'), ends):
            if not text(name) or name not in ids: found.append(f'diagram: an edge points {end} unknown node "{name}"')
        if ends[0] == ends[1]: found.append(f'diagram: "{ends[0]}" has an edge to itself')
        if str(ends) in seen_edges: found.append(f'diagram: two edges go from "{ends[0]}" to "{ends[1]}". Merge them')
        seen_edges.add(str(ends))
        if e.get('label') is not None and not isinstance(e['label'], str): found.append('diagram: an edge label must be text')
    sound = []
    for g in groups:
        names = g.get('nodes')
        if not text(g.get('label')) or not isinstance(names, list) or not names or not all(text(m) and m in places for m in names):
            found.append(f'diagram: group "{g.get("label")}" needs a label and a list of existing nodes')
            continue
        sound.append((g['label'], set(names)))
        members = [places[m] for m in names]
        low, high = [min(m[k] for m in members) for k in (0, 1)], [max(m[k] for m in members) for k in (0, 1)]
        for name, at in places.items():
            if name not in names and all(low[k] - 1 < at[k] < high[k] + 1 for k in (0, 1)): found.append(f'diagram: "{name}" sits inside group "{g["label"]}" without belonging to it. Move it')
    for k, (name, a) in enumerate(sound):
        for other, b in sound[k + 1:]:
            if a & b and not (a < b or b < a): found.append(f'diagram: groups "{name}" and "{other}" overlap. Nest them or keep them apart')
    return found + tones(nodes + edges + groups, 'diagram')


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', help='a template (' + ', '.join(templates) + ') or a path to an HTML fragment')
parser.add_argument('--lang', default='en', help='language of the visible text, like sv or en-GB')
args = parser.parse_args()
if not re.fullmatch(r'[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*', args.lang):
    parser.error(f'--lang must look like sv or en-GB, got {args.lang!r}')
source = templates.get(args.source, Path(args.source))
if not source.is_file():
    parser.error(f'no template or file named {args.source!r}')
markup = source.read_text(encoding='utf-8')
seen = Markup()
seen.feed(markup)
seen.close()
seen.missing()
problems = seen.problems
for kind, spec in seen.specs:
    problems += (check_chart if kind == 'chart' else check_diagram)(spec)
    if kind == 'diagram' and isinstance(spec, dict): seen.icons |= {n['icon'] for n in spec.get('nodes') or [] if isinstance(n, dict) and isinstance(n.get('icon'), str)}
problems += [f'unknown icon "{name}"' for name in sorted(seen.icons - icons.keys()) if f'unknown icon "{name}"' not in problems]
problems += [f'a tab controls "{name}", which does not exist' for name in sorted(map(str, seen.controls - seen.ids))]
if problems:
    sys.exit('Not packed:\n' + '\n'.join(f'- {p}' for p in problems) + ('\nIcons: ' + ', '.join(icons) if any('unknown icon' in p for p in problems) else ''))

css = (kit/'visual.css').read_text(encoding='utf-8')
runtime = ''
if seen.runtime:
    used = {name: icons[name] for name in sorted(seen.icons | {'table'})}
    runtime = f'<script>window.visualIcons={json.dumps(used, separators=(",", ":"))}</script>\n<script>{(kit/"visual.js").read_text(encoding="utf-8")}</script>\n'
doc = f'<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{POLICY}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>{css}</style>\n<section lang="{args.lang}">{markup}</section>\n{runtime}'.encode('utf-8')
if len(doc) >= BUDGET:
    sys.exit(f'{len(doc)} bytes is over the {BUDGET} byte budget. Aggregate the data first.')
sys.stdout.buffer.write(doc)
