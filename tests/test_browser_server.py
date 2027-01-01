"""Real HTTP and WebSocket transport tests for the optional browser host."""

import asyncio
from collections import Counter
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

try:
    from aiohttp import WSServerHandshakeError
    from aiohttp.test_utils import TestClient, TestServer
except ImportError as exc:
    raise unittest.SkipTest("Install browser-requirements.txt to test the browser host") from exc

import mujoco as mj
import numpy as np

from browser_server import SESSION, app_for
from engine import create
from full_match import game, kickoff


class BrowserServer(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "index.html").write_text("<title>Studio</title>")
        (self.root / "worker.wasm").write_bytes(b"\0asm")
        app = app_for(self.root, duration=7.2, lan_ip="192.168.0.5", token="test-key")
        self.client = TestClient(TestServer(app))
        self.addAsyncCleanup(self.client.close)
        await self.client.start_server()

    async def test_site_and_origin(self):
        response = await self.client.get("/?mode=local")
        self.assertEqual(await response.text(), "<title>Studio</title>")
        self.assertEqual(response.headers["Cross-Origin-Embedder-Policy"], "require-corp")
        self.assertEqual((await self.client.get("/worker.wasm")).content_type, "application/wasm")
        self.assertEqual((await self.client.get("/full_match.py")).status, 404)
        self.assertEqual(
            (await self.client.get("/", headers={"Host": "foreign.invalid"})).status, 403
        )
        with self.assertRaises(WSServerHandshakeError) as bad_origin:
            await self.client.ws_connect("/live", origin="http://foreign.invalid")
        self.assertEqual(bad_origin.exception.status, 403)

    async def test_lan_session(self):
        host = {"Host": "192.168.0.5:8765"}
        self.assertEqual((await self.client.get("/", headers=host)).status, 403)
        self.assertEqual((await self.client.get("/live", headers=host)).status, 403)
        response = await self.client.get(
            "/?key=test-key&mode=host", headers=host, allow_redirects=False
        )
        self.assertEqual(response.status, 302)
        self.assertEqual(response.headers["Location"], "/?mode=host")
        self.assertTrue(response.cookies[SESSION]["httponly"])
        headers = {**host, "Cookie": f"{SESSION}={response.cookies[SESSION].value}"}
        self.assertEqual((await self.client.get("/", headers=headers)).status, 200)
        ws = await self.client.ws_connect("/live", headers=headers)
        self.assertEqual((await ws.receive_json())["type"], "ready")
        await ws.close()

    async def test_gravity_edits_interleave_with_ball_placement_at_frozen_time(self):
        ws = await self.client.ws_connect("/live")
        self.addAsyncCleanup(ws.close)
        await ws.receive_json()
        command = dict(type="gravity", requestId=1, lunar=True)
        await ws.send_json(command)
        self.assertEqual((await ws.receive_json())["type"], "gravityRejected")
        for msg in [dict(command, lunar=1), dict(command, requestId=-1), dict(type="start", lunar=1)]:
            await ws.send_json(msg)
            self.assertEqual((await ws.receive_json())["type"], "error")
        await ws.send_json(dict(type="start", seed=43, lunar=True))
        last = await ws.receive_json(timeout=5)
        self.assertIs(last["lunar"], True)
        self.assertEqual(last["jets"], [0, 0])
        await ws.send_json(dict(type="pause"))
        for _ in range(15):
            try:
                last = await asyncio.wait_for(ws.receive_json(), 0.15)
            except TimeoutError:
                break
        await ws.send_json(dict(command, generation=0))
        self.assertEqual((await ws.receive_json())["type"], "gravityRejected")
        await ws.send_json(dict(command, generation=1, lunar=False))
        await ws.send_json(dict(type="placeBall", x=1.55, y=1.50, requestId=2))
        await ws.send_json(dict(command, generation=1, requestId=3))
        for request_id, key, lunar in ((1, "gravityChange", False), (2, "placement", False),
                                       (3, "gravityChange", True)):
            ack = await ws.receive_json(timeout=2)
            self.assertEqual(ack[key], request_id)
            self.assertEqual(ack["t"], last["t"])
            self.assertEqual(ack["plan"]["t"], ack["t"])
            self.assertEqual(ack["score"], last["score"])
            self.assertEqual(ack["generation"], last["generation"])
            self.assertEqual(ack["xyz"][:-7], last["xyz"][:-7])
            self.assertEqual(ack["lunar"], lunar)
            self.assertEqual(ack["jets"], [0, 0])
            if key == "gravityChange":
                self.assertEqual(ack["xyz"][-7:], last["xyz"][-7:])
            last = ack
        await ws.send_json(dict(type="resume"))
        resumed = await ws.receive_json(timeout=2)
        self.assertGreater(resumed["t"], last["t"])
        self.assertIs(resumed["lunar"], True)
        await ws.send_json(dict(command, requestId=4, lunar=False))
        for _ in range(30):
            frame = await ws.receive_json(timeout=2)
            if frame.get("gravityChange") == 4:
                break
        self.assertEqual(frame.get("gravityChange"), 4)
        self.assertIs(frame["lunar"], False)
        self.assertEqual(frame["play"], 0)

    async def test_commands_and_kickoff_pose(self):
        ws = await self.client.ws_connect("/live")
        self.addAsyncCleanup(ws.close)
        self.assertEqual(await ws.receive_json(), {"type": "ready", "duration": 7.2})
        for msg in [
            {"type": "start", "seed": -1},
            {"type": "speed", "speed": 99},
            [],
            {"type": "oops"},
        ]:
            await ws.send_json(msg)
            self.assertEqual((await ws.receive_json())["type"], "error")
        await ws.send_json({"type": "speed", "speed": 0.25})
        await ws.send_json({"type": "start", "seed": 2027})
        first = await ws.receive_json(timeout=5)
        await ws.send_json({"type": "pause"})
        # Drain any in-flight frame and check that simulation time stands still.
        for _ in range(5):
            try:
                await asyncio.wait_for(ws.receive_json(), 0.16)
            except TimeoutError:
                break
        else:
            self.fail("Pause did not stop the simulator")
        await ws.send_json({"type": "resume"})
        self.assertGreater((await ws.receive_json(timeout=2))["t"], 0)
        await ws.send_json({"type": "reset", "seed": 318})
        for _ in range(8):
            changed = await ws.receive_json(timeout=5)
            if changed["t"] == 0:
                break
        m, d, _ = create(match=True)
        formation = kickoff(np.random.default_rng(318), 0)
        d.qpos[:2] = [-formation["start"], formation["width"]]
        d.qpos[36:38] = [formation["defense"], formation["cover"]]
        mj.mj_kinematics(m, d)
        self.assertEqual(first["generation"], 1)
        self.assertEqual(changed["generation"], 2)
        self.assertEqual(changed["t"], 0)
        self.assertNotEqual(first["xyz"], changed["xyz"])
        self.assertEqual(changed["score"], [0, 0])
        np.testing.assert_allclose(
            changed["xyz"], np.column_stack((d.xpos, d.xquat)).ravel(), atol=5.1e-7
        )

    async def test_drag_replans_both_sides_at_frozen_time(self):
        ws = await self.client.ws_connect("/live")
        self.addAsyncCleanup(ws.close)
        await ws.receive_json()
        request = dict(type="placeBall", requestId=1, x=1.25, y=-2.30)
        await ws.send_json(request)
        self.assertEqual(
            await ws.receive_json(),
            dict(type="placementRejected", requestId=1, generation=0),
        )
        await ws.send_json({"type": "start", "seed": 43})
        last = await ws.receive_json(timeout=5)
        await ws.send_json({"type": "pause"})
        for _ in range(10):
            try:
                last = await asyncio.wait_for(ws.receive_json(), 0.12)
            except TimeoutError:
                break
        self.assertEqual(last["recovery"], [None, None])
        for bad in (dict(request, x=True), dict(request, requestId=1.5), dict(request, y=None)):
            await ws.send_json(bad)
            self.assertEqual((await ws.receive_json())["type"], "error")
        for rid, x, y in ((1, 1.25, -2.30), (2, -1.6, 1.4), (3, 9, -7)):
            await ws.send_json(dict(request, requestId=rid, x=x, y=y))
            changed = await ws.receive_json(timeout=2)
            self.assertEqual(changed["placement"], rid)
            self.assertEqual(changed["t"], last["t"])
            self.assertEqual(changed["play"], last["play"])
            self.assertEqual(changed["generation"], last["generation"])
            self.assertEqual(changed["xyz"][:-7], last["xyz"][:-7])
            self.assertEqual(changed["ball"], [0, 0, 0])
            expected = [min(7.28, x), max(-4.90, y), 0.11]
            np.testing.assert_allclose(changed["xyz"][-7:-4], expected)
            self.assertEqual(changed["plan"]["t"], last["t"])
            for forecast in changed["plan"]["ball_paths"]:
                np.testing.assert_allclose(forecast[0], expected)
        with self.assertRaises(TimeoutError):
            await asyncio.wait_for(ws.receive_json(), 0.08)
        await ws.send_json({"type": "resume"})
        resumed = await ws.receive_json(timeout=2)
        self.assertAlmostEqual(resumed["t"], last["t"] + 0.02)
        self.assertEqual(resumed["xyz"][-7:-5], [7.28, -4.90])

    async def test_real_goal_whistle_and_full_time(self):
        ws = await self.client.ws_connect("/live")
        self.addAsyncCleanup(ws.close)
        await ws.receive_json()
        await ws.send_json({"type": "speed", "speed": 4})
        await ws.send_json({"type": "start", "seed": 2027})
        decisions, goals, restarts = [], [], []
        previous = None
        attack_ticks = [0, 0]
        searches = [0, 0]
        turnovers = 0
        score = [0, 0]
        for tick in range(361):
            frame = await ws.receive_json(timeout=5)
            self.assertEqual(frame["type"], "frame")
            self.assertAlmostEqual(frame["t"], tick / 50)
            self.assertEqual(frame["done"], tick == 360)
            if frame["score"] != score:
                score = frame["score"]
                goals.append(frame["t"])
            if "reason" in frame:
                restarts.append((frame["play"], frame["t"], frame["reason"]))
            self.assertIn(frame["roles"], [["Attack", "Defend"], ["Defend", "Attack"]])
            attacker = frame["roles"].index("Attack")
            if not frame["done"]:
                attack_ticks[attacker] += 1
            if previous != attacker or "reason" in frame:
                self.assertIn("plan", frame)
                if previous is not None and "reason" not in frame:
                    turnovers += 1
            previous = attacker
            if "plan" in frame:
                plan = frame["plan"]
                self.assertEqual(plan["defender"], 1 - attacker)
                searches[1 - attacker] += 1
                decisions.append(plan["t"])
                self.assertEqual(len(plan["routes"]), 7)
                self.assertEqual(len(plan["ball_paths"]), 4)
                self.assertAlmostEqual(plan["t"], frame["t"])
        self.assertEqual(frame["stats"]["defense"], len(decisions))
        self.assertEqual(frame["stats"]["defenseByPlayer"], searches)
        self.assertEqual(frame["stats"]["turnovers"], turnovers)
        self.assertEqual(frame["stats"]["attackSeconds"], [n / 50 for n in attack_ticks])
        # Compare with a fresh run on this machine. A different processor or
        # solver build may resolve the first tackle and goal differently.
        _, reference = await asyncio.to_thread(game, seconds=7.2, seed=2027, verbose=False)
        causes = Counter(r["reason"] for r in reference["restarts"])
        self.assertEqual(frame["stats"]["restarts"], dict(causes))
        goal_times = [e["t"] for e in reference["goals"]]
        self.assertEqual(frame["stats"]["goalTimes"], goal_times)
        self.assertEqual(score, reference["score"])
        self.assertEqual(len(goals), len(goal_times))
        for visible, actual in zip(goals, goal_times):
            self.assertLessEqual(abs(visible - actual), 0.020001)
        self.assertEqual(
            restarts,
            [(i + 1, e["t"], e["reason"]) for i, e in enumerate(reference["restarts"])],
        )
        self.assertEqual(decisions, [r["t"] for r in reference["defense"]])
        await ws.send_json(dict(type="placeBall", requestId=7, x=0, y=0))
        self.assertEqual(
            await ws.receive_json(timeout=2),
            dict(type="placementRejected", requestId=7, generation=1),
        )


if __name__ == "__main__":
    unittest.main()
