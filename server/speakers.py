"""Who speaks when? Compares voices inside one recording, with nothing but numpy.
Reads one JSON object from standard input: {"wav": mono 16-bit file, "words": [[start, end], ...], "silences": [[start, end], ...],
"count": how many people speak, when that is known}
Prints {"who": [speaker of each word, or null], "speakers": how many, "sure": 0..1}.

The recording's own sounds are sorted into a few dozen kinds (a Gaussian mixture), and voices are compared kind by
kind, so that two people are told apart by how they sound and not by what they happen to say. One speaker is the
answer unless the voices are clearly further apart than one voice is from itself."""
import json
import sys
import wave

import numpy as np

RATE, HOP, WIN, FFT = 16000, 160, 400, 512
KINDS, MOST = 8, 6
APART = 0.24      # how far apart two voices must be, see far(). One voice split in two stays under 0.21
PITCH = 0.9       # how much a difference in pitch adds to that


def sound(path):
    with wave.open(path) as w:
        if w.getsampwidth() != 2:
            raise ValueError("The sound must be 16-bit")
        x = np.frombuffer(w.readframes(w.getnframes()), np.int16).reshape(-1, w.getnchannels()).mean(1).astype(np.float32) / 32768
        rate = w.getframerate()
    return x if rate == RATE else np.interp(np.arange(int(len(x) * RATE / rate)) * rate / RATE, np.arange(len(x)), x).astype(np.float32)


