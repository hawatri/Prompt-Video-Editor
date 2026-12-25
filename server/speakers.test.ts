import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { PYTHON } from "./python.ts";

const ready = spawnSync(PYTHON, ["-c", "import numpy"]).status === 0, RATE = 16000;
/** A buzzing "voice": pulses at a pitch through three resonances that wander from vowel to vowel. */
function buzz(out: number[], seconds: number, pitch: number, throat: number, seed: number) {
  const vowels = [[700, 1200, 2600], [300, 2200, 3000], [500, 900, 2500], [400, 1800, 2600]], s = [0, 0, 0].map(() => [0, 0]);
  let phase = 0;
  for (let i = 0; i < seconds * RATE; i++) {
    const v = vowels[(Math.floor(i / 1900) * 7 + seed) % 4], f0 = pitch * (1 + 0.08 * Math.sin(i / 5000 + seed));
    phase += f0 / RATE;
    const push = phase >= 1 ? (phase -= 1, 1) : 0;
    let x = 0;
    v.forEach((f, k) => { const r = 0.97 - k * 0.01, y = push + 2 * r * Math.cos((2 * Math.PI * f * throat) / RATE) * s[k][0] - r * r * s[k][1]; s[k] = [y, s[k][0]]; x += y / (k + 1); });
    out.push(x * 0.05);
  }
}
function ask(turns: number[], count = 0) {
  const x: number[] = [], words: [number, number][] = [], who: number[] = [];
  turns.forEach((v, n) => { const t = x.length / RATE; buzz(x, 3, v ? 210 : 110, v ? 1.18 : 1, n); for (let i = 0; i < 9; i++) { words.push([t + i / 3, t + (i + 1) / 3]); who.push(v); } for (let i = 0; i < RATE * 0.4; i++) x.push(0); });
  const dir = mkdtempSync(path.join(tmpdir(), "pve-voices-")), wav = path.join(dir, "a.wav"), b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), 44 + i * 2));
  writeFileSync(wav, b);
  try { return { ...JSON.parse(execFileSync(PYTHON, ["-B", path.join(import.meta.dirname, "speakers.py")], { input: JSON.stringify({ wav, words, silences: [], count }) }).toString()) as { who: number[]; speakers: number }, truth: who }; } finally { rmSync(dir, { recursive: true, force: true }); }
}
test("two clearly different voices are told apart, one voice stays one", { skip: !ready && "needs Python with numpy" }, () => {
  const two = ask([0, 1, 0, 0, 1, 1, 0, 1]);
  assert.deepEqual([two.speakers, two.who], [2, two.truth]);
  const one = ask([0, 0, 0, 0, 0, 0]);
  assert.deepEqual([one.speakers, new Set(one.who).size], [1, 1]);
  assert.equal(ask([0, 1, 0, 1], 1).speakers, 1); // the person said there is one
});
