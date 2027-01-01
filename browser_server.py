"""Serve the soccer studio and run an isolated, live MuJoCo match per WebSocket."""

import argparse
import asyncio
from collections import Counter, deque
import hmac
import ipaddress
import json
import logging
import math
from pathlib import Path
import secrets
import socket
import threading
import time
from urllib.parse import urlencode
import webbrowser

from aiohttp import web, WSMsgType
import mujoco as mj
import numpy as np

from full_match import game
from planner import DT

DIST = Path(__file__).resolve().parent / "browser" / "dist"
SESSION = "soccer_session"


class Disconnected(Exception):
    """Stop an in-flight simulation at the next control boundary."""


class Stream:
    """Publish each observed pose before committing the matching motor command."""

    on_plan = True

    def __init__(self, publish, speed=1.0, lunar=False, boosters=True):
        self.boosters = boosters
        self.lunar = lunar
        self.publish = publish
        self.speed = speed
        self.paused = self.stopped = self.finished = False
        self.ready = threading.Condition()
        self.edits = deque()
        self.next_send = None
        self.clock = 0.0
        self.score = [0, 0]
        self.play = -1
        self.last_world = None

    def command(self, action, speed=None):
        with self.ready:
            if action == "stop":
                self.stopped = True
            elif action == "speed":
                self.speed = speed
            elif action in ("pause", "resume"):
                self.paused = action == "pause"
            self.next_send = None
            self.ready.notify_all()

    def enqueue(self, kind, request_id, *values):
        with self.ready:
            if self.finished or self.stopped or len(self.edits) >= 8:
                return False
            self.edits.append((kind, request_id, values))
            self.ready.notify_all()
            return True

    def wait(self):
        """Wake up for an edit even if the simulation clock is paused."""
        with self.ready:
            while not self.stopped:
                if self.edits:
                    return self.edits.popleft()
                if self.paused:
                    self.ready.wait()
                    continue
                now = time.monotonic()
                if self.next_send is None or self.next_send < now - 0.10:
                    self.next_send = now + DT / self.speed
                if self.next_send <= now:
                    self.next_send += DT / self.speed
                    return None
                self.ready.wait(self.next_send - now)
            raise Disconnected

    def __call__(self, m, d, brain, k, start):
        if k == 0:
            self.play += 1
            self.last_world = m, d, brain
            self.fk = mj.MjData(m)
            self.last_plan = None
        score = self.score.copy()
        if brain.scored:
            score[int(brain.goal_side < 0)] += 1
        t = self.clock + k * DT
        packet = self.frame(t, score)
        if k == 0 and self.play:
            packet["reason"] = "goal"
        if brain.continuity.returned:
            packet["event"] = "return"
        self.publish(packet)
        while (edit := self.wait()) is not None:
            kind, request_id, values = edit
            if kind == "gravity":
                brain.set_lunar(*values)
                packet = self.frame(t, score)
                packet["gravityChange"] = request_id
                self.publish(packet)
                continue
            if not brain.place_ball(*values):
                self.publish(dict(type="placementRejected", requestId=request_id))
                continue
            packet = self.frame(t, score)
            packet["placement"] = request_id
            self.publish(packet)
        return True

    def frame(self, t, score, done=False):
        m, d, brain = self.last_world
        # Drawing a pose must not alter the solver's warm start.
        self.fk.qpos[:] = d.qpos
        mj.mj_kinematics(m, self.fk)
        xyz = np.column_stack((self.fk.xpos, self.fk.xquat)).ravel().round(6)
        intent = brain.intent.copy()
        for i, swing in enumerate(brain.swing):
            if brain.recovery[i]:
                intent[i] = brain.recovery[i]
            elif swing and d.time < swing.hit + 0.155:
                intent[i] = "strike" if d.time < swing.hit + 0.03 else "recover"
        packet = dict(
            type="frame",
            t=round(t, 4),
            score=score.copy(),
            play=self.play,
            xyz=xyz.tolist(),
            ball=d.qvel[-6:-3].round(5).tolist(),
            done=done,
            intent=intent,
            roles=brain.roles,
            shotTarget=(
                brain.aim[brain.attacker].tolist()
                if not done
                and not brain.scored
                and not brain.recovery[brain.attacker]
                and brain.intent[brain.attacker] == "shoot"
                else None
            ),
            recovery=brain.recovery.copy(),
            lunar=brain.lunar,
            boosters=brain.boosters,
            jets=brain.jets.level.copy() if not done else [0.0, 0.0],
        )
        history = brain.defense.history
        if history and self.last_plan is not history[-1]:
            self.last_plan = history[-1]
            packet["plan"] = {**self.last_plan, "t": round(self.clock + self.last_plan["t"], 4)}
        return packet

    def run(self, seed, duration):
        data, log = game(seconds=duration, seed=seed, viewer=self, verbose=False, lunar=self.lunar, boosters=self.boosters)
        with self.ready:
            self.finished = True
            queued = list(self.edits)
            self.edits.clear()
        for kind, request_id, _ in queued:
            self.publish(dict(type=kind + "Rejected", requestId=request_id))
        packet = self.frame(log["seconds"], log["score"], done=True)
        events = Counter(row["event"] for row in log["interventions"])
        packet["stats"] = dict(
            seconds=log["seconds"],
            score=log["score"],
            plays=len(log["kickoffs"]),
            goalTimes=[g["t"] for g in log["goals"]],
            falls=events["down"],
            stands=events["up"],
            recoveries=events["up"],
            returns=events["return"] + events["kick-in"],
            placements=events["placement"],
            lunar=packet["lunar"],
            jetTicks=np.count_nonzero(data["jets"], axis=0).tolist(),
            gravityChanges=len(log["gravity_changes"]),
            jetSeconds=(np.count_nonzero(data["jets"], axis=0) * DT).round(4).tolist(),
            peak=log["max_ball_speed"],
            defense=len(log["defense"]),
            defenseByPlayer=log["defense_by_player"],
            turnovers=len(log["turnovers"]),
            attackSeconds=log["attack_seconds"],
            routes=log["route_evaluations"],
            kickTrials=log["rollouts"],
            restarts=dict(Counter(r["reason"] for r in log["restarts"])),
        )
        self.publish(packet)


