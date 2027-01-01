"""Export the existing 50 Hz cycle library and joint maps for the browser."""

import hashlib
import json
from pathlib import Path
import shutil

import numpy as np
import onnx
from onnx import helper, numpy_helper
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from cycle_stream import _cycles, _NAMES, _SPEEDS  # noqa: E402
from engine import create  # noqa: E402
from tracker import _ASSET, _session  # noqa: E402


def pack_tracker(source, destination):
    """Store large dense weights as half floats. ONNX folds constant casts on load."""
    model = onnx.load(source)
    casts = []
    for tensor in model.graph.initializer:
        if tensor.data_type != onnx.TensorProto.FLOAT or len(tensor.dims) != 2 or len(tensor.raw_data) < 65536:
            continue
        name = tensor.name
        weights = numpy_helper.to_array(tensor).astype(np.float16)
        if not np.all(np.isfinite(weights)):
            raise ValueError(f"Tracker weight overflow in {name}")
        tensor.CopyFrom(numpy_helper.from_array(weights, name + ".packed"))
        casts.append(helper.make_node("Cast", [tensor.name], [name],
                                      name="Unpack_" + name, to=onnx.TensorProto.FLOAT))
    if len(casts) != 7:
        raise ValueError("Expected seven BONES-SEED dense layers")
    for op in reversed(casts):
        model.graph.node.insert(0, op)
    onnx.checker.check_model(model)
    onnx.save(model, destination)


def export(directory=ROOT / "browser" / "public"):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    _, d, players = create(match=True)
    clips, rates = _cycles()
    if clips.shape != (8, 128, 36):
        raise ValueError("The browser mixer expects eight 128-sample G1 clips.")
    pack_tracker(_ASSET, directory / "tracker.onnx")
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
        "trackerSha256": hashlib.sha256((directory / "tracker.onnx").read_bytes()).hexdigest(),
    }
    (directory / "gait.json").write_text(json.dumps(cfg, separators=(",", ":"), allow_nan=False))
    for asset, files in (
        ("tracker", ["LICENSE.pdf", "NOTICE.txt", "MODEL_CARD.md", "README.md"]),
        ("motionbricks", ["LICENSE", "MODEL_LICENSE.md", "README.md"]),
    ):
        dest = directory / "licenses" / asset
        dest.mkdir(parents=True, exist_ok=True)
        for name in files:
            shutil.copyfile(ROOT / "assets" / asset / name, dest / name)
    notice = directory / "licenses" / "tracker" / "README.md"
    notice.write_text("**Browser edition.** Touchline packs the seven dense weight matrices as FP16. "
                      "The graph casts them back to FP32 for inference. These are modified weights "
                      "with rounding differences. The checksum below identifies the original Python model.\n\n"
                      + notice.read_text())
    print(f"Gait library and BONES-SEED tracker ready in {directory}")


if __name__ == "__main__":
    export()
