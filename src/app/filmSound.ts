// Sound for the smooth preview. A <video> with sound has to wake the audio device on every play,
// which can take over a second. This keeps one audio engine awake while you work and starts the
// already decoded sound track the moment the picture moves.
const LONGEST = 8 * 60; // seconds; longer sound tracks stay in the video element to save memory
let ctx: AudioContext | null = null, buffer: AudioBuffer | null = null, url = "", source: AudioBufferSourceNode | null = null, sleep: ReturnType<typeof setTimeout> | undefined, watch: ReturnType<typeof setInterval> | undefined;

export function loadSound(next: string | null, seconds: number) {
  if (!next || seconds > LONGEST) { url = ""; buffer = null; return; }
  if (next === url) return;
  url = next;
  buffer = null;
  ctx ??= new AudioContext({ latencyHint: "interactive" });
  const c = ctx;
  void fetch(next).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => c.decodeAudioData(b)).then((b) => { if (url === next) buffer = b; }, () => { if (url === next) url = ""; });
}

/** Is the fast path usable? Otherwise the video element plays its own sound. */
export const canPlaySound = (rate: number) => !!buffer && rate === 1;

function start(film: HTMLVideoElement) {
  source?.stop();
  const s = (source = ctx!.createBufferSource());
  s.buffer = buffer;
  s.connect(ctx!.destination);
  const late = (ctx!.outputLatency || ctx!.baseLatency || 0); // what is started now is heard this much later
  s.start(0, Math.min(buffer!.duration, Math.max(0, film.currentTime + late)));
  const t0 = ctx!.currentTime, from = film.currentTime;
  clearInterval(watch);
  // If the picture ever stalls, bring the sound back to it.
  watch = setInterval(() => { if (!film.paused && Math.abs(film.currentTime - from - (ctx!.currentTime - t0)) > 0.09) start(film); }, 500);
}

/** Start the sound with the picture; call right after film.play(). */
export function playSound(film: HTMLVideoElement) {
  clearTimeout(sleep);
  void ctx!.resume();
  const at = film.currentTime;
  const go = () => { if (film.paused) return; if (film.currentTime !== at && ctx!.state === "running") start(film); else requestAnimationFrame(go); };
  go();
}
export function stopSound() {
  clearInterval(watch);
  try { source?.stop(); } catch { /* not started */ }
  source = null;
  clearTimeout(sleep);
  sleep = setTimeout(() => void ctx?.suspend(), 120_000);
}
/** Wake the audio device ahead of time, once the person has touched the page. */
export function warmSound() { if (ctx && ctx.state !== "running") { void ctx.resume(); clearTimeout(sleep); sleep = setTimeout(() => void ctx?.suspend(), 120_000); } }