def app_for(dist=DIST, duration=180.0, lan_ip=None, token=None):
    """Only files beneath dist and the live socket are exposed."""
    dist = Path(dist).resolve()
    hosts = {"127.0.0.1", "localhost"}
    if lan_ip:
        if not token:
            raise ValueError("A LAN session requires a random token")
        hosts.add(lan_ip)
    clients = set()

    def valid(value):
        return hmac.compare_digest(value.encode(), token.encode())

    @web.middleware
    async def guard(request, handler):
        # Reject foreign DNS names and cross-origin scripts even on loopback.
        host = request.host.lower().split(":", 1)[0]
        if host not in hosts:
            raise web.HTTPForbidden()
        if "Origin" in request.headers and request.headers["Origin"] != "http://" + request.host:
            raise web.HTTPForbidden()
        if lan_ip and (host == lan_ip or request.remote != "127.0.0.1"):
            if request.path == "/" and valid(request.query.get("key", "")):
                url = request.rel_url.with_query(
                    {k: v for k, v in request.query.items() if k != "key"}
                )
                response = web.HTTPFound(location=str(url))
                response.set_cookie(SESSION, token, httponly=True, samesite="Strict")
                response.headers["Cache-Control"] = "no-store"
                response.headers["Referrer-Policy"] = "no-referrer"
                raise response
            if not valid(request.cookies.get(SESSION, "")):
                raise web.HTTPForbidden(text="Scan the current QR code in the host terminal.")
        return await handler(request)

    async def send_headers(request, response):
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers.setdefault("Cache-Control", "no-cache")

    async def assets(request):
        rel = request.match_info["path"] or "index.html"
        path = (dist / rel).resolve()
        if (
            not path.is_relative_to(dist)
            or not path.is_file()
            or any(p.startswith(".") for p in Path(rel).parts)
        ):
            raise web.HTTPNotFound()
        return web.FileResponse(path)

    async def live(request):
        if len(clients) >= 4:
            raise web.HTTPServiceUnavailable(text="All simulation slots are occupied")
        ws = web.WebSocketResponse(max_msg_size=1024, heartbeat=20, compress=False)
        await ws.prepare(request)
        clients.add(ws)
        loop = asyncio.get_running_loop()
        stream = task = None
        speed = 1.0
        generation = 0

        def publish(frame):
            frame["generation"] = generation
            payload = json.dumps(frame, separators=(",", ":"), allow_nan=False)
            # Apply socket backpressure. Never accumulate an unbounded frame queue.
            sent = asyncio.run_coroutine_threadsafe(ws.send_str(payload), loop)
            try:
                sent.result(timeout=4)
            except TimeoutError:
                sent.cancel()
                raise ConnectionError("The browser stopped reading frames")

        async def simulate(viewer, seed):
            try:
                await asyncio.to_thread(viewer.run, seed, duration)
            except Disconnected:
                pass
            except ConnectionError:
                await ws.close()
            except Exception:
                logging.exception("Soccer simulation failed")
                if not ws.closed:
                    await ws.send_json({"type": "error", "message": "Match failed. See host log."})

        async def stop():
            if task is not None:
                stream.command("stop")
                await task

        try:
            await ws.send_json({"type": "ready", "duration": duration})
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    break
                try:
                    cmd = json.loads(msg.data)
                    if not isinstance(cmd, dict):
                        raise ValueError
                    name = cmd.get("type")
                    if name in ("start", "reset"):
                        seed = cmd.get("seed", 2027)
                        if type(seed) is not int or not 0 <= seed < 2**32:
                            raise ValueError
                        lunar = cmd.get("lunar", False)
                        boosters = cmd.get("boosters", True)
                        if type(lunar) is not bool or type(boosters) is not bool:
                            raise ValueError
                        await stop()
                        generation += 1
                        stream = Stream(publish, speed, lunar, boosters)
                        task = asyncio.create_task(simulate(stream, seed))
                    elif name == "speed":
                        value = cmd.get("speed")
                        if type(value) not in (int, float) or not 0.25 <= value <= 4:
                            raise ValueError
                        speed = float(value)
                        if stream:
                            stream.command(name, speed)
                    elif name == "gravity":
                        lunar, rid = cmd.get("lunar"), cmd.get("requestId")
                        boosters = cmd.get("boosters")
                        if "boosters" in cmd and type(boosters) is not bool:
                            raise ValueError
                        if type(lunar) is not bool or type(rid) is not int or not 0 <= rid < 2**53:
                            raise ValueError
                        if (
                            not stream
                            or cmd.get("generation", generation) != generation
                            or not stream.enqueue("gravity", rid, lunar, boosters)
                        ):
                            await ws.send_json(
                                dict(type="gravityRejected", requestId=rid, generation=generation)
                            )
                    elif name == "placeBall":
                        x, y, rid = (cmd.get(key) for key in ("x", "y", "requestId"))
                        if (
                            type(rid) is not int
                            or not 0 <= rid < 2**53
                            or any(
                                type(v) not in (float, int) or not -1e6 <= v <= 1e6 for v in (x, y)
                            )
                        ):
                            raise ValueError
                        if not stream or not stream.enqueue("placement", rid, float(x), float(y)):
                            await ws.send_json(
                                dict(type="placementRejected", requestId=rid, generation=generation)
                            )
                    elif name in ("pause", "resume"):
                        if stream:
                            stream.command(name)
                    else:
                        raise ValueError
                except ValueError:
                    await ws.send_json({"type": "error", "message": "Invalid match command"})
        finally:
            await stop()
            clients.discard(ws)
        return ws

    async def shutdown(app):
        await asyncio.gather(*(ws.close(code=1001) for ws in list(clients)))

    app = web.Application(middlewares=[guard])
    app.on_response_prepare.append(send_headers)
    app.on_shutdown.append(shutdown)
    app.router.add_get("/live", live)
    app.router.add_get("/{path:.*}", assets)
    return app


