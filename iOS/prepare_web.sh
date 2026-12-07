#!/bin/bash
# Builds the page the iPhone/iPad app opens: the single-file bundle (tools/bundle.py, as for the claude.ai copy) inside
# a full HTML document, at iOS/TypingZen/web/index.html (generated, not in git). Xcode Cloud runs it from
# ci_scripts/ci_post_clone.sh; run it by hand before a local build.   Usage: iOS/prepare_web.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(dirname "$HERE")
OUT=$HERE/TypingZen/web/index.html; BODY=$(mktemp)
mkdir -p "$(dirname "$OUT")"
python3 "$ROOT/tools/bundle.py" "$BODY" >/dev/null
{
  printf '<!doctype html>\n<html lang="en-GB">\n<head>\n<meta charset="utf-8">\n'
  printf '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<title>Typing Zen</title>\n'
  printf '<meta name="theme-color" content="#ffffff">\n</head>\n<body>\n'
  cat "$BODY"
  printf '</body>\n</html>\n'
} > "$OUT"
rm -f "$BODY"
# The version the page shows and compares with the App Store is the app's own (MARKETING_VERSION), as Violin
# Toolkit's: a TestFlight build made before the website's release says the same as the app (user's request, 2026-12-08).
python3 -I - "$OUT" "$HERE/TypingZen.xcodeproj/project.pbxproj" <<'PY'
import re, sys
p = sys.argv[1]; s = open(p, encoding='utf-8').read()
vs = set(re.findall(r'MARKETING_VERSION = ([0-9.]+);', open(sys.argv[2], encoding='utf-8').read()))
if len(vs) != 1: raise SystemExit('MARKETING_VERSION should be one version, found %s' % sorted(vs))
v = vs.pop()
s, n = re.subn(r'(<span id="appVersion">)[^<]*(</span>)', lambda m: m.group(1) + v + m.group(2), s)
if n != 1: raise SystemExit('#appVersion should appear once, found %d' % n)
open(p, 'w', encoding='utf-8').write(s); print('app version %s' % v)
PY
echo "Wrote $OUT ($(($(wc -c < "$OUT") / 1024)) KB)"
