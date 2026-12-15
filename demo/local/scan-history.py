#!/usr/bin/env python3
"""Scan the WHOLE git history and the final tree for credentials and personal files. Read-only. usage: python3 demo/local/scan-history.py [repo]
Exit status 1 if anything unexplained is found. Known benign matches (third-party spec/test vectors) are allow-listed by path and shown as counts."""
import re, subprocess, sys, collections, os
repo = sys.argv[1] if len(sys.argv) > 1 else '.'
git = lambda *a: subprocess.run(['git', '-C', repo, *a], capture_output=True, text=True, errors='replace').stdout
SEED = re.compile(r'(?<![A-Z2-7])S[A-Z2-7]{55}(?![A-Z2-7])')
PATTERNS = {
  'stellar-seed': SEED,
  'private-key-block': re.compile(r'-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY'),
  'aws-access-key': re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
  'jwt': re.compile(r'\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}'),
  'resend-key': re.compile(r'\bre_[A-Za-z0-9]{20,}\b'),
  'razorpay-key': re.compile(r'\brzp_(?:live|test)_[A-Za-z0-9]{8,}'),
  'slack/github-token': re.compile(r'\b(?:xox[abp]-[A-Za-z0-9-]{10,}|gh[pousr]_[A-Za-z0-9]{30,})'),
  'generic-assigned-secret': re.compile(r'''(?i)\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|client[_-]?secret|password)\b["']?\s*[:=]\s*["'][A-Za-z0-9/+_=-]{24,}["']'''),
}
BENIGN_PATH = re.compile(r'^(docs/ecosystem/|anchor-platform/|apps/docs/|docs/API_References/|docs/SEP_GUIDE/|docs/Admin_Guide/)')
PERSONAL = re.compile(r'(?i)(^|/)(\.zshrc\s*|\.bash_history|id_rsa|id_ed25519|\.npmrc|\.env(\.[a-z]+)?)$|\.(pdf|p12|pfx|pem|key)$')
ALLOW_FILES = re.compile(r'(\.env\.example|\.env\.sample)$')
found = collections.defaultdict(lambda: collections.Counter()); unexplained = []
log = subprocess.Popen(['git', '-C', repo, 'log', '--all', '-p', '--no-color', '-U0', '--format=commit %H'], stdout=subprocess.PIPE, text=True, errors='replace')
commit = f = None
for line in log.stdout:
    if line.startswith('commit '): commit = line[7:15]; continue
    if line.startswith('+++ b/'): f = line[6:].strip(); continue
    if not line.startswith('+') or line.startswith('+++'): continue
    for name, rx in PATTERNS.items():
        for m in rx.finditer(line):
            if re.search(r'(?i)x{4,}', m.group(0)): found['benign (obvious placeholder, xxxx)'][name] += 1; continue
            if BENIGN_PATH.match(f or ''): found['benign (third-party docs/tests)'][name] += 1; continue
            if name == 'stellar-seed' and f and f.endswith('assets.test.ts'): found['benign (deliberate fake in a negative test)'][name] += 1; continue
            if name in ('generic-assigned-secret', 'jwt') and re.search(r'(?i)(test|fixture|example|dummy|placeholder|changeme|local-demo|e2e|your_|xxxx|0123456789)', line): found['benign (test/example values)'][name] += 1; continue
            unexplained.append((commit, f, name))
print('== content patterns across ALL commits')
for k, c in found.items(): print(f'  {k}: ' + ', '.join(f'{n} x{v}' for n, v in c.items()))
names = set(); 
for l in git('log', '--all', '--name-only', '--pretty=format:').splitlines():
    if l and PERSONAL.search(l) and not ALLOW_FILES.search(l) and not BENIGN_PATH.match(l): names.add(l)
tree = [l for l in git('ls-files').splitlines() if PERSONAL.search(l) and not ALLOW_FILES.search(l)]
print('== personal/secret-looking FILE NAMES ever committed (third-party sample keys under anchor-platform/ excluded):', sorted(names) or 'none')
print('== same in the final tree:', tree or 'none')
big = [l for l in git('ls-files').splitlines() if re.search(r'(?i)\.(jpe?g|png)$', l) and not re.search(r'(public|assets|brand|img|images|screenshots|resources|icons|design|\.next)/', l)]
print('== image files outside asset directories (review):', big or 'none')
print('== UNEXPLAINED content matches:', len(unexplained))
for c, fl, n in unexplained[:40]: print(f'  {c} {fl} [{n}]')
sys.exit(1 if unexplained or names or tree else 0)
