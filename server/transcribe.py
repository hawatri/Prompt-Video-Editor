"""Speech to text. Stays running: reads one JSON request per line, {"wav", "language"},
and prints one line, @@JSON@@{"language", "words"}, for each."""
import json, sys, wave

sys.stdout.reconfigure(encoding="utf-8")
sys.stdin.reconfigure(encoding="utf-8")
import os
import numpy as np
import torch
import whisper

torch.set_num_threads(max(2, min(8, (os.cpu_count() or 4) // 3)))

model = whisper.load_model(sys.argv[1])
for line in sys.stdin:
    try:
        ask = json.loads(line)
        with wave.open(ask["wav"]) as w:
            audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        # Names and special words: the model leans towards spellings it has just "read".
        terms = ", ".join(ask.get("terms") or [])[:600]
        # One pass, no retries: on music, crowds or wind the retries take most of the time and only invent words.
        r = model.transcribe(audio, word_timestamps=True, language=ask.get("language"), condition_on_previous_text=False, initial_prompt=f"Names and terms: {terms}." if terms else None, fp16=model.device.type == "cuda",
                             temperature=0.0, compression_ratio_threshold=None, logprob_threshold=None, no_speech_threshold=0.6)
        def spoken(s):
            text = s.get("text", "").strip()
            return (s.get("no_speech_prob", 0) < 0.6 or s.get("avg_logprob", 0) > -0.5) and s.get("avg_logprob", 0) > -1.0 and s.get("compression_ratio", 1) < 2.4 and any(ch.isalpha() for ch in text)
        words = [{"t": w["word"].strip(), "s": round(float(w["start"]), 3), "e": round(float(w["end"]), 3)}
                 for s in r["segments"] if spoken(s) for w in s.get("words", [])]
        out = {"language": r["language"], "words": words}
    except Exception as e:
        out = {"error": str(e)}
    print("\n@@JSON@@" + json.dumps(out, ensure_ascii=False), flush=True)
