#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ ! -x .venv/bin/python ]]; then
  echo 'Set up the project environment first. See the installation section of README.md.'
  exit 1
fi
out=runs
echo 'Red attacks. Blue defends. Use 1, 2 or 3 to change camera, Space to pause, Esc to stop.'
preset=volley
while true; do
  if [[ "$preset" == stream* && ! -f "${MOTIONBRICKS_MODEL:-assets/motionbricks/model.onnx}" ]]; then
    echo 'The streaming model is optional. Install it with .venv/bin/python mb_generate.py --download --check'
  else
    .venv/bin/python simulate.py --live --preset "$preset" --out "$out/live-$preset"
  fi
  echo
  echo '1 Rebound    2 Power shot   3 One-on-one   4 Chase    5 Corner shot'
  echo '6 Online duel   7 Online goal   8 Original walking gait   Q Quit'
  read -r -p 'Next kickoff [Q]  ' choice || break
  case "$choice" in
    1) preset=volley ;;
    2) preset=power ;;
    3) preset=duel ;;
    4) preset=break ;;
    5) preset=corner ;;
    6) preset=stream ;;
    7) preset=stream_goal ;;
    8) preset=baseline ;;
    *) break ;;
  esac
done
