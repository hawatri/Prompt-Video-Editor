/** @jsxImportSource #ui */
import { Pause, Play, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Take, begin, canScreen, finish, hold, seconds, taking } from "./recorder.ts";
import { attempt, set, useStore } from "./store.ts";

const saved = (): Take => { try { return { screen: canScreen(), camera: "", mic: "", computer: false, ...JSON.parse(localStorage.getItem("take") ?? "{}"), ...(canScreen() ? {} : { screen: false }) }; } catch { return { screen: canScreen(), camera: "", mic: "", computer: false }; } };
/** What to record, with a look at the camera first. */
export function Record() {
  const [o, setO] = useState<Take>(saved), [list, setList] = useState<MediaDeviceInfo[]>([]), [bad, setBad] = useState(""), [count, setCount] = useState(0), view = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream | null>(null), gone = useRef(false);
  const drop = () => { for (const t of stream.current?.getTracks() ?? []) t.stop(); stream.current = null; }, put = (x: Partial<Take>) => { const n = { ...o, ...x }; setO(n); localStorage.setItem("take", JSON.stringify(n)); };
  useEffect(() => {
    let off = false; setBad("");
    if (o.camera === false) { drop(); return; }
    void navigator.mediaDevices?.getUserMedia({ video: o.camera ? { deviceId: { exact: o.camera } } : true }).then((s) => { if (off) { for (const t of s.getTracks()) t.stop(); return; } drop(); stream.current = s; if (view.current) view.current.srcObject = s; void navigator.mediaDevices.enumerateDevices().then(setList); }, () => { if (!off) setBad("The camera is not available. Allow it in the browser, or switch it off here"); });
    return () => { off = true; };
  }, [o.camera]);
  useEffect(() => () => { gone.current = true; drop(); }, []);
  const go = async () => {
    // browsers show the screen chooser only right after a click, so with a screen there is no countdown
    if (!o.screen) for (let n = 3; n; n--) { setCount(n); await new Promise((r) => setTimeout(r, 800)); if (gone.current) return; }
    setCount(0); drop();
    if (await attempt(begin(o, () => void finish(true)).then(() => true))) set({ dialog: null });
  };
  const pick = (kind: MediaDeviceKind, v: string | false, on: (x: string) => void) => { const l = list.filter((d) => d.kind === kind && d.deviceId); return l.length > 1 && v !== false ? <select aria-label={kind === "videoinput" ? "Camera" : "Microphone"} value={v} onChange={(e) => on(e.target.value)}><option value="">Usual one</option>{l.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || d.deviceId.slice(0, 6)}</option>)}</select> : null; };
  return <div className="dialog mid" role="dialog" aria-modal="true" aria-label="Record"><h2>Record</h2>
    <div className="takes">{canScreen() ? <label className="check"><input type="checkbox" checked={o.screen} onChange={(e) => put({ screen: e.target.checked })} />Screen, a window or a tab</label> : <p className="dim">This browser cannot record the screen.</p>}
      {o.screen ? <label className="check"><input type="checkbox" checked={o.computer} onChange={(e) => put({ computer: e.target.checked })} />Sound of the computer, where the browser can</label> : null}
      <div className="takeline"><label className="check"><input type="checkbox" checked={o.camera !== false} onChange={(e) => put({ camera: e.target.checked ? "" : false })} />Camera</label>{pick("videoinput", o.camera, (camera) => put({ camera }))}</div>
      <div className="takeline"><label className="check"><input type="checkbox" checked={o.mic !== false} onChange={(e) => put({ mic: e.target.checked ? "" : false })} />Microphone</label>{pick("audioinput", o.mic, (mic) => put({ mic }))}</div></div>
    {o.camera !== false ? <div className="mirror"><video ref={view} autoPlay muted playsInline />{count ? <b>{count}</b> : null}</div> : null}{bad ? <p className="bad">{bad}</p> : null}
    <p className="dim">Nothing leaves this computer. Each becomes a clip of its own at the end of the timeline.</p>
    <div className="end"><button onClick={() => set({ dialog: null })}>Cancel</button><button className="primary" disabled={(!o.screen && o.camera === false && o.mic === false) || count > 0 || (!!bad && o.camera !== false)} onClick={() => void go()}>Start recording</button></div></div>;
}
/** While it runs: a small bar that stays in view. */
export function RecordBar() {
  const on = useStore((s) => s.recording) && !!taking(), [, again] = useState(0);
  useEffect(() => { if (!on) return; const t = setInterval(() => again((n) => n + 1), 500), stay = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", stay); return () => { clearInterval(t); removeEventListener("beforeunload", stay); }; }, [on]);
  if (!on) return null;
  const s = Math.floor(seconds()), held = !!taking()?.heldAt;
  return <div className="recbar" role="status"><i className={held ? "" : "dot live"} /><b>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</b><button aria-label={held ? "Go on recording" : "Pause recording"} onClick={() => { hold(); again((n) => n + 1); }}>{held ? <Play /> : <Pause />}</button><button className="primary" onClick={() => void attempt(finish(true))}><Square />Finish</button><button className="icon" aria-label="Throw the recording away" title="Throw it away" onClick={() => void finish(false)}><Trash2 /></button></div>;
}
