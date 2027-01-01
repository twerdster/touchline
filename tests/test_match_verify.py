"""Exercise legal restart transitions and detect corrupted event and state logs."""

import json
from pathlib import Path
import tempfile
import unittest
from copy import deepcopy

import mujoco as mj
import numpy as np

from engine import create
from match_verify import _crossing, verify
from simulate import play, save


def two_plays(q, v, ctrl, reason, goals=(), contacts=()):
    """Follow a complete play by a single fresh kickoff tick."""
    t = round(len(ctrl) * 0.02, 4)
    score = [len(goals), 0]
    a = dict(
        qpos=np.vstack([q[:-1], q[:2]]),
        qvel=np.vstack([v[:-1], v[:2]]),
        ends=np.array(q[-1:]),
        end_velocities=np.array(v[-1:]),
        ctrl=np.vstack([ctrl, ctrl[:1]]),
        dt=0.02,
    )
    log = dict(
        seconds=t + 0.02,
        score=score,
        goals=goals,
        contacts=contacts,
        restarts=[dict(t=t, reason=reason, score=score.copy())],
    )
    return a, log


def stopped(fall):
    """Generate a real dead-ball or fall using only motor commands."""
    m, d, players = create()
    q, v, u = [d.qpos.copy()], [d.qvel.copy()], []
    for _ in range(250):
        for p in players:
            p.apply(p.act(np.zeros(3)))
        if fall:
            d.ctrl[players[0].aids[[3, 9]]] = 2.0
        u.append(d.ctrl.copy())
        mj.mj_step(m, d, nstep=4)
        q.append(d.qpos.copy())
        v.append(d.qvel.copy())
        if d.qpos[2] < 0.41:
            break
    return two_plays(q, v, u, "fall" if fall else "stalled")


class MatchReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.folder.cleanup)
        cls.path = Path(cls.folder.name) / "audit.npz"
        cfg = json.loads((Path(__file__).parents[1] / "presets.json").read_text())["power"]
        a, r = play(**cfg)
        end = int(np.ceil((r["goals"][0]["t"] + 0.8) / 0.02))
        cls.success = two_plays(
            a["qpos"][: end + 1],
            a["qvel"][: end + 1],
            a["ctrl"][:end],
            "goal",
            r["goals"],
            [e for e in r["contacts"] if e["t"] <= end * 0.02],
        )

    def audit(self, data, log):
        save(self.path, data, log)
        return verify(self.path, seconds=log["seconds"])

    def test_scoring_and_duration(self):
        metrics = self.audit(*self.success)
        self.assertEqual(metrics["score"], [1, 0])
        self.assertEqual(metrics["max_velocity_error"], 0)
        self.assertEqual(metrics["max_pose_error"], 0)
        with self.assertRaisesRegex(ValueError, "duration"):
            verify(self.path)

    def test_tamper_detection(self):
        for key in (
            "ends",
            "end_velocities",
            "ctrl",
            "qpos",
            "qvel",
            "contacts",
            "score",
            "goals",
            "restarts",
        ):
            with self.subTest(key=key):
                a, r = deepcopy(self.success)
                if key in a:
                    if key in ("qpos", "qvel"):
                        a[key][-2, -7] += 0.01
                    else:
                        a[key][0, 0] += 0.01
                elif key == "restarts":
                    r[key][0]["reason"] = "stalled"
                elif key == "contacts":
                    r[key][0]["v"][0] += 0.03
                elif key == "score":
                    r[key][1] += 1
                else:
                    r[key][0]["goal"] = "-X"
                with self.assertRaises(ValueError):
                    self.audit(a, r)

    def test_fall_and_stall(self):
        fall = self.audit(*stopped(True))
        self.assertEqual(len(fall["fall_times_s"]), 1)
        self.assertEqual(fall["restarts"], {"fall": 1})
        dead = self.audit(*stopped(False))
        self.assertEqual(dead["restarts"], {"stalled": 1})
        self.assertEqual(dead["score"], [0, 0])

    def test_trajectory_evidence(self):
        from full_match import game

        data, log = game(seconds=0.22, verbose=False)
        audit = self.audit(data, log)["defense"]
        self.assertEqual(
            (audit["decisions"], audit["routes"], audit["scenario_pairs"]), (2, 14, 56)
        )
        for field in ("scores", "ball_paths", "routes", "weights"):
            with self.subTest(field=field):
                bad = deepcopy(log)
                first = bad["defense"][0]
                if field == "scores":
                    first[field][first["index"]] -= 100.0
                elif field == "weights":
                    first[field][0] += 1.0
                else:
                    first[field][0][0][0] += 1.0
                with self.assertRaises(ValueError):
                    self.audit(data, bad)

    def test_behind_goal_is_not_a_score(self):
        def point(x, y=0, z=0.11):
            return np.array([x, y, z])

        self.assertEqual(_crossing(point(4.99), point(5.12), 0), (0, 0))
        pending, goal = _crossing(point(7.49), point(7.60), 0)
        self.assertEqual((pending, goal), (1, 0))
        self.assertEqual(_crossing(point(7.60), point(7.62), pending), (0, 1))
        self.assertEqual(_crossing(point(-7.4), point(-7.7), 0), (0, -1))
        self.assertEqual(_crossing(point(7.4, 1.4), point(7.7, 1.4), 0), (0, 0))
        self.assertEqual(_crossing(point(7.4, z=2.0), point(7.7, z=2.0), 0), (0, 0))


if __name__ == "__main__":
    unittest.main()
