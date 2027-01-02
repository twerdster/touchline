"""Audit the saved model, optionally matching a run and replaying its evaluation."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np

from .field import observe, ACT, OBS, HOLD, SCALE
from .ppo import PPO
from .train import SEED, BLOCK, evaluate, policy

ROOT = Path(__file__).resolve().parents[2]
BROWSER = ROOT / "browser" / "league"
NODE = """
import {applyMotor} from './motor.js';
import {readFileSync} from 'node:fs';
const frames=JSON.parse(readFileSync(0,'utf8'));
const outputs=[],g={gait:[{},{}]};
for(const f of frames){
  Object.assign(g,f);
  const original=JSON.stringify(g.live);
  const targets=f.nominal.map(x=>Float64Array.from(x));
  // Reverse order to catch any history accidentally shared by both players.
  for(const i of [1,0])applyMotor(g,i,targets[i]);
  if(JSON.stringify(g.live)!==original)throw Error('solver state was edited');
  outputs.push(targets.map(x=>Array.from(x)));
}
console.log(JSON.stringify(outputs));
"""


def close_to_native(model):
    """Both players, game edits, holds, stand-up gaps and extreme observations."""
    rng = np.random.default_rng(517)
    memory = np.zeros((2, ACT))
    left = np.zeros(2, dtype=int)
    frames, expected = [], []
    for k in range(160):
        q = rng.normal(size=79)
        v = rng.normal(size=76) * 3
        for pos in (3, 39):
            q[pos:pos+4] /= np.linalg.norm(q[pos:pos+4])
        cmd = rng.uniform(-2, 2, (2, 2))
        nominal = rng.normal(size=(2, ACT))
        lunar = k >= 76
        down = [21 <= k < 27, 97 <= k < 115]
        frames.append(dict(tick=k, lunar=lunar, assists=down, placements=int(k >= 42),
                           decision=[dict(vel=x.tolist()) for x in cmd],
                           live=dict(qpos=q.tolist(), qvel=v.tolist()), nominal=nominal.tolist()))
        if k in (42, 76):
            memory.fill(0)
            left.fill(0)
        for i in range(2):
            if down[i]:
                memory[i] = 0
                left[i] = 0
                continue
            if not left[i]:
                obs = observe(q, v, i, lunar, cmd[i], memory[i])
                raw = model.predict(obs[None])[0][0]
                memory[i] = .45*memory[i] + .55*np.tanh(raw)
                left[i] = HOLD
            nominal[i] += SCALE*memory[i]
            left[i] -= 1
        expected.append(nominal)
    data = subprocess.check_output(["node", "--input-type=module", "-e", NODE], cwd=BROWSER,
                                   input=json.dumps(frames).encode())
    observed = np.array(json.loads(data))
    np.testing.assert_allclose(expected, observed, atol=1e-11, rtol=0)
    return dict(targets=int(observed.size), max_error=float(np.abs(expected - observed).max()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, help="Compare the shipped actor to an original training run")
    parser.add_argument("--replay", action="store_true", help="Recompute native held-out drills for both arms")
    args = parser.parse_args()
    content = (BROWSER / "motor.json").read_bytes()
    actor = json.loads(content)
    model = PPO(OBS, ACT, SEED)
    for key in ("w1", "b1", "w2", "b2"):
        model.p[key][:] = np.array(actor[key]).reshape(model.p[key].shape)
    if actor != policy(model, actor["update"]):
        raise ValueError("actor metadata or precision mismatch")
    result = dict(update=actor["update"], sha256=hashlib.sha256(content).hexdigest(),
                  parity=close_to_native(model))
    if args.run:
        out = args.run
        status = json.loads((out / "status.json").read_text())
        if status["stage"] != "complete" or result["sha256"] != status["sha256"]:
            raise RuntimeError("run incomplete or artifact changed")
        with np.load(out / "latest.npz", allow_pickle=False) as z:
            if not all(np.isfinite(z[x]).all() for x in z.files):
                raise FloatingPointError("non-finite checkpoint")
            saved = PPO(OBS, ACT, SEED)
            saved.load_state_dict(z)
            if policy(saved, int(z["update"])) != actor:
                raise ValueError("checkpoint does not match export")
        rows = [json.loads(line) for line in (out / "metrics.jsonl").read_text().splitlines()]
        if len(rows) != actor["update"] or any(
            r["update"] != n or r["decisions"] != 2*BLOCK or not r["actor_steps"]
            or not np.isfinite(list(r.values())).all() for n, r in enumerate(rows, 1)
        ):
            raise ValueError("invalid training sequence")
        result["train"] = {key: sum(x.get(key, 0) for x in rows) for key in (
            "starts", "control_ticks", "decisions", "actor_steps", "contact_windows", "goals", "falls")}
        report = json.loads((out / "eval.json").read_text())
        if len(report["residual"]["trials"]) != 12 or len(report["baseline"]["trials"]) != 12:
            raise ValueError("evaluation incomplete")
        result["eval"] = {key: report[key]["totals"] for key in report}
        if args.replay:
            for key, network in (("baseline", None), ("residual", model)):
                fresh = evaluate(network)
                if fresh != report[key]:
                    raise ValueError(f"non-reproducible {key} evaluation")
            result["replayed"] = True
    elif args.replay:
        parser.error("--replay requires --run")
    print(json.dumps(result, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
