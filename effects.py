"""Stereo Foley generated from simulation events. No sampled audio or music."""

import wave

import mujoco as mj
import numpy as np
from scipy.signal import butter, sosfilt

from engine import create

RATE = 48000


def events(run):
    """Infer heel/toe touchdown from sole height and use logged ball contact times."""
    m, d, _ = create()
    feet = [m.geom(p + s + "_foot4_collision").id for p in ("a_", "d_") for s in ("left", "right")]
    xyz = []
    for pose in run.q:
        d.qpos[:] = pose
        mj.mj_fwdPosition(m, d)
        xyz.append(d.geom_xpos[feet].copy())
    xyz = np.array(xyz)
    out = []
    for j in range(4):
        z = xyz[:, j, 2]
        last = -1.0
        for k in np.flatnonzero((z[:-1] > 0.014) & (z[1:] <= 0.014)):
            if k * run.dt - last < 0.215 or k < 3:
                continue
            speed = (z[k - 2] - z[k + 1]) / (3.0 * run.dt)
            if speed < 0.065:
                continue
            last = (k + 1) * run.dt
            out.append((last, "step", min(1.0, 0.27 + speed), xyz[k, j, 0]))
    last = -1
    for e in run.report["contacts"]:
        t = e["t"]
        if t - last < 0.052:
            continue
        last = t
        k = round(t / run.dt)
        dv = np.linalg.norm(
            run.data["qvel"][min(k + 2, len(xyz) - 1), -6:-3]
            - run.data["qvel"][max(0, k - 2), -6:-3]
        )
        kind = "kick" if e["body"] != "world" else ("net" if "net" in e["geom"] else "board")
        out.append((t, kind, np.clip(0.17 + dv * 0.22, 0.13, 1.0), e["xyz"][0]))
    v = run.data["qvel"][:, -4]
    for k in np.flatnonzero((v[:-1] < -0.32) & (v[1:] > 0.1)):
        if run.q[k, -5] < 0.137 and not any(
            abs(t - k * run.dt) < 0.07 and kind == "kick" for t, kind, _, _ in out
        ):
            out.append((k * run.dt, "bounce", min(abs(v[k]) * 0.55, 1.0), run.q[k, -7]))
    if "restarts" in run.report:
        # Timestamp referee cues on the uninterrupted match clock. Ignore
        # artificial heel and bounce events spanning a kickoff reset.
        cuts = [r["t"] for r in run.report["restarts"]]
        out = [
            e
            for e in out
            if e[1] not in ("bounce", "step") or not any(abs(e[0] - t) < 0.05 for t in cuts)
        ]
        out.extend((t, "whistle", 0.58, 0.0) for t in [0.10] + cuts)
        for delta in (0.72, 0.46):
            out.append((run.duration - delta, "whistle", 0.85, 0.0))
    return out


def soundtrack(shots, fps, path):
    n = round(sum(round(s.seconds * fps) for s in shots) * RATE / fps)
    rng = np.random.default_rng(51402)
    mix = np.zeros((n, 2))

    def noise(size, lo, hi):
        y = sosfilt(
            butter(2, [lo, hi], fs=RATE, btype="bandpass", output="sos"), rng.normal(size=size)
        )
        return y / (np.std(y) + 1e-12)

    # Wind in a small outdoor enclosure. Modulated filtered noise, no music.
    t = np.arange(n) / RATE
    for channel in range(2):
        mix[:, channel] = (0.0048 * noise(n, 85, 370) + 0.0022 * noise(n, 460, 4200)) * (
            0.87 + 0.13 * np.sin(1.91 * t + 0.2 * channel)
        )
    cached = {}
    start = 0.0
    for shot in shots:
        key = shot.run.path
        if key not in cached:
            cached[key] = events(shot.run)
        for when, kind, gain, x in cached[key]:
            if not shot.start <= when < shot.end:
                continue
            at = round((start + (when - shot.start) / shot.rate) * RATE)
            span = min(round(0.38 * RATE), n - at)
            if span <= 0:
                continue
            a = np.arange(span) / RATE
            tau = a * (shot.rate**0.37)

            def ring(hz, decay, sweep=0.0):
                return np.sin(2 * np.pi * hz * (tau + sweep * (1.0 - np.exp(-tau * 54)))) * np.exp(
                    -tau / decay
                )

            def burst(lo, hi, decay):
                return noise(span, lo, hi) * np.exp(-tau / decay)

            if kind == "whistle":
                # Two closely spaced whistle chambers with an airy attack.
                env = np.minimum(1.0, a / 0.012) * np.clip((0.205 - a) / 0.055, 0.0, 1.0)
                phase = (
                    tau
                    + 0.000085 * np.sin(2 * np.pi * 31 * tau)
                    - 0.00055 * (1.0 - np.exp(-85 * tau))
                )
                snd = env * (
                    0.054 * np.sin(2 * np.pi * 2480 * phase)
                    + 0.037 * np.sin(2 * np.pi * 2545 * phase)
                    + 0.009 * noise(span, 1750, 4600)
                )
            elif kind == "step":
                snd = (
                    0.069 * ring(83, 0.047, 0.004)
                    + 0.027 * burst(240, 1460, 0.040)
                    + 0.013 * burst(1900, 5800, 0.032)
                    + 0.012 * ring(661, 0.023)
                )
            elif kind == "kick":
                snd = (
                    0.40 * ring(102, 0.073, 0.005)
                    + 0.115 * ring(224, 0.034, 0.003)
                    + 0.121 * burst(175, 1200, 0.03)
                    + 0.070 * burst(2200, 8400, 0.011)
                )
            elif kind == "board":
                snd = (
                    0.24 * ring(155, 0.075, 0.002)
                    + 0.10 * ring(352, 0.039)
                    + 0.079 * burst(200, 1200, 0.052)
                )
            elif kind == "net":
                snd = 0.099 * burst(530, 3800, 0.084) + 0.045 * burst(110, 520, 0.13)
            else:
                snd = 0.12 * ring(117, 0.053, 0.004) + 0.039 * burst(220, 1400, 0.026)
            pan = np.clip(0.5 + x * 0.066, 0.12, 0.88)
            snd *= np.minimum(1.0, a / 0.0012) * gain
            mix[at : at + span] += snd[:, None] * np.sqrt([1.0 - pan, pan])
        start += round(shot.seconds * fps) / fps
    for lag, vol in ((0.031, 0.095), (0.052, 0.070), (0.089, 0.043), (0.114, 0.032)):
        k = round(lag * RATE)
        mix[k:] += vol * mix[:-k, ::-1]
    mix = np.tanh(mix * 2.25)
    mix *= np.minimum(1.0, np.minimum(t / 0.055, (t[-1] - t) / 0.14))[:, None]
    with wave.open(str(path), "wb") as f:
        f.setparams((2, 2, RATE, 0, "NONE", "not compressed"))
        f.writeframes(np.asarray(mix * 31400, dtype="<i2").tobytes())
