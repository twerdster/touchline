"""Small CPU PPO for a residual controller with fixed Gaussian exploration.

Rollouts store the raw sample, before the environment bounds or scales it.
Each batch uses one exploration standard deviation for all steps and joints.
"""

import json

import numpy as np


def gae(rewards, values, dones, bootstrap, gamma=0.985, lam=0.95):
    """Return lambda targets and advantages, masking resets separately per worker."""
    r, v, end, tail = (np.asarray(x, dtype=np.float64) for x in (rewards, values, dones, bootstrap))
    if r.ndim != 2 or v.shape != r.shape or end.shape != r.shape or tail.shape != r.shape[1:]:
        raise ValueError("Expected rewards, values and dones [T,N], bootstrap [N]")
    if not 0 <= gamma <= 1 or not 0 <= lam <= 1 or not np.isin(end, [0, 1]).all():
        raise ValueError("Invalid discount, trace decay or terminal mask")
    if not all(np.isfinite(x).all() for x in (r, v, tail)):
        raise FloatingPointError("Nonfinite trajectory")
    adv = np.empty_like(v)
    carry = np.zeros_like(tail)
    for t in range(len(r) - 1, -1, -1):
        discount = gamma * (1.0 - end[t])
        delta = r[t] + discount * tail - v[t]
        carry = delta + discount * lam * carry
        adv[t] = carry
        tail = v[t]
    return v + adv, adv


def _surrogate(mu, action, old_mu, adv, std):
    """Clipped negative objective, derivative w.r.t. mean and diagnostics."""
    # Equal covariance gives a closed-form KL and a cancellation-free log ratio.
    change = (mu - old_mu) / std
    error = (action - mu) / std
    kl = 0.5 * np.sum(change * change, axis=1)
    log_ratio = np.sum(change * error, axis=1) + kl
    ratio = np.exp(np.clip(log_ratio, -60, 60))
    clipped = np.clip(ratio, 0.8, 1.2)
    active = np.where(adv >= 0, ratio <= 1.2, ratio >= 0.8)
    loss = -np.minimum(adv * ratio, adv * clipped).mean()
    grad = -(active * adv * ratio)[:, None] * error / (len(mu) * std)
    return loss, grad, kl.mean(), np.mean(clipped != ratio)


