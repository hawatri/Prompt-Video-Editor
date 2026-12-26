"""Follow one thing through a stretch of video with SAM 2.1 Tiny.
sam.py <model folder> <in> <out.mp4> <from> <seconds> <fps> <prompt json>
The prompt is {"t": seconds after from, "box": [x0, y0, x1, y1]} or {"t", "points": [[x, y, 1 or 0], ...]}, in shares of the picture.
Writes a grey mask video and prints "@@ progress" and "@@BOX t x y w h" (middle and size, shares of the picture; w 0: not seen).
How the model's memory is laid out follows OpenFilm (MIT, see NOTICE.md)."""
import json, os, subprocess as sp, sys
import numpy as np
import onnxruntime as ort

folder, src, out = sys.argv[1:4]
start, seconds, fps = (float(x) for x in sys.argv[4:7])
prompt = json.loads(sys.argv[7])
S = 512
opts = ort.SessionOptions()
opts.intra_op_num_threads = max(2, min(8, (os.cpu_count() or 4) // 2))  # more is slower where fast and slow cores are mixed
opts.log_severity_level = 3
use = [p for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider") if p in ort.get_available_providers()]
net = {n: ort.InferenceSession(os.path.join(folder, f"sam2-{n}.onnx"), opts, providers=use) for n in ("vision-encoder", "mask-decoder", "memory-encoder", "memory-attention", "pointer-tpos")}
cfg = json.load(open(os.path.join(folder, "sam2-constants.json"), encoding="utf8"))
mean, std = (np.array(cfg[k], np.float32).reshape(3, 1, 1) for k in ("image_mean", "image_std"))
bias = np.array(cfg["memory_temporal_positional_encoding"], np.float32).reshape(-1, 64)

def run(n, feeds):
    s = net[n]
    return dict(zip([o.name for o in s.get_outputs()], s.run(None, feeds)))

info = sp.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:stream_side_data=rotation", "-of", "json", src], capture_output=True, text=True, check=True).stdout
st = json.loads(info)["streams"][0]
W, H = st["width"], st["height"]
if any(abs(int(d.get("rotation", 0))) % 180 == 90 for d in st.get("side_data_list", [])): W, H = H, W
k = min(1, 640 / max(W, H))
w, h = max(2, round(W * k / 2) * 2), max(2, round(H * k / 2) * 2)
raw = sp.run(["ffmpeg", "-v", "error", "-ss", f"{start:.4f}", "-t", f"{seconds:.4f}", "-i", src, "-vf", f"fps={fps}:start_time=0,scale={S}:{S}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, S, S, 3)
n = len(frames)
if not n: raise SystemExit("There is no picture in that stretch")
at = min(n - 1, max(0, round(prompt["t"] * fps)))
masks = np.zeros((n, S, S), np.uint8)
done = 0
step_by = max(1, round(fps / 8))  # looked at 8 times a second; the frames between are filled in below
keys = sorted({at, 0, n - 1} | set(range(at, n, step_by)) | set(range(at, -1, -step_by)))

def follow(order):
    """Go through the frames in this order. The first one is where the thing was pointed at."""
    global done
    anchor, recent = None, []
    for step, i in enumerate(order):
        x = ((frames[i].astype(np.float32).transpose(2, 0, 1) / 255 - mean) / std)[None]
        enc = run("vision-encoder", {"pixel_values": x})
        if anchor is None:
            pts, lab = [], []
            if prompt.get("box"): b = prompt["box"]; pts += [[b[0], b[1]], [b[2], b[3]]]; lab += [2, 3]
            for px, py, l in prompt.get("points") or []: pts.append([px, py]); lab.append(int(l))
            feat = enc["feats2_no_mem"]
        else:
            pts, lab = [[0, 0]], [-1]
            back = lambda j: recent[-j] if j <= len(recent) else anchor
            space, ptr = [anchor] + [back(6 - j) for j in range(6)], [anchor] + [back(j + 1) for j in range(15)]
            tpos = run("pointer-tpos", {"normalized_diffs": np.array([(step - p["step"]) / 15 for p in ptr], np.float32)})["pointer_pos"].reshape(16, 64)
            mem = np.concatenate([e["tokens"].reshape(1024, 64) for e in space] + [p["ptr"].reshape(4, 64) for p in ptr])
            pos = np.concatenate([e["pos"].reshape(1024, 64) + bias[6 - j] for j, e in enumerate(space)] + [np.repeat(tpos[j:j + 1], 4, 0) for j in range(16)])
            seq = lambda f: f.reshape(256, 1024).T.reshape(1024, 1, 256).astype(np.float32)
            feat = run("memory-attention", {"current_vision_features": seq(enc["feats2"]), "current_vision_position_embeddings": seq(enc["vision_pos_embed"]),
                "memory": mem.reshape(-1, 1, 64).astype(np.float32), "memory_pos": pos.reshape(-1, 1, 64).astype(np.float32)})["conditioned_feats"]
        dec = run("mask-decoder", {"feats0": enc["feats0"], "feats1": enc["feats1"], "feats2_cond": feat,
            "input_points": (np.array(pts, np.float32) * S).reshape(1, 1, -1, 2), "input_labels": np.array(lab, np.int32).reshape(1, 1, -1)})
        m = dec["high_res_mask"].reshape(S, S)
        seen = float(dec["object_score_logits"].reshape(-1)[0]) > 0
        mem = run("memory-encoder", {"feats2": enc["feats2"], "high_res_mask": dec["high_res_mask"], "object_score_logits": dec["object_score_logits"].reshape(1, 1).astype(np.float32), "binarize": np.array(1.0 if anchor is None else 0.0, np.float32)})
        e = {"step": step, "tokens": mem["memory_tokens"], "pos": mem["memory_pos"], "ptr": dec["object_pointer"]}
        if anchor is None: anchor = e
        recent.append(e); recent[:] = recent[-15:]
        if seen: masks[i] = np.clip(m * 40 + 128, 0, 255).astype(np.uint8)
        done += 1
        print(f"@@ {min(1, done / (len(keys) + 2)):.3f}", flush=True)

follow([i for i in keys if i >= at])
if at > 0: follow([i for i in keys if i <= at][::-1])
def box(m):
    on = m > 128
    ys, xs = np.where(on.any(1))[0], np.where(on.any(0))[0]
    return None if not len(ys) or on.sum() <= 30 else np.array([xs[0], ys[0], xs[-1] + 1, ys[-1] + 1], np.float32)
def fitted(m, a, b):
    """The mask with its box a moved and stretched to box b."""
    c = np.arange(S, dtype=np.float32) + 0.5
    x = np.clip((c - b[0]) / (b[2] - b[0]) * (a[2] - a[0]) + a[0], 0, S - 1).astype(int); y = np.clip((c - b[1]) / (b[3] - b[1]) * (a[3] - a[1]) + a[1], 0, S - 1).astype(int)
    r = m[np.ix_(y, x)].astype(np.float32)
    r[(c < b[1] - 3) | (c > b[3] + 3), :] = 0; r[:, (c < b[0] - 3) | (c > b[2] + 3)] = 0
    return r
for a, b in zip(keys, keys[1:]):
    ba, bb = box(masks[a]), box(masks[b])
    for i in range(a + 1, b):
        q = (i - a) / (b - a)
        if ba is None or bb is None: masks[i] = masks[a] if q < 0.5 else masks[b]
        else: m = ba + (bb - ba) * q; masks[i] = (fitted(masks[a], ba, m) * (1 - q) + fitted(masks[b], bb, m) * q).astype(np.uint8)
for i in range(n):
    on = masks[i] > 128
    ys, xs = np.where(on.any(1))[0], np.where(on.any(0))[0]
    if len(ys) and on.sum() > 30: print(f"@@BOX {start + i / fps:.3f} {(xs[0] + xs[-1] + 1) / 2 / S:.4f} {(ys[0] + ys[-1] + 1) / 2 / S:.4f} {(xs[-1] - xs[0] + 1) / S:.4f} {(ys[-1] - ys[0] + 1) / S:.4f}")
    else: print(f"@@BOX {start + i / fps:.3f} 0 0 0 0")
wr = sp.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{S}x{S}", "-r", str(fps), "-i", "-", "-vf", f"scale={w}:{h}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-g", "15", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out], stdin=sp.PIPE)
wr.stdin.write(masks.tobytes()); wr.stdin.close()
if wr.wait(): raise SystemExit("The mask could not be written")
