"""Where are the people in a stretch of video, or in one picture?
track.py <model.onnx> <in> <from> <seconds> <looks per second>   (0 seconds: a picture)
Prints one JSON line per look: {"t": source seconds, "who": [{x, y, w, a}]}, all in shares of the picture.
x, y: the middle of the head. w: how wide the person is. a: how much of the picture they fill."""
import json
import os
import subprocess as sp
import sys

import numpy as np
import onnxruntime as ort

model, src = sys.argv[1:3]
start, seconds, fps = map(float, sys.argv[3:6])
opts = ort.SessionOptions()
opts.intra_op_num_threads = max(2, min(8, int((os.cpu_count() or 4) * 0.4)))
opts.log_severity_level = 3
net = ort.InferenceSession(model, opts, providers=[p for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider") if p in ort.get_available_providers()])
fresh = lambda: [np.zeros((1, 1, 1, 1), np.float32)] * 4
memory = fresh()


def mask(rgb):
    global memory
    x = rgb.transpose(2, 0, 1)[None].astype(np.float32) / 255
    _, a, *memory = net.run(None, {"src": x, "r1i": memory[0], "r2i": memory[1], "r3i": memory[2], "r4i": memory[3], "downsample_ratio": np.array([1.0], np.float32)})
    return a[0, 0] > 0.5


def people(m):
    """Side by side people are lumps in the number of covered pixels per column."""
    h, w = m.shape
    cols = np.convolve(m.sum(0), np.ones(5) / 5, "same")
    on = np.concatenate([[0], (cols > h * 0.04).astype(int), [0]])
    edges = np.flatnonzero(np.diff(on))
    out = []
    for a, b in zip(edges[::2], edges[1::2]):
        part = m[:, a:b]
        area = part.sum() / (h * w)
        if area < 0.006 or b - a < w * 0.02:
            continue
        rows = np.flatnonzero(part.sum(1) > max(2, (b - a) * 0.08))
        if not len(rows):
            continue
        top, tall = rows[0], rows[-1] - rows[0] + 1
        head = part[top:top + max(3, int(min(tall * 0.3, h * 0.4)))]  # arms move; the head is what must stay in frame
        x = a + float((head.sum(0) * np.arange(b - a)).sum() / max(1, head.sum()))
        out.append({"x": round(x / w, 4), "y": round((top + min(tall * 0.15, h * 0.2)) / h, 4), "w": round((b - a) / w, 4), "a": round(float(area), 4)})
    return out


info = sp.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", src], capture_output=True, text=True, check=True).stdout
v = json.loads(info)["streams"][0]
w, h = v["width"], v["height"]
if any(abs(int(float(s.get("rotation", 0)))) % 180 == 90 for s in v.get("side_data_list", [])):
    w, h = h, w
k = 320 / max(w, h)
w, h = max(32, round(w * k / 16) * 16), max(32, round(h * k / 16) * 16)
still = seconds <= 0
cut = [] if still else ["-ss", f"{start:.4f}", "-t", f"{seconds:.4f}"]
rate = "" if still else f"fps={fps}:start_time=0,"
read = sp.Popen(["ffmpeg", "-v", "error", *cut, "-i", src, "-vf", f"{rate}scale={w}:{h}", *(["-frames:v", "1"] if still else []), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=sp.PIPE)
size, i, before = w * h * 3, 0, None
while len(b := read.stdout.read(size)) == size:
    rgb = np.frombuffer(b, np.uint8).reshape(h, w, 3)
    if before is None or np.abs(rgb.astype(np.int16) - before).mean() > 28:  # another shot: forget the last one
        memory = fresh()
        for _ in range(3):
            m = mask(rgb)
    m = mask(rgb)
    before = rgb.astype(np.int16)
    print(json.dumps({"t": round(start + i / fps, 3) if not still else 0, "who": people(m)}), flush=True)
    i += 1
if not i:
    sys.exit("That part of the video could not be read")
