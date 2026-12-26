# Make small or soft video larger and sharper with Real-ESRGAN (realesr-general-x4v3, BSD-3).
# sharper.py <weights> <in> <out> <from> <seconds> <out width> <out height>    prints "@@ <share done> <seconds left>"
import subprocess, sys, time
import numpy as np
import torch
from torch import nn

weights, src, out = sys.argv[1:4]
start, length = float(sys.argv[4]), float(sys.argv[5])
W, H = int(sys.argv[6]), int(sys.argv[7])

class Net(nn.Module):
    def __init__(self):
        super().__init__()
        l = [nn.Conv2d(3, 64, 3, 1, 1), nn.PReLU(64)]
        for _ in range(32):
            l += [nn.Conv2d(64, 64, 3, 1, 1), nn.PReLU(64)]
        self.body = nn.ModuleList(l + [nn.Conv2d(64, 48, 3, 1, 1)])

    def forward(self, x):
        y = x
        for l in self.body:
            y = l(y)
        return nn.functional.pixel_shuffle(y, 4) + nn.functional.interpolate(x, scale_factor=4, mode="nearest")

state = torch.load(weights, map_location="cpu", weights_only=True)
net = Net()
net.load_state_dict(state.get("params", state))
gpu = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else None
if not gpu:
    torch.set_num_threads(max(1, min(8, torch.get_num_threads())))
net = net.eval().to(gpu or "cpu", memory_format=torch.channels_last)
if gpu == "cuda":
    net = net.half()

info = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,color_space,height", "-of", "default=nw=1", src], capture_output=True, text=True, check=True).stdout
info = dict(l.split("=", 1) for l in info.split() if "=" in l)
a, b = info["r_frame_rate"].split("/")
# Browsers read unmarked footage by its size; so do we, or its colours would shift.
matrix = {"bt709": "bt709", "smpte170m": "bt601", "bt470bg": "bt601"}.get(info.get("color_space"), "bt709" if int(info.get("height", 0)) >= 720 else "bt601")
fps = min(60.0, float(a) / float(b or 1))
# The network draws four times its input. More than 540 lines in give nothing that 4K could show.
k = min(0.5, 540 / min(W, H))
w, h = max(16, round(W * k / 2) * 2), max(16, round(H * k / 2) * 2)
many = max(1, round(length * fps))
read = subprocess.Popen(["ffmpeg", "-v", "error", "-ss", f"{start:.4f}", "-t", f"{length:.4f}", "-i", src, "-vf", f"fps={fps:.6f},scale={w}:{h}:flags=lanczos:in_color_matrix={matrix}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
write = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w * 4}x{h * 4}", "-r", f"{fps:.6f}", "-i", "-", "-ss", f"{start:.4f}", "-t", f"{length:.4f}", "-i", src, "-map", "0:v:0", "-map", "1:a:0?", "-vf", f"scale={W}:{H}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p",
                          "-c:v", "libx264", "-preset", "fast", "-crf", "15", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-movflags", "+faststart", out], stdin=subprocess.PIPE)
last, drawn, n, t0 = None, None, 0, time.time()
with torch.inference_mode():
    while True:
        raw = read.stdout.read(w * h * 3)
        if len(raw) < w * h * 3:
            break
        if raw != last:
            x = torch.from_numpy(np.frombuffer(raw, np.uint8).reshape(1, h, w, 3).copy()).permute(0, 3, 1, 2).to(gpu or "cpu")
            x = (x.half() if gpu == "cuda" else x.float()) / 255
            y = net(x.contiguous(memory_format=torch.channels_last))
            # the tones of large areas stay those of the original
            f = nn.functional
            y = y + f.interpolate(f.avg_pool2d(x, 8, ceil_mode=True, count_include_pad=False) - f.avg_pool2d(y, 32, ceil_mode=True, count_include_pad=False), size=y.shape[2:], mode="bilinear")
            y = y[0].clamp(0, 1).mul(255).round().byte()
            drawn, last = y.permute(1, 2, 0).cpu().numpy().tobytes(), raw
        write.stdin.write(drawn)
        n += 1
        print(f"@@ {min(1, n / many):.4f} {(time.time() - t0) / n * max(0, many - n):.0f}", flush=True)
write.stdin.close()
if read.wait() or write.wait() or not n:
    sys.exit("The footage could not be read or written")
