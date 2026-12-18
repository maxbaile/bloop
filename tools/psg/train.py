"""Train the sleep-stage model of src/lib/analytics/sleep.ts on laboratory nights. Needs only numpy.

    bun tools/psg/features.ts tools/psg/pre tools/psg/features.json
    python3 tools/psg/train.py tools/psg/features.json --out src/lib/analytics/sleep-model.ts
    python3 tools/psg/train.py tools/psg/features.json --folds tools/psg/folds   # then eval.ts <pre> <folds>

--out fits on every night and writes the app's weights. --folds writes one model per person, fitted without
that person, from several random starts, so eval.ts can score the whole app pipeline on sleepers the model never saw.
"""
import argparse
import json
import os
from multiprocessing import Pool

import numpy as np

HIDDEN, NETS, EPOCHS, L2, DROPOUT, BATCH, RATE = 24, 2, 10, 4e-3, 0.3, 512, 3e-3
SCALE = 0.35  # neighbouring epochs are not independent: their evidence is scaled down before Viterbi
CLIP = 4
# The naps cut out of the nights are all real sleep, but by day people also sit still awake. Calibrated on these naps
# alone, the model takes such moments for sleep: it starts from the night calibration and moves this far toward theirs.
NAP_WEIGHT = 0.25


def fit_net(x, y, seed):
    """One hidden tanh layer and a softmax, cross-entropy, Adam with a cosine rate."""
    r = np.random.RandomState(seed)
    n, f = x.shape
    target = np.eye(4)[y]
    p = [r.randn(f, HIDDEN) * np.sqrt(1 / f), np.zeros(HIDDEN), r.randn(HIDDEN, 4) * np.sqrt(1 / HIDDEN), np.zeros(4)]
    m, v, k = [np.zeros_like(a) for a in p], [np.zeros_like(a) for a in p], 0
    for e in range(EPOCHS):
        order, rate = r.permutation(n), RATE * (0.5 * (1 + np.cos(np.pi * e / EPOCHS)) + 0.02)
        for i in range(0, n, BATCH):
            j = order[i : i + BATCH]
            h = np.tanh(x[j] @ p[0] + p[1])
            keep = (r.rand(*h.shape) > DROPOUT) / (1 - DROPOUT)
            z = (h * keep) @ p[2] + p[3]
            q = np.exp(z - z.max(1, keepdims=True))
            q /= q.sum(1, keepdims=True)
            g = (q - target[j]) / len(j)
            gh = (g @ p[2].T) * keep * (1 - h**2)
            grads = [x[j].T @ gh + L2 * p[0], gh.sum(0), (h * keep).T @ g + L2 * p[2], g.sum(0)]
            k += 1
            for a in range(4):
                m[a] = 0.9 * m[a] + 0.1 * grads[a]
                v[a] = 0.999 * v[a] + 0.001 * grads[a] ** 2
                p[a] -= rate * (m[a] / (1 - 0.9**k)) / (np.sqrt(v[a] / (1 - 0.999**k)) + 1e-8)
    return p


def log_probs(p, x):
    z = np.tanh(x @ p[0] + p[1]) @ p[2] + p[3]
    top = z.max(1, keepdims=True)
    return z - top - np.log(np.exp(z - top).sum(1, keepdims=True))


def viterbi(score, trans):
    n, d = len(score), score[0].copy()
    back = np.zeros((n, 4), int)
    for i in range(1, n):
        step = d[:, None] + trans
        back[i] = step.argmax(0)
        d = step.max(0) + score[i]
    path = np.zeros(n, int)
    path[-1] = d.argmax()
    for i in range(n - 1, 0, -1):
        path[i - 1] = back[i][path[i]]
    return path


