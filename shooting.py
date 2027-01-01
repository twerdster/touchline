"""CPU-parallel short-horizon evaluation for the live controller.

Workers never write to the live scene. Each receives an independent integration
state, gait phase and last network actions. Returning scores in submission
order preserves tie-breaking and makes this path comparable with serial runs.
"""

import multiprocessing as mp
import os
import time
from concurrent.futures import ProcessPoolExecutor

import mujoco as mj
import numpy as np

from engine import create

_SPEC = mj.mjtState.mjSTATE_INTEGRATION
_private = None


def _init():
    global _private
    from planner import Planner

    _private = Planner(*create())


def _warmup(delay):
    time.sleep(delay)
    return os.getpid()


def _score(job):
    state, memory, cmd, aim, swings, idx, motion, steps = job
    solver = _private
    mj.mj_setState(solver.m, solver.d, state, _SPEC)
    for p, (phase, last) in zip(solver.players, memory):
        p.phase = phase
        p.last[:] = last
    solver.last[:] = cmd
    solver.aim[:] = aim
    solver.swing = swings
    return solver.evaluate(idx, motion, steps)


class ShootPool:
    def __init__(self, workers):
        self.executor = ProcessPoolExecutor(
            max_workers=workers, mp_context=mp.get_context("spawn"), initializer=_init
        )
        # Pay the startup cost before the first control tick.
        list(self.executor.map(_warmup, [0.035] * workers))

    def evaluate(self, planner, i, motions, steps):
        state = np.empty(mj.mj_stateSize(planner.m, _SPEC))
        mj.mj_getState(planner.m, planner.d, state, _SPEC)
        memory = [(p.phase, p.last) for p in planner.players]
        jobs = [
            (state, memory, planner.last, planner.aim, planner.swing, i, motion, steps)
            for motion in motions
        ]
        return list(self.executor.map(_score, jobs))

    def close(self):
        self.executor.shutdown()
