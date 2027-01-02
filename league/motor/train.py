"""CPU PPO screening experiment with one shared 29-axis residual actor."""
import argparse
import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import socket
import time
import traceback

import numpy as np

from .field import Field, HOLD, ACT, OBS, SCALE
from .ppo import PPO, gae

START_MOTOR = os.getenv("START_MOTOR")
SEED = 65581 if START_MOTOR else 37581
BLOCK = 128


def atomic(path, data):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_bytes(data)
    temp.replace(path)


def dump(path, data):
    atomic(path, (json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n").encode())


def save(path, model, n):
    state = model.state_dict()
    if not all(np.isfinite(x).all() for x in state.values()):
        raise FloatingPointError("non-finite weights")
    payload = io.BytesIO()
    np.savez(payload, update=n, **state)
    atomic(path, payload.getvalue())


def policy(model, n):
    params = {k: model.p[k].astype(np.float32).ravel().tolist() for k in ("w1", "b1", "w2", "b2")}
    return dict(version=1, hold=HOLD, obs=OBS, actions=ACT, update=n, scale=SCALE.tolist(), **params)


def evaluate(model):
    """Unseen formations, with the same draw mirrored for both shirt colors."""
    trials = []
    for lunar in (False, True):
        for k in range(3):
            for side in (0, 1):
                field = Field(37581 + 7000 + k)
                try:
                    field.reset(mirror=side, lunar=lunar)
                    while not field.end:
                        actions = np.zeros((2, ACT)) if model is None else model.predict(field.observations())[0]
                        field.advance(actions)
                    trials.append(dict(lunar=lunar, position=k, attacker=side, **field.stats))
                finally:
                    field.close()
    totals = {key: sum(x.get(key, 0) for x in trials)
              for key in ("goals", "falls", "contact_windows", "reward", "decisions",
                          "control_ticks", "loaded_samples", "slip_sum")}
    totals["mean_contact_speed_m_s"] = totals["slip_sum"]/max(1, totals["loaded_samples"])
    return dict(totals=totals, trials=trials)


def run(out, updates, seconds, stop_after=None):
    # An early stop must preserve the original learning and exploration schedules.
    stop_after = updates if stop_after is None else stop_after
    if not 1 <= stop_after <= updates:
        raise ValueError("stop_after must be within the planned run")
    out.mkdir(exist_ok=True, parents=True)
    with (out / "config.json").open("x") as f:
        json.dump(dict(updates=updates, stop_after=stop_after, seconds=seconds, seed=SEED, continuation=bool(START_MOTOR), block=BLOCK, action_hold=HOLD,
                       obs=OBS, actions=ACT, cpu=True, budget_usd=0, players=2,
                       host=socket.gethostname(), pid=os.getpid()), f)
    start = time.monotonic()

    def status(stage, n, **extra):
        row = dict(stage=stage, pid=os.getpid(), updated=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                   update=n, max_updates=updates, elapsed_s=round(time.monotonic()-start, 2), **extra)
        dump(out / "status.json", row)
        print(json.dumps(row), flush=True)

    status("starting", 0)
    model = PPO(OBS, ACT, SEED)
    if START_MOTOR:
        weights = json.loads(Path(START_MOTOR).read_text())
        for name in ("w1", "b1", "w2", "b2"):
            model.p[name][:] = np.asarray(weights[name]).reshape(model.p[name].shape)
    rng = np.random.default_rng(SEED + 1)
    obs = np.empty((BLOCK, 2, OBS))
    actions = np.empty((BLOCK, 2, ACT))
    values = np.empty((BLOCK, 2))
    means = np.empty_like(actions)
    rewards, dones = np.empty_like(values), np.empty_like(values)
    field = Field(SEED + 2)
    field.control_drills = bool(START_MOTOR)
    last_saved = 0
    try:
        for n in range(1, updates+1):
            if shutil.disk_usage(out).free < 2**30:
                raise OSError("Training output drive is nearly full")
            field.stats = {}
            fraction = (n-1)/max(1, updates-1)
            std = .20 - .11*fraction
            lr = (.00014 if START_MOTOR else .00022)*(1-.72*fraction)
            for k in range(BLOCK):
                if field.end:
                    field.reset()
                obs[k] = field.observations()
                means[k], values[k] = model.predict(obs[k])
                actions[k] = means[k] + std*rng.standard_normal((2, ACT))
                rewards[k], dones[k] = field.advance(actions[k])
            tail = np.zeros(2) if field.end else model.predict(field.observations())[1]
            returns, adv = gae(rewards, values, dones, tail)
            metrics = model.update(obs.reshape(-1, OBS), actions.reshape(-1, ACT), means.reshape(-1, ACT),
                                   values.ravel(), returns.ravel(), adv.ravel(), std, lr)
            if not metrics["actor_steps"]:
                raise RuntimeError("PPO actor did not update")
            row = dict(update=n, std=std, lr=lr, **metrics, **field.stats)
            with (out / "metrics.jsonl").open("a") as f:
                f.write(json.dumps(row, allow_nan=False) + "\n")
            last = n == stop_after or time.monotonic()-start >= seconds
            if n == 1 or n % 5 == 0 or last:
                save(out / "latest.npz", model, n)
                last_saved = n
            status("training", n, last_checkpoint=last_saved, kl=metrics["kl"], decisions=2*n*BLOCK)
            if last:
                break
    finally:
        field.close()
    status("evaluating", n, last_checkpoint=n)
    actor = PPO(OBS, ACT, SEED)
    with np.load(out / "latest.npz", allow_pickle=False) as z:
        actor.load_state_dict(z)
        if int(z["update"]) != n:
            raise ValueError("checkpoint update mismatch")
    # Evaluate the same float32 weights used in the browser.
    for key in ("w1", "b1", "w2", "b2"):
        actor.p[key][:] = actor.p[key].astype(np.float32)
    dump(out / "policy.json", policy(actor, n))
    report = {"baseline": evaluate(None), "residual": evaluate(actor)}
    dump(out / "eval.json", report)
    status("complete", n, last_checkpoint=n, sha256=hashlib.sha256((out/"policy.json").read_bytes()).hexdigest(),
           evaluation={key: x["totals"] for key, x in report.items()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--updates", default=128, type=int)
    parser.add_argument("--seconds", default=180, type=float)
    parser.add_argument("--stop-after", type=int, help="Last batch, preserving the --updates schedule")
    args = parser.parse_args()
    if args.updates < 1 or not np.isfinite(args.seconds) or args.seconds <= 0:
        parser.error("provide positive update and time limits")
    try:
        run(args.out, args.updates, args.seconds, args.stop_after)
    except FileExistsError:
        raise
    except BaseException:
        dump(args.out / "failure.json", dict(pid=os.getpid(), error=traceback.format_exc()))
        raise
