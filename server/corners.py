# Follow a flat thing (a screen, a sign) through footage by its four corners.
# corners.py <video> <from> <seconds> <rate> <json: {"t": seconds after from, "q": [8 shares of the picture]}>
# Prints one line a look: @@ <share done>, and at the end the list [[t, [8 shares]], ...].
import json, sys
import cv2
import numpy as np

path, start, length, rate, asked = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), json.loads(sys.argv[5])
cap = cv2.VideoCapture(path)
fps = cap.get(cv2.CAP_PROP_FPS) or 30
cap.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
step, frames, times, n = max(1, round(fps / rate)), [], [], 0
while n / fps <= length + 0.5 / fps:
    ok, img = cap.read()
    if not ok:
        break
    if n % step == 0:
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        k = min(1.0, 960 / max(g.shape))
        frames.append(cv2.resize(g, None, fx=k, fy=k, interpolation=cv2.INTER_AREA) if k < 1 else g)
        times.append(n / fps)
    n += 1
if not frames:
    sys.exit("The footage could not be read")
h, w = frames[0].shape
first = min(range(len(times)), key=lambda i: abs(times[i] - asked["t"]))
quad0 = np.float32(asked["q"]).reshape(4, 1, 2) * [w, h]
quad0 = quad0.astype(np.float32)

def points(img, quad):
    # the frame around a screen holds still on it, while what a screen shows may move: look at the edge first
    mask = np.zeros(img.shape, np.uint8)
    c = quad.mean(axis=0)
    cv2.fillConvexPoly(mask, np.int32(c + (quad - c) * 1.18), 255)
    return cv2.goodFeaturesToTrack(img, 300, 0.01, 5, mask=mask, blockSize=5)

home = points(frames[first], quad0)

def settle(img, quad):
    """Compare with the first look itself, so that small errors do not add up from frame to frame."""
    if home is None or len(home) < 12:
        return quad
    m = cv2.getPerspectiveTransform(quad0, quad)
    flat = cv2.warpPerspective(img, m, (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    lk = dict(winSize=(21, 21), maxLevel=2)
    new, ok, _ = cv2.calcOpticalFlowPyrLK(frames[first], flat, home, None, **lk)
    back, ok2, _ = cv2.calcOpticalFlowPyrLK(flat, frames[first], new, None, **lk)
    good = (ok.ravel() == 1) & (ok2.ravel() == 1) & (np.abs(home - back).reshape(-1, 2).max(axis=1) < 0.7) & (np.abs(new - home).reshape(-1, 2).max(axis=1) < 12)
    if good.sum() < 12:
        return quad
    d, inside = cv2.findHomography(home[good], new[good], cv2.RANSAC, 1.0)
    if d is None or inside.sum() < 12 or inside.sum() < 0.4 * good.sum():
        return quad
    return cv2.perspectiveTransform(cv2.perspectiveTransform(quad0, d), m).astype(np.float32)

def walk(order):
    quad, out, pts = quad0.copy(), {}, points(frames[first], quad0)
    for a, b in zip(order, order[1:]):
        if pts is None or len(pts) < 40:
            pts = points(frames[a], quad)
        if pts is None or len(pts) < 4:
            break
        lk = dict(winSize=(25, 25), maxLevel=4)
        new, ok, _ = cv2.calcOpticalFlowPyrLK(frames[a], frames[b], pts, None, **lk)
        back, ok2, _ = cv2.calcOpticalFlowPyrLK(frames[b], frames[a], new, None, **lk)
        good = (ok.ravel() == 1) & (ok2.ravel() == 1) & (np.abs(pts - back).reshape(-1, 2).max(axis=1) < 1)
        if good.sum() < 4:
            break
        m, inside = cv2.findHomography(pts[good], new[good], cv2.RANSAC, 1.5)
        if m is None:
            break
        moved = cv2.perspectiveTransform(quad, m)
        if not cv2.isContourConvex(np.int32(moved * 16)) or not 0.5 < cv2.contourArea(moved) / max(1.0, cv2.contourArea(quad)) < 2:
            break
        quad, pts = settle(frames[b], moved.astype(np.float32)), new[good][inside.ravel() == 1].reshape(-1, 1, 2)
        out[b] = quad.copy()
        print(f"@@ {b / len(frames):.3f}", flush=True)
    return out

found = {first: quad0, **walk(list(range(first, len(frames)))), **walk(list(range(first, -1, -1)))}
print("== " + json.dumps([[round(times[i], 4), [round(float(v), 5) for v in (found[i].reshape(4, 2) / [w, h]).ravel()]] for i in sorted(found)]))