class PPO:
    """Separate 64-unit actor and critic, each with its own Adam clock."""

    def __init__(self, obs_dim, act_dim, seed):
        self.rng = np.random.default_rng(seed)
        self.p = {}
        for tag, out, gain in (("", act_dim, 0.01), ("v", 1, 1.0)):
            self.p[tag + "w1"] = self.rng.normal(0, np.sqrt(2 / obs_dim), (obs_dim, 64))
            self.p[tag + "b1"] = np.zeros(64)
            self.p[tag + "w2"] = self.rng.normal(0, gain / 8, (64, out))
            self.p[tag + "b2"] = np.zeros(out)
        self.m = {k: np.zeros_like(x) for k, x in self.p.items()}
        self.v = {k: np.zeros_like(x) for k, x in self.p.items()}
        self.steps = {"": 0, "v": 0}

    def _forward(self, x, tag):
        p = self.p
        h = np.tanh(x @ p[tag + "w1"] + p[tag + "b1"])
        return h, h @ p[tag + "w2"] + p[tag + "b2"]

    def predict(self, obs):
        x = np.asarray(obs, dtype=np.float64)
        if x.ndim != 2 or x.shape[1] != self.p["w1"].shape[0]:
            raise ValueError("Expected observations [N,obs_dim]")
        return self._forward(x, "")[1], self._forward(x, "v")[1][:, 0]

    def _step(self, tag, x, h, dy, lr):
        dh = (dy @ self.p[tag + "w2"].T) * (1 - h * h)
        grad = {"w1": x.T @ dh, "b1": dh.sum(0), "w2": h.T @ dy, "b2": dy.sum(0)}
        norm = np.sqrt(sum(np.sum(g * g) for g in grad.values()))
        if not np.isfinite(norm):
            raise FloatingPointError("Nonfinite PPO gradient")
        self.steps[tag] += 1
        t = self.steps[tag]
        for name, g in grad.items():
            k = tag + name
            g *= 0.5 / max(norm, 0.5)
            m, v = self.m[k], self.v[k]
            m *= 0.9
            m += 0.1 * g
            v *= 0.999
            v += 0.001 * g * g
            self.p[k] -= (lr / (1 - 0.9**t)) * m / (np.sqrt(v / (1 - 0.999**t)) + 1e-8)

    def update(self, obs, actions, old_mu, old_values, returns, advantages, std, lr):
        x, a, mu0, v0, target, adv = (
            np.asarray(z, dtype=np.float64)
            for z in (obs, actions, old_mu, old_values, returns, advantages)
        )
        n = len(x)
        if (n == 0 or x.shape != (n, self.p["w1"].shape[0])
                or a.shape != (n, self.p["b2"].size) or mu0.shape != a.shape
                or any(z.shape != (n,) for z in (v0, target, adv))):
            raise ValueError("Mismatched PPO rollout dimensions")
        if not all(np.isfinite(z).all() for z in (x, a, mu0, v0, target, adv, std, lr)):
            raise FloatingPointError("Nonfinite PPO input")
        if std <= 0 or lr < 0:
            raise ValueError("PPO requires positive std and nonnegative learning rate")
        adv = (adv - adv.mean()) / max(adv.std(), 1e-8)
        before = self.steps.copy()
        stop = False
        for _ in range(4):
            order = self.rng.permutation(n)
            for start in range(0, n, 128):
                idx = order[start:start + 128]
                xb = x[idx]
                if not stop:
                    h, mu = self._forward(xb, "")
                    _, g, kl, _ = _surrogate(mu, a[idx], mu0[idx], adv[idx], std)
                    stop = bool(kl > 0.025)
                    if not stop:
                        self._step("", xb, h, g, lr)
                # The critic can keep fitting after actor early stopping.
                h, val = self._forward(xb, "v")
                self._step("v", xb, h, (val - target[idx, None]) / len(idx), lr)
        mu, val = self.predict(x)
        loss, _, kl, fraction = _surrogate(mu, a, mu0, adv, std)
        metrics = dict(
            policy_loss=float(loss), kl=float(kl), clip_fraction=float(fraction),
            value_loss=float(0.5 * np.mean((val - target) ** 2)),
            explained_variance=float(1 - np.var(target - v0) / np.var(target))
            if np.var(target) > 1e-10 else 0.0,
            actor_steps=self.steps[""] - before[""],
            critic_steps=self.steps["v"] - before["v"], early_stop=stop,
        )
        if not all(np.isfinite(z) for z in metrics.values()):
            raise FloatingPointError("Nonfinite PPO diagnostics")
        return metrics

    def state_dict(self):
        """Pickle-free checkpoint with both optimizers and minibatch RNG."""
        state = {prefix + k: v.copy() for prefix, table in
                 (("", self.p), ("adam_m_", self.m), ("adam_v_", self.v)) for k, v in table.items()}
        state["adam_steps"] = np.array([self.steps[""], self.steps["v"]], dtype=np.int64)
        state["ppo_rng"] = np.frombuffer(json.dumps(self.rng.bit_generator.state).encode(), np.uint8)
        return state

    def load_state_dict(self, d):
        for prefix, table in (("", self.p), ("adam_m_", self.m), ("adam_v_", self.v)):
            for k, dest in table.items():
                x = np.asarray(d[prefix + k])
                if x.shape != dest.shape or not np.isfinite(x).all() or (table is self.v and (x < 0).any()):
                    raise ValueError(f"Invalid checkpoint array {prefix + k}")
                dest[:] = x
        self.steps[""], self.steps["v"] = map(int, d["adam_steps"])
        self.rng.bit_generator.state = json.loads(np.asarray(d["ppo_rng"]).tobytes())