def features(x):
    """Per 10 ms: 19 numbers for the colour of the sound, its level in dB, its pitch (log2 Hz, nan where there is none)."""
    mel = lambda f: 2595 * np.log10(1 + f / 700)
    edges = 700 * (10 ** (np.linspace(mel(90), mel(7400), 28) / 2595) - 1)
    freqs = np.arange(FFT // 2 + 1) * RATE / FFT
    bank = np.array([np.maximum(0, np.minimum((freqs - a) / (b - a), (c - freqs) / (c - b))) for a, b, c in zip(edges, edges[1:], edges[2:])], np.float32)
    dct = np.cos(np.pi * np.arange(1, 20)[:, None] * (np.arange(26) + 0.5) / 26).astype(np.float32)
    n = max(0, (len(x) - 640) // HOP + 1)
    colour, level, pitch = np.zeros((n, 19), np.float32), np.full(n, -90, np.float32), np.full(n, np.nan, np.float32)
    pre = np.append(x[:1], x[1:] - 0.97 * x[:-1])
    window, wide = np.hamming(WIN).astype(np.float32), np.hanning(640).astype(np.float32)
    shape = np.fft.irfft(np.abs(np.fft.rfft(wide, 1280)) ** 2)[:290]
    low, high = RATE // 380, RATE // 65
    for at in range(0, n, 4000):
        i = np.arange(at, min(n, at + 4000))
        cut = lambda s, size: s[i[:, None] * HOP + np.arange(size)[None]]
        level[i] = 10 * np.log10((cut(x, WIN) ** 2).mean(1) + 1e-9)
        power = np.abs(np.fft.rfft(cut(pre, WIN) * window, FFT)) ** 2
        colour[i] = np.log(power @ bank.T + 1e-8) @ dct.T
        y = cut(x, 640)
        own = np.fft.irfft(np.abs(np.fft.rfft((y - y.mean(1, keepdims=True)) * wide, 1280)) ** 2)[:, :290]
        own = own / (own[:, :1] + 1e-9) / (shape / shape[0])
        span = own[:, low:high] - 0.0004 * np.arange(low, high)  # of equal peaks the shortest is the voice, the rest are its multiples
        best = span.argmax(1) + low
        good = own[np.arange(len(i)), best] > 0.55
        pitch[i[good]] = np.log2(RATE / best[good])
    return colour, level, pitch


def mixture(x, kinds, turns=12):
    """A Gaussian mixture with one spread per kind and direction."""
    rng = np.random.default_rng(1)
    if len(x) > 40000:
        x = x[np.sort(rng.choice(len(x), 40000, replace=False))]
    mid = x[rng.choice(len(x), kinds, replace=False)]
    for _ in range(8):
        near = ((x[:, None] - mid[None]) ** 2).sum(2).argmin(1) if len(x) * kinds < 2e6 else np.concatenate([((p[:, None] - mid[None]) ** 2).sum(2).argmin(1) for p in np.array_split(x, 20)])
        mid = np.array([x[near == k].mean(0) if (near == k).sum() > 2 else x[rng.integers(len(x))] for k in range(kinds)])
    var, share = np.tile(x.var(0), (kinds, 1)), np.full(kinds, 1 / kinds)
    for _ in range(turns):
        r = belongs(x, mid, var, share)
        n = r.sum(0) + 1e-6
        mid = r.T @ x / n[:, None]
        var = np.maximum(r.T @ x ** 2 / n[:, None] - mid ** 2, 0.05 * x.var(0))
        share = n / n.sum()
    return mid, var, share


def belongs(x, mid, var, share):
    """How much each moment belongs to each kind of sound."""
    out = []
    for p in np.array_split(x, max(1, len(x) // 20000)):
        like = np.log(share) - 0.5 * np.log(var).sum(1) - 0.5 * ((p ** 2) @ (1 / var).T - 2 * p @ (mid / var).T + (mid ** 2 / var).sum(1))
        like -= like.max(1, keepdims=True)
        e = np.exp(like)
        out.append(e / e.sum(1, keepdims=True))
    return np.concatenate(out).astype(np.float32)


def far(a, b):
    """How far apart one voice is from each of several others, kind by kind, less what chance alone would give for so
    little sound. A voice is (how much of each kind, the sums of its colour, the sum of its pitch, how often it has one)."""
    n = a[0] * b[0] / (a[0] + b[0] + 1e-6)
    gap = ((a[1] / (a[0][..., None] + 1e-6) - b[1] / (b[0][..., None] + 1e-6)) ** 2).mean(-1)
    colour = ((n * gap).sum(-1) - 6 * np.minimum(1, n / 6).sum(-1)) / (n.sum(-1) + 1e-6)  # neighbouring moments are alike, so six of them count as one
    tone = np.where((a[3] > 20) & (b[3] > 20), np.abs(a[2] / np.maximum(1, a[3]) - b[2] / np.maximum(1, b[3])), 0)
    return np.maximum(0, colour) + PITCH * np.maximum(0, tone - 0.05), n.sum(-1)


def cluster(parts):
    """Join the two most alike again and again. For each number of voices from MOST to 2: what belongs to each."""
    all_ = [np.array([p[k] for p in parts], np.float64) for k in range(4)]
    members, live = [[i] for i in range(len(parts))], np.ones(len(parts), bool)
    cost = np.full((len(parts), len(parts)), np.inf)
    one = lambda i: [v[i] for v in all_]
    for i in range(len(parts)):
        d, n = far(one(i), all_)
        cost[i] = d * n
        cost[i, i] = np.inf
    steps = {}
    while live.sum() > 1:
        if live.sum() <= MOST:
            on = np.where(live)[0]
            steps[len(on)] = ([list(members[i]) for i in on], [tuple(np.copy(v) for v in one(i)) for i in on])
        i, j = np.unravel_index(cost.argmin(), cost.shape)
        for v in all_:
            v[i] += v[j]
        members[i] += members[j]
        live[j] = False
        cost[j], cost[:, j] = np.inf, np.inf
        d, n = far(one(i), all_)
        cost[i] = np.where(live, d * n, np.inf)
        cost[i, i] = np.inf
        cost[:, i] = cost[i]
    return steps


def pieces(words, silences):
    """Words said in one go, in stretches short enough to hold one voice."""
    out = []
    for i, (s, e) in enumerate(words):
        last = out[-1] if out else None
        if last and s - words[i - 1][1] < 0.22 and s - words[last[0]][0] < 2.5 and not any(a >= words[i - 1][0] and b <= e for a, b in silences):
            last.append(i)
        else:
            out.append([i])
    return out


def speakers(x, words, silences, count=0):
    nobody = {"who": [None] * len(words), "speakers": 0, "sure": 0}
    colour, level, pitch = features(x)
    if not len(words) or len(level) < 100:
        return nobody
    inside = np.full(len(level), -1)
    for i, (s, e) in enumerate(words):
        inside[int(s / 0.01):max(int(s / 0.01) + 1, int(e / 0.01))] = i
    said = inside >= 0
    if said.sum() < 100:
        return nobody
    said &= level > np.percentile(level[said], 90) - 25
    one = {"who": [0] * len(words), "speakers": 1, "sure": 1}
    at = np.where(said)[0]
    if len(at) < (200 if count > 1 else 600) or count == 1:
        return one
    y = colour[at]
    y = (y - y.mean(0)) / (y.std(0) + 1e-6)
    mid, var, share = mixture(y, KINDS)
    kinds = belongs(y, mid, var, share)
    spread = np.sqrt(var)

    def stats(sel):
        r, v, t = kinds[sel], y[sel], pitch[at[sel]]
        n = r.sum(0)
        t = t[~np.isnan(t)]
        return n, (r.T @ v - n[:, None] * mid) / spread, float(t.sum()), float(len(t))

    owner = inside[at]
    marks = [(owner >= g[0]) & (owner <= g[-1]) for g in pieces(words, silences)]
    good = [i for i, m in enumerate(marks) if m.sum() >= 50]
    good = good[::1 + len(good) // 1200]  # enough to know the voices of an hour; the rest is placed below
    if len(good) < 2:
        return one
    steps = cluster([stats(marks[i]) for i in good])

    def place(voices):
        """Every word on its own: which voice fits it best, with a price on changing the speaker in mid-flow."""
        who = None
        for _ in range(3):
            score = []
            for n, f, _t, _c in voices:
                m = mid + (f / (n[:, None] + 8)) * spread
                score.append(-0.5 * (((y ** 2) @ (1 / var).T - 2 * y @ (m / var).T + (m ** 2 / var).sum(1)) * kinds).sum(1))
            score = np.stack(score, 1)
            tone, height = np.array([v[2] / max(1, v[3]) for v in voices]), pitch[at]
            score -= np.where(np.isnan(height)[:, None], 0, np.minimum(9, ((np.nan_to_num(height)[:, None] - tone) / 0.18) ** 2) / 2)
            each = np.zeros((len(words), len(voices)))
            np.add.at(each, owner, score / 6)
            best, back = each[0], []
            for i in range(1, len(words)):
                pause = words[i][0] - words[i - 1][1]
                jump = best.max() - (4 if pause > 0.22 else 9 if pause > 0.08 else 14)
                back.append(np.where(best >= jump, np.arange(len(voices)), best.argmax()))
                best = np.maximum(best, jump) + each[i]
            path = [int(best.argmax())]
            for b in reversed(back):
                path.append(int(b[path[-1]]))
            path = path[::-1]
            if path == who:
                break
            who = path
            spoken = np.array(who)[owner]
            if min((spoken == k).sum() for k in range(len(voices))) < 100:
                break
            voices = [stats(spoken == k) for k in range(len(voices))]
        gap = min(float(far(a, b)[0]) for i, a in enumerate(voices) for b in voices[:i])
        order = {k: i for i, k in enumerate(dict.fromkeys(who))}  # in the order they are first heard
        return [order[k] for k in who], gap, min(v[0].sum() for v in voices)

    for k in sorted(steps, reverse=True):
        if count and k != min(count, max(steps)):
            continue
        members, voices = steps[k]
        if not count and (min(v[0].sum() for v in voices) < 250 or min(map(len, members)) < 2):
            continue
        who, gap, least = place(voices)
        if count or (gap >= APART and least >= 250):
            return {"who": who, "speakers": len(set(who)), "sure": round(min(1, gap / APART / 2), 2)}
    return one



if __name__ == "__main__":
    ask = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    print(json.dumps(speakers(sound(ask["wav"]), ask["words"], ask.get("silences", []), ask.get("count") or 0)))
