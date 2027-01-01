#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ ! -x .venv/bin/python ]] || ! .venv/bin/python -c 'import aiohttp, qrcode, mujoco' 2>/dev/null; then
  echo "Install browser-requirements.txt as described in browser/SERVER.md."
  exit 1
fi
echo 'Press Return for this computer only. For a phone on trusted Wi-Fi, enter 2.'
read -r -p '1  Computer only      2  Computer and phone   ' choice
if [[ "$choice" == 2 ]]; then
  exec .venv/bin/python browser_server.py --open --lan
fi
exec .venv/bin/python browser_server.py --open
