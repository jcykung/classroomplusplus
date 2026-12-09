#!/bin/sh
# Builds a Chrome Web Store upload archive containing only runtime files.
# Usage: sh tools/package.sh   ->   dist/classroom-plus-plus-<version>.zip
set -eu
cd "$(dirname "$0")/.."

VERSION="$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")"
OUT="dist/classroom-plus-plus-$VERSION.zip"

mkdir -p dist
rm -f "$OUT"

# Name the runtime files explicitly instead of zipping the folder: the folder
# also holds tests, tools, local Classroom captures and .git, and the store
# requires manifest.json at the archive root — a compressed folder puts it one
# level down and the upload is rejected as an invalid package.
zip -qrDX "$OUT" \
  manifest.json \
  background.js \
  popup.html popup.js \
  onboarding.html onboarding.js \
  changelog.html changelog.js \
  icons src \
  -x '*.DS_Store' '__MACOSX/*' '*/.*'

echo "Built $OUT"
python3 - "$OUT" <<'EOF'
import sys, zipfile
names = zipfile.ZipFile(sys.argv[1]).namelist()
assert 'manifest.json' in names, 'manifest.json is not at the archive root'
assert not any(n.endswith('/') for n in names), 'archive contains directory entries'
assert not any('__MACOSX' in n or n.endswith('.DS_Store') for n in names), 'archive contains macOS junk'
print(f'{len(names)} file(s):')
for n in sorted(names):
    print('  ' + n)
EOF
