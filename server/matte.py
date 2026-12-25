"""Mask the people in a stretch of video, or in one picture.
matte.py <model.onnx> <in> <out.mp4> <from> <seconds> <fps>   |   matte.py <model.onnx> <in> <out.png>
Prints "@@ <done 0..1>" while working, and "@@ nobody" when there is no person."""
import os
import subprocess as sp
import sys

import numpy as np
import onnxruntime as ort

model, src, out = sys.argv[1:4]
opts = ort.SessionOptions()
opts.intra_op_num_threads = max(2, min(12, int((os.cpu_count() or 4) * 0.55)))
opts.log_severity_level = 3
net = ort.InferenceSession(model, opts, providers=[p for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider") if p in ort.get_available_providers()])
memory = [np.zeros((1, 1, 1, 1), np.float32)] * 4  # what the model remembers from earlier frames: keeps edges steady


def mask(rgb):
    global memory
    h, w = rgb.shape[:2]
    x = rgb.transpose(2, 0, 1)[None].astype(np.float32) / 255
    _, a, *memory = net.run(None, {"src": x, "r1i": memory[0], "r2i": memory[1], "r3i": memory[2], "r4i": memory[3], "downsample_ratio": np.array([min(1.0, 400 / max(h, w))], np.float32)})
    return a[0, 0]


def grey(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


if len(sys.argv) == 4:
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    im.thumbnail((1600, 1600), Image.LANCZOS)
    rgb = np.asarray(im)
    for _ in range(5):  # let it settle on the picture
        a = mask(rgb)
    if a.mean() < 0.004:
        print("@@ nobody")
    else:
        Image.fromarray(grey(a)).save(out)
    sys.exit()

start, seconds, fps = map(float, sys.argv[4:7])
info = sp.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", src], capture_output=True, text=True, check=True).stdout.strip().split(",")
w, h = int(info[0]), int(info[1])
total = max(1, round(seconds * fps))
read = sp.Popen(["ffmpeg", "-v", "error", "-ss", f"{start:.4f}", "-i", src, "-vf", f"fps={fps}:start_time=0", "-frames:v", str(total), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=sp.PIPE)
write = sp.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-g", "15", "-bf", "0", "-pix_fmt", "yuv420p", "-color_range", "tv", "-movflags", "+faststart", out], stdin=sp.PIPE)
size, seen, last = w * h * 3, 0.0, None
for i in range(total):
    b = read.stdout.read(size)
    if len(b) == size:
        a = mask(np.frombuffer(b, np.uint8).reshape(h, w, 3))
        seen = max(seen, float(a.mean()))
        last = grey(a).tobytes()
    elif last is None:
        sys.exit("That part of the video could not be read")
    write.stdin.write(last)  # the file may end a frame early: hold the last mask
    if i % 10 == 0:
        print(f"@@ {i / total:.3f}", flush=True)
write.stdin.close()
read.stdout.close()
if write.wait():
    sys.exit("The mask could not be saved")
if seen < 0.004:
    print("@@ nobody")
