"""Export the existing 50 Hz cycle library and joint maps for the browser."""

import hashlib
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cycle_stream import _cycles, _NAMES, _SPEEDS  # noqa: E402
from engine import create  # noqa: E402
from tracker import _ASSET, _session  # noqa: E402


def export(directory=ROOT / "browser" / "public"):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    _, d, players = create(match=True)
    clips, rates = _cycles()
    if clips.shape != (8, 128, 36):
        raise ValueError("The browser mixer expects eight 128-sample G1 clips.")
    cfg = {
        "qpos": d.qpos.tolist(),
        "ctrl": d.ctrl.tolist(),
        "players": [
            dict(
                q0=p.q0,
                v0=p.v0,
                qadr=p.qadr.tolist(),
                vadr=p.vadr.tolist(),
                aids=p.aids.tolist(),
            )
            for p in players
        ],
        "inputs": {x.name: [1, *x.shape[1:]] for x in _session().get_inputs()},
        "names": _NAMES,
        "speeds": _SPEEDS,
        "rates": rates.tolist(),
        "clips": clips.reshape(8, -1).tolist(),
        "trackerSha256": hashlib.sha256(_ASSET.read_bytes()).hexdigest(),
    }
    (directory / "gait.json").write_text(json.dumps(cfg, separators=(",", ":"), allow_nan=False))
    shutil.copyfile(_ASSET, directory / "tracker.onnx")
    for asset, files in (
        ("tracker", ["LICENSE.pdf", "NOTICE.txt", "MODEL_CARD.md", "README.md"]),
        ("motionbricks", ["LICENSE", "MODEL_LICENSE.md", "README.md"]),
    ):
        dest = directory / "licenses" / asset
        dest.mkdir(parents=True, exist_ok=True)
        for name in files:
            shutil.copyfile(ROOT / "assets" / asset / name, dest / name)
    print(f"Gait library and BONES-SEED tracker ready in {directory}")


if __name__ == "__main__":
    export()