def lan_address():
    # Ask the OS which interface would route this IPv4 packet. No packet is sent.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))
        return s.getsockname()[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Open the local browser")
    parser.add_argument("--lan", action="store_true", help="Allow a phone on trusted Wi-Fi")
    parser.add_argument("--address", help="Private IPv4 interface to use with --lan")
    parser.add_argument("--duration", type=float, default=180)
    parser.add_argument("--mode", choices=("host", "local"), default="host")
    parser.add_argument("--dist", type=Path, default=DIST)
    args = parser.parse_args()
    if not (args.dist / "index.html").is_file():
        parser.error(f"No browser build in {args.dist}. See browser/SERVER.md.")
    if not math.isfinite(args.duration) or not DT <= args.duration <= 180:
        parser.error("Duration must be between 0.02 and 180 seconds")
    if not 1 <= args.port < 65536:
        parser.error("Choose a port from 1 to 65535")
    if args.address and not args.lan:
        parser.error("--address needs --lan")
    hosts = ["127.0.0.1"]
    token = ip = None
    if args.lan:
        try:
            addr = ipaddress.IPv4Address(args.address or lan_address())
            if not addr.is_private or addr.is_loopback or addr.is_unspecified or addr.is_reserved:
                raise ValueError("Choose a private IPv4 address on the local Wi-Fi network")
        except (ValueError, OSError) as exc:
            parser.error(f"Cannot identify the Wi-Fi interface. Use --lan --address IP. {exc}")
        ip = str(addr)
        token = secrets.token_urlsafe(20)
        hosts.append(ip)
    local = f"http://127.0.0.1:{args.port}/?mode={args.mode}"

    def started(_message):
        print(f"Computer   {local}")
        if ip:
            import qrcode

            query = urlencode({"mode": args.mode, "key": token})
            url = f"http://{ip}:{args.port}/?{query}"
            print(f"Phone      {url}\nKeep this link private. Use trusted Wi-Fi only.")
            qr = qrcode.QRCode(border=2)
            qr.add_data(url)
            qr.print_ascii(invert=True)
        print("Stop with Control-C in this window.", flush=True)
        if args.open:
            webbrowser.open(local)

    app = app_for(args.dist, round(args.duration / DT) * DT, ip, token)
    web.run_app(app, host=hosts, port=args.port, print=started, access_log=None, shutdown_timeout=5)


if __name__ == "__main__":
    main()
