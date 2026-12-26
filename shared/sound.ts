// Changes to the sound of a clip. They are settings, not a new file by hand: the server makes the sound that goes
// with them in the background (server/sounds.ts) and it can be changed or taken away at any time.
import type { Asset, Clip } from "./model.ts";
export type Sound = {
  denoise?: number; dereverb?: number; level?: number; // 0..1: steady noise, room echo, evening out loud and quiet words
  low?: number; mid?: number; high?: number; // dB, -12..12
  pitch?: number; // semitones, -12..12
  place?: keyof typeof PLACES; wet?: number; // where it seems to be, and how much of that
  voice?: "clean" | "warm" | "broadcast"; // a ready-made voice sound
  side?: "left" | "right" | "mono" | "swap"; // which channels are heard
};
export const PLACES = {
  room: ["Room", "aecho=0.85:0.75:23|37|53|71|97:0.32|0.28|0.24|0.18|0.12"], hall: ["Hall", "aecho=0.8:0.8:60|97|151|223|311|420:0.4|0.36|0.3|0.25|0.2|0.14"], church: ["Church", "aecho=0.8:0.85:120|190|310|450|640|900:0.5|0.45|0.4|0.34|0.27|0.2"],
  valley: ["Echo", "aecho=0.8:0.7:260|420:0.35|0.2"], phone: ["Telephone", "highpass=f=400,lowpass=f=3200,acompressor=ratio=6:threshold=-24dB:makeup=4"], radio: ["Old radio", "highpass=f=250,lowpass=f=4200,acrusher=bits=9:mix=0.25,acompressor=ratio=5:threshold=-22dB:makeup=3"],
  megaphone: ["Megaphone", "highpass=f=500,lowpass=f=4500,volume=9dB,asoftclip=type=tanh,volume=-7dB"], wall: ["Behind a wall", "lowpass=f=500,volume=2dB"], water: ["Under water", "lowpass=f=420,chorus=0.6:0.9:50|60:0.4|0.3:0.3|0.4:2|1.5,volume=3dB"],
} as const;
export const VOICES = {
  clean: "highpass=f=80,equalizer=f=250:t=q:w=1:g=-3,equalizer=f=3500:t=q:w=1.2:g=3,deesser=i=0.3", warm: "highpass=f=70,equalizer=f=180:t=q:w=1:g=3,equalizer=f=3000:t=q:w=1.2:g=1.5,deesser=i=0.4",
  broadcast: "highpass=f=80,equalizer=f=140:t=q:w=1:g=3,equalizer=f=300:t=q:w=1:g=-3,equalizer=f=4000:t=q:w=1:g=4,deesser=i=0.4,acompressor=threshold=-24dB:ratio=5:attack=4:release=90:makeup=5",
} as const;
const lim = (v: number | undefined, a: number, b: number) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v!)) : 0);

/** What is set, cleaned, or undefined when it changes nothing. */
export function tidySound(s: Sound | null | undefined): Sound | undefined {
  if (!s) return undefined;
  const o: Sound = {};
  for (const k of ["denoise", "dereverb", "level"] as const) { const v = lim(s[k], 0, 1); if (v) o[k] = v; }
  for (const k of ["low", "mid", "high", "pitch"] as const) { const v = lim(s[k], -12, 12); if (v) o[k] = v; }
  if (s.place && s.place in PLACES) { o.place = s.place; o.wet = s.wet === undefined ? 0.6 : lim(s.wet, 0, 1); if (!o.wet) { delete o.place; delete o.wet; } }
  if (s.voice && s.voice in VOICES) o.voice = s.voice;
  if (s.side && ["left", "right", "mono", "swap"].includes(s.side)) o.side = s.side;
  return Object.keys(o).length ? o : undefined;
}
/** Name of a set of changes. */
export const soundId = (s: Sound) => JSON.stringify(Object.entries(s).sort(([a], [b]) => (a < b ? -1 : 1)));
/** The file with the changed sound of a clip: undefined when nothing is changed, null while it is being made. */
export function soundOf(c: Pick<Clip, "sound">, a: Asset | undefined): string | null | undefined {
  if (!c.sound || !a) return undefined;
  const k = soundId(c.sound);
  return a.sounds?.find((x) => x.key === k)?.file ?? null;
}
/** The same as a filter graph for FFmpeg, from [0:a:0] to [out]. Order: channels, repair, tone, pitch, level, place. */
export function soundGraph(s: Sound): string {
  const f: string[] = ["aresample=48000,aformat=channel_layouts=stereo"];
  if (s.side) f.push({ left: "pan=stereo|c0=c0|c1=c0", right: "pan=stereo|c0=c1|c1=c1", mono: "pan=stereo|c0=.5*c0+.5*c1|c1=.5*c0+.5*c1", swap: "pan=stereo|c0=c1|c1=c0" }[s.side]);
  if (s.denoise) f.push(`highpass=f=70,afftdn=nr=${(6 + s.denoise * 24).toFixed(1)}:nf=${(-50 + s.denoise * 16).toFixed(1)}:tn=1`);
  if (s.dereverb) f.push(`agate=threshold=${(0.008 + s.dereverb * 0.035).toFixed(4)}:ratio=${(1.3 + s.dereverb * 2).toFixed(2)}:attack=4:release=${Math.round(220 - s.dereverb * 120)}:range=${(0.5 - s.dereverb * 0.42).toFixed(3)}`);
  if (s.low) f.push(`bass=g=${s.low}:f=120`);
  if (s.mid) f.push(`equalizer=f=1200:t=q:w=0.8:g=${s.mid}`);
  if (s.high) f.push(`treble=g=${s.high}:f=5000`);
  if (s.voice) f.push(VOICES[s.voice]);
  if (s.pitch) { const k = 2 ** (s.pitch / 12), t = 1 / k; f.push(`asetrate=${Math.round(48000 * k)},aresample=48000,${t < 0.5 ? `atempo=0.5,atempo=${(t / 0.5).toFixed(6)}` : `atempo=${t.toFixed(6)}`}`); }
  if (s.level) f.push(`acompressor=threshold=${(-16 - s.level * 12).toFixed(1)}dB:ratio=${(2 + s.level * 3).toFixed(1)}:attack=6:release=140:makeup=${(1 + s.level * 4).toFixed(1)}`);
  if (!s.place) return `[0:a:0]${f.join(",")},alimiter=limit=0.95:level=false[out]`;
  const w = s.wet ?? 0.6;
  return `[0:a:0]${f.join(",")},asplit[d][w];[w]${PLACES[s.place][1]}[p];[d][p]amix=inputs=2:weights=${(1 - w).toFixed(3)} ${w.toFixed(3)}:normalize=0,alimiter=limit=0.95:level=false[out]`;
}
