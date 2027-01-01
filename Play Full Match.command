#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ ! -x .venv/bin/python ]]; then
  echo 'Follow the Python setup in README.md to create the local environment.'
  exit 1
fi
out=runs
echo '3:00 match   •   Red kicks off   •   Both teams attack and defend'
echo '1 Follow    2 Wide    3 Overhead    Space Pause    Esc Finish early'
.venv/bin/python full_match.py --live --out "$out/live-$(date +%Y%m%d-%H%M%S)"