def train(nights, seed=0):
    x, y = np.vstack([n["x"] for n in nights]), np.concatenate([n["y"] for n in nights])
    ok = y >= 0
    mean, sd = np.nanmean(x[ok], 0), np.nanstd(x[ok], 0) + 1e-9
    norm = lambda a: np.nan_to_num(np.clip((a - mean) / sd, -CLIP, CLIP), nan=0.0)
    nets = [fit_net(norm(x[ok]), y[ok], NETS * seed + s) for s in range(NETS)]
    share = np.bincount(y[ok], minlength=4) / ok.sum()
    naps = [n for n in nights if n["kind"] == "nap" and not n["altered"]]
    nights = [n for n in nights if n["kind"] == "night" and not n["altered"]]
    trans = np.ones((4, 4))
    for n in nights:
        a, b = n["y"][:-1], n["y"][1:]
        np.add.at(trans, (a[(a >= 0) & (b >= 0)], b[(a >= 0) & (b >= 0)]), 1)
    trans /= trans.sum(1, keepdims=True)

    def calibrate(sleeps):
        """Class offsets that make the decoded stage shares of these sleeps match the laboratory's."""
        scores = [np.mean([log_probs(p, norm(n["x"])) for p in nets], 0) for n in sleeps]
        truth = np.concatenate([n["y"] for n in sleeps])
        target = np.bincount(truth[truth >= 0], minlength=4) / (truth >= 0).sum()
        offset = -np.log(share)
        for _ in range(10):
            paths = [viterbi(SCALE * (s + offset), np.log(trans))[n["y"] >= 0] for s, n in zip(scores, sleeps)]
            got = np.bincount(np.concatenate(paths), minlength=4) / (truth >= 0).sum()
            offset = offset + 0.7 * np.log((target + 0.005) / (got + 0.005))
        return np.round(offset, 4).tolist()

    night, nap = np.array(calibrate(nights)), np.array(calibrate(naps))
    rows = lambda w, b: np.round(np.c_[w.T, b], 4).tolist()
    return {
        "mean": np.round(mean, 4).tolist(),
        "sd": np.round(sd, 4).tolist(),
        "nets": [{"hidden": rows(p[0], p[1]), "out": rows(p[2], p[3])} for p in nets],
        "offset": night.tolist(),
        "shortOffset": np.round(night + NAP_WEIGHT * (nap - night), 4).tolist(),
        "scale": SCALE,
        "trans": np.round(trans, 5).tolist(),
    }


def without(args):
    nights, person, folder, seed = args
    with open(os.path.join(folder, str(seed), f"{person}.json"), "w") as f:
        json.dump(train([n for n in nights if n["id"] != person], seed), f)


HEADER = """// Generated by tools/psg/train.py: do not edit by hand.
// Trained on "Motion and heart rate from a wrist-worn wearable and labeled sleep from polysomnography"
// (Walch et al., Sleep 2019; PhysioNet, ODC-By 1.0). See docs/SLEEP-MODEL.md.
export type StageModel = {
  /** Feature standardization. */
  mean: number[];
  sd: number[];
  /** Per unit: one weight per input, then the bias. Classes: wake, light, deep, REM. */
  nets: { hidden: number[][]; out: number[][] }[];
  /** Added to the mean log-probability: class prior and share calibration. */
  offset: number[];
  /** The same, calibrated on short sleeps (naps). */
  shortOffset: number[];
  scale: number;
  /** P(next epoch's stage | this epoch's stage). */
  trans: number[][];
};

// prettier-ignore
export const STAGE_MODEL: StageModel = """

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("features")
    ap.add_argument("--out")
    ap.add_argument("--folds")
    ap.add_argument("--seeds", type=int, default=5, help="models per left-out person, from different random starts")
    a = ap.parse_args()
    np.seterr(all="ignore")  # numpy on macOS raises spurious matmul warnings; results are checked below
    data = json.load(open(a.features))
    data = [{"id": n["id"], "kind": n["kind"], "altered": n["altered"], "x": np.array([[np.nan if v is None else v for v in r] for r in n["x"]], float), "y": np.array(n["y"])} for n in data]
    if a.folds:
        for s in range(a.seeds):
            os.makedirs(os.path.join(a.folds, str(s)), exist_ok=True)
        with Pool() as pool:
            pool.map(without, [(data, p, a.folds, s) for s in range(a.seeds) for p in sorted({n["id"] for n in data})], chunksize=1)
    if a.out:
        model = train(data)
        assert np.isfinite(np.concatenate([np.ravel(v) for n in model["nets"] for v in (n["hidden"], n["out"])])).all()
        body = json.dumps(model, separators=(", ", ": ")).replace('], [', '],\n  [').replace('"', "")
        open(a.out, "w").write(HEADER + body + ";\n")
