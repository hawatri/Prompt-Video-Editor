"""Word-level transcript of a 16 kHz mono WAV, printed as JSON."""
import json, sys, wave
import numpy as np
import whisper

path, model = sys.argv[1], sys.argv[2]
language = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else None
with wave.open(path) as w:
    audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
r = whisper.load_model(model).transcribe(audio, word_timestamps=True, language=language,
                                         condition_on_previous_text=False, fp16=False)
words = [{"t": w["word"].strip(), "s": round(float(w["start"]), 3), "e": round(float(w["end"]), 3)}
         for s in r["segments"] if s.get("no_speech_prob", 0) < 0.8 for w in s.get("words", [])]
sys.stdout.reconfigure(encoding="utf-8")
print("\n@@JSON@@" + json.dumps({"language": r["language"], "words": words}, ensure_ascii=False))
