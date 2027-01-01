"""Fetch and verify the original GEAR-SONIC ONNX release, without a login."""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

REVISION = "6733128a3d8a523b1418b06bca3cdf61c8b0987f"
BASE = f"https://huggingface.co/nvidia/GEAR-SONIC/resolve/{REVISION}"
SHA256 = {
    "model_encoder.onnx": "013ab0287236aa2721e13f1e936d699db982302d0de0bfcdae76d5c3245362d3",
    "model_decoder.onnx": "c7241a123eaa36b5d64bad19540efde93cac1ad443bd4572fd12ca99898118ed",
    "planner_sonic.onnx": "39b553e197f62f077975ba38512bc04781a3fc37c2af7c6756e04629f760edea",
}


def verified(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--dir", type=Path, default=Path(os.getenv("SONIC_DIR", Path(__file__).resolve().parent))
    )
    ap.add_argument("--check", action="store_true", help="Only verify existing files")
    args = ap.parse_args()
    if not args.check:
        args.dir.mkdir(parents=True, exist_ok=True)
    for name, digest in SHA256.items():
        dest = args.dir / name
        if not verified(dest, digest):
            if args.check:
                raise SystemExit(f"Missing or inconsistent model file: {dest}")
            print(f"Downloading {name}", flush=True)
            with NamedTemporaryFile(dir=args.dir, delete=False) as f:
                temp = Path(f.name)
            try:
                with urlopen(f"{BASE}/{name}", timeout=120) as remote, temp.open("wb") as local:
                    shutil.copyfileobj(remote, local, 1024 * 1024)
                if not verified(temp, digest):
                    raise SystemExit(f"Checksum failed for {name}. Existing files were preserved.")
                os.replace(temp, dest)
            finally:
                temp.unlink(missing_ok=True)
        print(f"Verified {dest}")


if __name__ == "__main__":
    main()
