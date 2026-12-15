#!/usr/bin/env bash
# Point this repo at committed hooks in .githooks/ (pre-push typecheck, …).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
if [[ ! -d .git ]]; then
  echo "Not a git checkout; skip hooks install."
  exit 0
fi
chmod +x .githooks/pre-push 2>/dev/null || true
git config core.hooksPath .githooks
echo "Git hooksPath → .githooks (pre-push TypeScript for web/client)"
