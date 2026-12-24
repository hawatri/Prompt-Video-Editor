import { Player, type PlayerRef } from "@remotion/player";
import { ArrowLeftToLine, ArrowRightToLine, Camera, ChevronFirst, ChevronLast, Grid3x3, Maximize, Pause, Play, Repeat, StepBack, StepForward } from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { clipEnd, projectDuration, range, valueAt } from "../../shared/model.ts";
import { Timeline } from "../remotion/Timeline.tsx";
import { CURSOR_COLORS } from "../../shared/cursor.ts";
import { togglePlay } from "./actions.ts";
import { run } from "./commands.ts";
import { canPlaySound, loadSound, playSound, stopSound, warmSound } from "./filmSound.ts";
import { Clock } from "./Clock.tsx";
import { type Transport, edit, get, getFrame, noteFrame, notify, player, preview, seek, set, shown, smoothFile, useStore } from "./store.ts";

export function Preview({ onImport }: { onImport: () => void }) {
  const whole = useStore(shown), playing = useStore((s) => s.playing), draftNow = useStore((s) => s.drafts), guides = useStore((s) => s.guides), loop = useStore((s) => s.loop), rate = useStore((s) => s.rate), writer = useStore((s) => CURSOR_COLORS[s.runs.find((r) => r.id === Object.keys(s.drafts).at(-1))?.slot ?? 0]);
  // Drawing half-written graphics is the heaviest thing on screen: let cursors and scrolling go first.
  const draftMap = useDeferredValue(draftNow);
  // a graphic being rewritten steps aside while its new version is drawn
  const p = useMemo(() => { const gone = Object.values(draftMap).filter((d) => d.draft?.compiled && d.replaces).map((d) => d.replaces); return gone.length ? { ...whole, clips: whole.clips.filter((c) => !gone.includes(c.id)) } : whole; }, [whole, draftMap]);
  const drafts = useMemo(() => Object.values(draftMap).map((d) => d.draft).filter((d): d is NonNullable<typeof d> => !!d), [draftMap]);
  const wrap = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const o = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect, k = Math.min(width / p.width, height / p.height);
      setBox({ w: Math.floor(p.width * k), h: Math.floor(p.height * k) });
    });
    o.observe(wrap.current!);
    return () => o.disconnect();
  }, [p.width, p.height]);

  // Two ways to show the video. The live player draws every layer now, so it is always right but heavy.
  // The film is the same thing already rendered: as light to play as any video.
  const smooth = useStore(smoothFile), live = useRef<PlayerRef | null>(null), film = useRef<HTMLVideoElement>(null), smoothNow = useRef(smooth);
  const [front, setFront] = useState(false); // is the film in front?
  const [loaded, setLoaded] = useState<string | null>(null);
  const ready = !!smooth && loaded === smooth, readyNow = useRef(ready);
  smoothNow.current = smooth;
  readyNow.current = ready;
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined), raf = useRef(0);

  const bind = useCallback((r: PlayerRef | null) => {
    live.current = r;
    if (!r) return;
    r.addEventListener("frameupdate", (e) => { if (r.isPlaying()) noteFrame(e.detail.frame); });
    r.addEventListener("play", () => set({ playing: true }));
    r.addEventListener("pause", () => { if (!film.current || film.current.paused) set({ playing: false }); });
    r.addEventListener("ended", () => set({ playing: false }));
    if (getFrame()) r.seekTo(getFrame());
  }, []);

  useEffect(() => {
    const v = () => film.current!, time = (f: number) => (f + 0.5) / get().project!.fps;
    const follow = () => {
      const { project: q, loop: again } = get();
      if (v().paused && !v().ended || !q) return;
      const [a, b] = again ? range(q) : [0, projectDuration(q)], f = Math.floor(v().currentTime * q.fps + 0.01);
      if (f >= b || v().ended) { if (again) { v().currentTime = time(a); void v().play().then(() => { if (v().muted) playSound(v()); }); } else { api.pause(); noteFrame(b - 1); return; } }
      else noteFrame(f);
      raf.current = requestAnimationFrame(follow);
    };
    /** Bring the live player to where the film is, then let it take over the picture again. */
    const handBack = (wait: number) => {
      clearTimeout(settle.current);
      settle.current = setTimeout(() => {
        if (!v().paused) return;
        live.current?.seekTo(getFrame());
        settle.current = setTimeout(() => { if (v().paused) setFront(false); }, 700);
      }, wait);
    };
    const api: Transport = {
      play: () => {
        if (!readyNow.current) return void live.current?.play();
        clearTimeout(settle.current);
        live.current?.pause();
        v().currentTime = time(getFrame());
        v().playbackRate = Math.max(0.25, get().rate);
        setFront(true);
        const fast = canPlaySound(get().rate);
        v().muted = fast;
        v().play().then(() => { if (fast) playSound(v()); set({ playing: true }); cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(follow); }, (e: Error) => {
          if (e.name === "AbortError") return; // paused again straight away
          setFront(false);
          if (e.name === "NotAllowedError") notify("The browser is blocking sound. Click the page once, then press play again.", true); else live.current?.play();
        });
      },
      pause: () => { stopSound(); cancelAnimationFrame(raf.current); live.current?.pause(); if (!v().paused || v().ended) { v().pause(); handBack(60); } set({ playing: false }); },
      isPlaying: () => !v().paused || !!live.current?.isPlaying(),
      toggle: () => (api.isPlaying() ? api.pause() : api.play()),
      seekTo: (f) => {
        if (!readyNow.current) return void live.current?.seekTo(f);
        if (!v().paused && v().muted) { stopSound(); v().currentTime = time(f); playSound(v()); return; }
        v().currentTime = time(f); // scrub on the film, it answers at once
        setFront(true);
        if (v().paused) handBack(250);
      },
      requestFullscreen: () => { const el = v(); if (readyNow.current) { setFront(true); void el.requestFullscreen(); } else void el.parentElement!.requestFullscreen(); },
    };
    player.current = api;
    return () => { player.current = null; cancelAnimationFrame(raf.current); clearTimeout(settle.current); };
  }, []);

  // An edit while the film is playing: carry on live from the same frame.
  useEffect(() => {
    if (ready) return;
    const v = film.current!;
    clearTimeout(settle.current);
    live.current?.seekTo(getFrame());
    if (!v.paused) { v.pause(); stopSound(); cancelAnimationFrame(raf.current); live.current?.play(); }
    const t = setTimeout(() => setFront(false), 150);
    return () => clearTimeout(t);
  }, [ready]);
  const soundFile = useStore((s) => (smoothFile(s) && s.cache?.sound ? `/cache/${s.project!.id}/${s.cache.sound}` : null));
  useEffect(() => { if (soundFile) loadSound(soundFile, projectDuration(whole) / whole.fps); }, [soundFile]);
  useEffect(() => { addEventListener("pointerdown", warmSound); addEventListener("keydown", warmSound); return () => { removeEventListener("pointerdown", warmSound); removeEventListener("keydown", warmSound); stopSound(); }; }, []);
  useEffect(() => { if (film.current) film.current.playbackRate = Math.max(0.25, rate); }, [rate, smooth]);
  const props = useMemo(() => ({ project: p, mediaBase: location.origin, quality: "proxy" as const, drafts }), [p, drafts]);
  const total = Math.max(projectDuration(p), ...drafts.map((d) => d.start + d.duration));
  const [from, to] = range(p), ranged = p.inPoint != null || p.outPoint != null;

  // Drag the selected overlay directly on the picture.
  const down = (e: React.PointerEvent) => {
    const f = getFrame(), q = get().project!;
    const c = q.clips.find((x) => get().selection.length === 1 && x.id === get().selection[0]);
    if (!c || c.kind === "audio" || f < c.start || f >= clipEnd(c) || q.tracks.find((t) => t.id === c.trackId)?.locked) return void togglePlay();
    if (c.keyframes?.x || c.keyframes?.y) return void togglePlay();
    const k = q.width / box.w, x0 = e.clientX, y0 = e.clientY, vx = valueAt(c, "x", 0), vy = valueAt(c, "y", 0);
    let patch: { x: number; y: number } | null = null;
    const near = (v: number) => (Math.abs(v) < 8 * k ? 0 : Math.round(v));
    const mv = (ev: PointerEvent) => {
      if (!patch && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      patch = { x: near(vx + (ev.clientX - x0) * k), y: near(vy + (ev.clientY - y0) * k) };
      preview([{ type: "update", id: c.id, patch }]);
    };
    const up = () => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", up);
      if (patch) void edit([{ type: "update", id: c.id, patch }], "Reposition"); else togglePlay();
    };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };

  return (
    <section className="preview" aria-label="Preview">
      <div className="stage" ref={wrap}>
        <div className="screen" style={{ width: box.w, height: box.h }}>
          <video ref={film} className="film" src={smooth ?? loaded ?? undefined} preload="auto" playsInline style={{ visibility: front ? undefined : "hidden" }} onLoadedData={() => setLoaded(smoothNow.current)} />
          <div className="live" style={{ visibility: front ? "hidden" : undefined }}><Player ref={bind} component={Timeline} inputProps={props} durationInFrames={total} fps={p.fps} compositionWidth={p.width} compositionHeight={p.height}
            style={{ width: "100%", height: "100%" }} acknowledgeRemotionLicense numberOfSharedAudioTags={0} spaceKeyToPlayOrPause={false} clickToPlay={false} playbackRate={rate} loop={loop} inFrame={ranged && loop ? from : null} outFrame={ranged && loop ? Math.max(from + 1, to - 1) : null} /></div>
          {guides ? <div className="guides"><i /><i /><b /><b /></div> : null}
          {Object.entries(draftMap).slice(-1).map(([id, d]) => <pre key={id} className="writing" style={{ "--c": writer } as React.CSSProperties}><b>{d.draft?.name ?? "Graphic"}, line {d.lines}</b>{d.tail}</pre>)}
          {p.clips.length || drafts.length ? <div className="hit" onPointerDown={down} /> : <div className="empty">
            <p>{p.assets.length ? "Your media is ready. Tell the agent what to make, or add clips yourself." : "Drop video, music or images anywhere to begin."}</p>
            {p.assets.length ? null : <button onClick={onImport}>Import media</button>}
          </div>}
        </div>
      </div>
      <div className="transport">
        <Clock />
        <div>
          <button className="icon" title="Mark in (I)" aria-label="Mark in" onClick={() => run("in")}><ArrowRightToLine /></button>
          <button className="icon" title="Start (Home)" aria-label="Go to start" onClick={() => seek(0)}><ChevronFirst /></button>
          <button className="icon" title="Back one frame (←)" aria-label="Back one frame" onClick={() => seek(getFrame() - 1)}><StepBack /></button>
          <button className="icon play" title="Play or pause (Space)" aria-label={playing ? "Pause" : "Play"} onClick={togglePlay}>{playing ? <Pause /> : <Play />}</button>
          <button className="icon" title="Forward one frame (→)" aria-label="Forward one frame" onClick={() => seek(getFrame() + 1)}><StepForward /></button>
          <button className="icon" title="End" aria-label="Go to end" onClick={() => seek(total - 1)}><ChevronLast /></button>
          <button className="icon" title="Mark out (O)" aria-label="Mark out" onClick={() => run("out")}><ArrowLeftToLine /></button>
        </div>
        <div>
          <button className={`icon${loop ? " on" : ""}`} aria-pressed={loop} title="Loop (the in/out range, if set)" aria-label="Loop" onClick={() => set({ loop: !loop })}><Repeat /></button>
          <select aria-label="Playback speed" title="Playback speed" value={rate} onChange={(e) => set({ rate: +e.target.value })}>{[...new Set([0.25, 0.5, 1, 1.5, 2, 4, rate])].sort((a, b) => a - b).map((r) => <option key={r} value={r}>{r}×</option>)}</select>
          <button className={`icon${guides ? " on" : ""}`} aria-pressed={guides} title="Safe areas and thirds" aria-label="Guides" onClick={() => set({ guides: !guides })}><Grid3x3 /></button>
          <button className="icon" title="Save this frame as an image" aria-label="Save frame" onClick={() => run("snapshot")}><Camera /></button>
          <button className="icon" title="Full screen (F)" aria-label="Full screen" onClick={() => run("fullscreen")}><Maximize /></button>
        </div>
      </div>
    </section>
  );
}
