#!/usr/bin/env python3
"""Check relative links in tracked Markdown/MDX files (files, and #anchors into Markdown files). usage: python3 demo/local/check-links.py [repo]
External http(s) links are not fetched. Vendored third-party docs (docs/ecosystem, docs/SEP_GUIDE, docs/Admin_Guide, docs/API_References, anchor-platform/) are skipped."""
import re, subprocess, sys, os, urllib.parse
repo = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '.')
files = subprocess.run(['git', '-C', repo, 'ls-files', '*.md', '*.mdx'], capture_output=True, text=True).stdout.split('\n')
SKIP = re.compile(r'^(docs/ecosystem/|docs/SEP_GUIDE/|docs/Admin_Guide/|docs/API_References/|anchor-platform/|docs/independent_research/|node_modules/)')
LINK = re.compile(r'(?<!\!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(?<=\!)\[[^\]]*\]\(([^)\s]+)\)')
def slug(h): h = re.sub(r'[`*_]', '', h.strip().lower()); h = re.sub(r'[^\w\s-]', '', h); return re.sub(r'\s', '-', h)
anch = {}
def anchors(p):
    if p not in anch:
        try: anch[p] = {slug(m.group(2)) for m in re.finditer(r'^(#{1,6})\s+(.*)$', open(p, errors='replace').read(), re.M)}
        except OSError: anch[p] = set()
    return anch[p]
bad = []; n = 0
for f in files:
    if not f or SKIP.match(f): continue
    text = open(os.path.join(repo, f), errors='replace').read(); text = re.sub(r'```.*?```', '', text, flags=re.S)
    for m in LINK.finditer(text):
        url = m.group(1) or m.group(2)
        if re.match(r'^(https?:|mailto:|tel:|data:|<)', url) or url.startswith('{') : continue
        path, _, frag = url.partition('#'); path = urllib.parse.unquote(path); n += 1
        target = os.path.normpath(os.path.join(repo, os.path.dirname(f), path)) if path else os.path.join(repo, f)
        if path.startswith('/'): target = os.path.normpath(os.path.join(repo, path.lstrip('/')))
        if f.startswith('apps/docs/content/docs/') and path:      # docs-site routes: '/a/b' means content/docs/a/b(.mdx|/index.mdx); relative links resolve the same way
            root = os.path.join(repo, 'apps/docs/content/docs')
            base = os.path.join(root, path.lstrip('/')) if path.startswith('/') else os.path.normpath(os.path.join(repo, os.path.dirname(f), path))
            cands = [base, base + '.mdx', base + '.md', os.path.join(base, 'index.mdx'), os.path.join(base, 'index.md')]
            hit = next((c for c in cands if os.path.isfile(c)), None) or (base if os.path.isdir(base) else None)
            if not hit: bad.append((f, url, 'missing docs page')); continue
            target = hit
        if not os.path.exists(target): bad.append((f, url, 'missing file')); continue
        if frag and target.endswith(('.md', '.mdx')) and slug(urllib.parse.unquote(frag)) not in anchors(target): bad.append((f, url, 'missing anchor'))
print(f'{n} relative links checked, {len(bad)} broken')
for f, u, why in bad[:80]: print(f'  {f}: {u}  ({why})')
sys.exit(1 if bad else 0)
