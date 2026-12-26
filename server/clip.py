"""Find footage by what it shows, with CLIP. Stays running: one JSON request per line, one answer per line.
{"pictures": [files]} -> {"v": [[512 numbers], ...]}    {"text": "..."} -> {"v": [512 numbers]}"""
import json, os, sys
import numpy as np
import onnxruntime as ort
from PIL import Image
from tokenizers import Tokenizer

sys.stdin.reconfigure(encoding="utf-8")
folder = sys.argv[1]
opts = ort.SessionOptions()
opts.intra_op_num_threads = max(2, (os.cpu_count() or 4) // 3)
opts.log_severity_level = 3
nets, tok = {}, Tokenizer.from_file(os.path.join(folder, "clip-tokenizer.json"))
def net(n):
    if n not in nets: nets[n] = ort.InferenceSession(os.path.join(folder, f"clip-{n}.onnx"), opts, providers=["CPUExecutionProvider"])
    return nets[n]
M, D = np.array([0.48145466, 0.4578275, 0.40821073], np.float32), np.array([0.26862954, 0.26130258, 0.27577711], np.float32)
def picture(f):
    i = Image.open(f).convert("RGB")
    i.thumbnail((224, 224), Image.BICUBIC)  # the whole picture, not only its middle: B-roll is often wide
    c = Image.new("RGB", (224, 224), (122, 117, 104)); c.paste(i, ((224 - i.width) // 2, (224 - i.height) // 2))
    return ((np.asarray(c, np.float32) / 255 - M) / D).transpose(2, 0, 1)
def unit(v): return (v / np.linalg.norm(v, axis=-1, keepdims=True)).round(5).tolist()
for line in sys.stdin:
    try:
        q = json.loads(line)
        if "text" in q:
            ids = tok.encode(q["text"]).ids[:77]
            s = net("text"); feeds = {"input_ids": np.array([ids], np.int64)}
            if any(i.name == "attention_mask" for i in s.get_inputs()): feeds["attention_mask"] = np.ones((1, len(ids)), np.int64)
            r = {"v": unit(s.run(["text_embeds"], feeds)[0][0])}
        else:
            r = {"v": unit(np.concatenate([net("vision").run(["image_embeds"], {"pixel_values": np.stack([picture(f) for f in q["pictures"][i:i + 8]])})[0] for i in range(0, len(q["pictures"]), 8)]))}
    except Exception as e: r = {"error": str(e)}
    print("@@JSON@@" + json.dumps(r), flush=True)
