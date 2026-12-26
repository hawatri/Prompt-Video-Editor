// Records the screen, the camera and the voice at once, each into a file of its own, and puts them on the
// timeline lined up. The recording goes on while the person works in other windows.
import { projectDuration, uid } from "../../shared/model.ts";
import type { Op } from "../../shared/ops.ts";
import { edit, get, notify, set, working } from "./store.ts";

export type Take = { screen: boolean; camera: string | false; mic: string | false; computer: boolean };
type Part = { what: "Screen" | "Camera" | "Voice"; r: MediaRecorder; stream: MediaStream; parts: Blob[]; began: number };
let live: { parts: Part[]; since: number; paused: number; heldAt: number } | null = null;
export const taking = () => live;
export const seconds = () => (live ? ((live.heldAt || performance.now()) - live.since - live.paused) / 1000 : 0);
export const canScreen = () => !!navigator.mediaDevices?.getDisplayMedia;
const best = (video: boolean) => (video ? ["video/webm;codecs=h264,opus", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/mp4"] : ["audio/webm;codecs=opus", "audio/mp4"]).find((t) => MediaRecorder.isTypeSupported(t));
const said = (e: unknown, what: string) => { const n = (e as Error)?.name; return new Error(n === "NotAllowedError" ? `The browser was not allowed to use the ${what}` : n === "NotFoundError" ? `No ${what} was found` : `The ${what} could not be started`); };

/** The preview streams of the window are handed over, so that nothing has to be asked for twice. */
export async function begin(o: Take, onEnd: () => void): Promise<void> {
  const parts: Part[] = [], add = (what: Part["what"], stream: MediaStream) => { const video = stream.getVideoTracks().length > 0; parts.push({ what, stream, parts: [], began: 0, r: new MediaRecorder(stream, { mimeType: best(video), ...(video ? { videoBitsPerSecond: what === "Screen" ? 16e6 : 10e6 } : {}), audioBitsPerSecond: 192e3 }) }); }, open: MediaStream[] = [];
  try {
    // The screen comes first: browsers want a fresh click for it.
    if (o.screen) { const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: o.computer }).catch((e) => { throw said(e, "screen"); }); open.push(s); }
    const cam = o.camera !== false ? await navigator.mediaDevices.getUserMedia({ video: { ...(o.camera ? { deviceId: { exact: o.camera } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } }).catch((e) => { throw said(e, "camera"); }) : null; if (cam) open.push(cam);
    const mic = o.mic !== false ? await navigator.mediaDevices.getUserMedia({ audio: { ...(o.mic ? { deviceId: { exact: o.mic } } : {}), echoCancellation: o.computer, noiseSuppression: false } }).catch((e) => { throw said(e, "microphone"); }) : null; if (mic) open.push(mic);
    if (o.screen) add("Screen", open[0]);
    if (cam) add("Camera", new MediaStream([...cam.getVideoTracks(), ...(mic?.getAudioTracks() ?? [])]));
    else if (mic) add("Voice", mic);
    if (!parts.length) throw new Error("Choose something to record");
    for (const x of parts) { x.r.ondataavailable = (e) => { if (e.data.size) x.parts.push(e.data); }; x.r.onstart = () => { x.began = performance.now(); }; }
    // Ending the sharing in the browser's own bar ends the recording.
    open[0].getVideoTracks()[0]?.addEventListener("ended", () => { if (live?.parts === parts) onEnd(); });
    for (const x of parts) x.r.start(1000);
    live = { parts, since: performance.now(), paused: 0, heldAt: 0 };
    set({ recording: true });
  } catch (e) { for (const s of open) for (const t of s.getTracks()) t.stop(); throw e; }
}
export function hold() {
  if (!live) return;
  if (live.heldAt) { live.paused += performance.now() - live.heldAt; live.heldAt = 0; for (const x of live.parts) x.r.resume(); } else { live.heldAt = performance.now(); for (const x of live.parts) x.r.pause(); }
}
export async function finish(keep: boolean): Promise<void> {
  const l = live; if (!l) return;
  live = null;
  await Promise.all(l.parts.map((x) => new Promise<void>((ok) => { if (x.r.state === "inactive") return ok(); x.r.onstop = () => ok(); x.r.stop(); })));
  for (const x of l.parts) for (const t of x.stream.getTracks()) t.stop();
  set({ recording: false });
  if (!keep) return;
  const pid = get().project!.id, when = new Date().toLocaleTimeString().replace(/:/g, "."), last = Math.max(...l.parts.map((x) => x.began));
  const made = await working("Saving the recording…", Promise.all(l.parts.map(async (x) => {
    const r = await fetch(`/api/projects/${pid}/recording?name=${encodeURIComponent(`${x.what} ${when}`)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Blob(x.parts) }), j = await r.json();
    if (!r.ok) throw new Error(j.error);
    return { ...x, id: j.id as string, duration: j.duration as number };
  })));
  if (!made || get().project?.id !== pid) return;
  const p = get().project!, fps = p.fps, start = p.clips.length ? projectDuration(p) : 0, trim = (x: (typeof made)[number]) => Math.max(0, (last - x.began) / 1000), len = Math.max(1, Math.floor(Math.min(...made.map((x) => x.duration - trim(x))) * fps)), screen = made.find((x) => x.what === "Screen"), group = made.length > 1 ? uid("g") : undefined;
  const small = Math.min(p.width, p.height) * 0.3, ops: Op[] = made.map((x): Op => ({ type: "add", clip: { id: uid("c"), kind: x.what === "Voice" ? "audio" : "video", name: x.what, assetId: x.id, srcIn: trim(x), start, duration: len, trackId: x.what === "Voice" ? "A1" : x.what === "Camera" && screen ? "V2" : "V1", ...(group ? { groupId: group } : {}),
    // The camera sits round in the corner over the screen; it is a clip like any other.
    ...(x.what === "Screen" ? { fit: "contain", bars: "blur" as const } : x.what === "Camera" && screen ? { scale: +(small / p.height).toFixed(3), x: Math.round(p.width / 2 - small * 0.72), y: Math.round(p.height / 2 - small * 0.72), mask: { shape: "ellipse", x: 0, y: 0, w: +(p.height / p.width).toFixed(4) > 1 ? 1 : +(p.height / p.width).toFixed(4), h: +(p.height / p.width).toFixed(4) > 1 ? +(p.width / p.height).toFixed(4) : 1, feather: 0, round: 0, invert: false } } : {}) } as never }));
  set({ selection: await edit(ops, "Recording") });
  notify("Recorded. Screen and camera are clips of their own, so you can move or hide each");
}
