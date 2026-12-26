// A project for CapCut. Its format is not published; the layout follows what CapCut for Windows writes itself and
// what OpenFilm found out (MIT, see NOTICE.md). A new folder is made in CapCut's drafts; nothing there is touched.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captionLines } from "../shared/captions.ts";
import type { Source } from "../shared/interchange.ts";
import { type Clip, type Project, projectDuration, valueAt } from "../shared/model.ts";
import { joinText } from "../shared/scripts.ts";

export const draftsFolder = () => [process.env.CAPCUT_DRAFTS, process.platform === "win32" ? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "CapCut", "User Data", "Projects", "com.lveditor.draft") : path.join(homedir(), "Movies", "CapCut", "User Data", "Projects", "com.lveditor.draft")].find((f): f is string => !!f && existsSync(f));
const hex = () => randomUUID().replace(/-/g, ""), KINDS = ["ai_translates", "audio_balances", "audio_effects", "audio_fades", "audio_track_indexes", "audios", "beats", "canvases", "chromas", "color_curves", "common_mask", "digital_humans", "drafts", "effects", "flowers", "green_screens", "handwrites", "hsl", "images", "log_color_wheels", "loudnesses", "manual_deformations", "masks", "material_animations", "material_colors", "multi_language_refs", "placeholders", "plugin_effects", "primary_color_wheels", "realtime_denoises", "shapes", "smart_crops", "smart_relights", "sound_channel_mappings", "speeds", "stickers", "tail_leaders", "text_templates", "texts", "time_marks", "transitions", "video_effects", "video_trackings", "videos", "vocal_beautifys", "vocal_separations"];
const local = (u: string) => fileURLToPath(u.replace("file://localhost/", "file:///").replace(/^file:\/\/\/([A-Za-z])%3a/i, "file:///$1:"));

export function draft(p: Project, source: (c: Clip, sound: boolean) => Source | null, folder: string, root: string) {
  const us = (f: number) => Math.round((f * 1e6) / p.fps), span = (a: number, b: number) => ({ start: us(a), duration: us(b) - us(a) }), materials: Record<string, unknown[]> = Object.fromEntries(KINDS.map((k) => [k, []])), library: unknown[] = [], known = new Map<string, string>(), total = projectDuration(p), PHOTO = 10_800_000_000;
  const file = (s: Source, sound: boolean, c: Clip): string => {
    const key = `${sound} ${s.url}`, had = known.get(key);
    if (had) return had;
    const id = hex(), a = s.asset, still = a?.kind === "image" && !s.baked, len = still ? PHOTO : a?.duration && !s.baked ? Math.round(a.duration * 1e6) : us(c.duration), at = local(s.url), w = s.baked ? p.width : a?.width ?? p.width, h = s.baked ? p.height : a?.height ?? p.height, lib = randomUUID().toUpperCase();
    library.push({ ai_group_type: "", create_time: -1, duration: still ? 5_000_000 : len, enter_from: 0, extra_info: s.name, file_Path: at, height: sound ? 0 : h, id: lib, import_time: -1, import_time_ms: -1, item_source: 1, material_color_tag: "", md5: "", metetype: sound ? "music" : still ? "photo" : "video", roughcut_time_range: { duration: -1, start: -1 }, sub_time_range: { duration: -1, start: -1 }, type: 0, width: sound ? 0 : w });
    if (sound) materials.audios.push({ app_id: 0, category_id: "", category_name: "local", check_flag: 3, copyright_limit_type: "none", duration: len, effect_id: "", formula_id: "", id, local_material_id: lib, music_id: id, name: s.name, path: at, source_platform: 0, type: "extract_music", wave_points: [] });
    else materials.videos.push({ audio_fade: null, category_id: "", category_name: "local", check_flag: 63487, crop: { upper_left_x: 0, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0, lower_left_x: 0, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 }, crop_ratio: "free", crop_scale: 1, duration: len, height: h, width: w, id, local_material_id: lib, material_id: id, material_name: s.name, media_path: "", path: at, type: still ? "photo" : "video" });
    known.set(key, id);
    return id;
  };
  const speed = (v: number) => { const id = hex(); materials.speeds.push({ curve_speed: null, id, mode: 0, speed: v, type: "speed" }); return id; };
  const segment = (o: object) => ({ cartoon: false, common_keyframes: [], enable_adjust: true, enable_color_correct_adjust: false, enable_color_curves: true, enable_color_match_adjust: false, enable_color_wheels: true, enable_lut: true, enable_smart_color_adjust: false, group_id: "", hdr_settings: { intensity: 1, mode: 1, nits: 1000 }, id: hex(), intensifies_audio: false, is_placeholder: false, is_tone_modify: false, keyframe_refs: [], last_nonzero_volume: 1, reverse: false, speed: 1, template_id: "", template_scene: "default", track_attribute: 0, track_render_index: 0, uniform_scale: { on: true, value: 1 }, visible: true, volume: 1, ...o });
  const place = (scale: number, x: number, y: number, rotation: number, alpha: number, flip: { h: boolean; v: boolean }) => ({ alpha, flip: { horizontal: flip.h, vertical: flip.v }, rotation, scale: { x: scale, y: scale }, transform: { x, y } });
  const KEY = { x: "KFTypePositionX", y: "KFTypePositionY", scale: "KFTypeScaleX", rotation: "KFTypeRotation", opacity: "KFTypeAlpha", volume: "KFTypeVolume" } as const;
  const tracks: unknown[] = [];
  let index = 0;
  for (const t of p.tracks.filter((x) => x.kind === "visual")) {
    const l = p.clips.filter((c) => c.trackId === t.id && c.kind !== "adjust" && c.kind !== "nest" && !c.disabled).sort((a, b) => a.start - b.start), words = l.filter((c) => c.kind === "captions"), seen = l.filter((c) => c.kind !== "captions");
    if (seen.length) tracks.push({ attribute: t.hidden ? 2 : 0, flag: 0, id: hex(), is_default_name: false, name: t.name, type: "video", segments: seen.flatMap((c) => {
      const s = source(c, false);
      if (!s) return [];
      const a = s.asset, w = a?.width ?? p.width, h = a?.height ?? p.height, base = s.baked || c.fit === "contain" ? 1 : Math.max(p.width / w, p.height / h) / Math.min(p.width / w, p.height / h), rate = s.baked ? 1 : c.speed, still = a?.kind === "image" && !s.baked, src = s.baked || still ? 0 : Math.round(c.srcIn * 1e6);
      const v = (k: "x" | "y" | "scale" | "rotation" | "opacity") => (s.baked ? { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }[k] : valueAt(c, k, 0)), as = (k: string, n: number) => (k === "x" ? (n * 2) / p.width : k === "y" ? (-n * 2) / p.height : k === "scale" ? n * base : n);
      const keys = s.baked ? [] : (["x", "y", "scale", "rotation", "opacity"] as const).filter((k) => c.keyframes?.[k]?.length).map((k) => ({ id: hex(), keyframe_list: c.keyframes![k]!.map((q) => ({ curveType: "Line", graphID: "", id: hex(), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 }, time_offset: src + Math.round(us(q.f) * rate), values: [as(k, q.v)] })), material_id: "", property_type: KEY[k] }));
      const loud = !s.baked && c.kind === "video" && !!a?.hasAudio && !t.muted ? c.volume : 0;
      return [segment({ material_id: file(s, false, c), target_timerange: span(c.start, c.start + c.duration), source_timerange: { start: src, duration: Math.round(us(c.duration) * rate) }, speed: rate, volume: loud, last_nonzero_volume: loud || 1, extra_material_refs: [speed(rate)], clip: place(as("scale", v("scale")), as("x", v("x")), as("y", v("y")), v("rotation"), v("opacity"), { h: !s.baked && !!c.flipX, v: !s.baked && !!c.flipY }), common_keyframes: keys, render_index: index })];
    }) });
    index++;
    for (const c of words) {
      const px = c.fontSize ?? Math.min(p.width, p.height) * 0.068, rgb = [1, 3, 5].map((i) => parseInt((/^#[0-9a-f]{6}/i.exec(c.color ?? "")?.[0] ?? "#ffffff").slice(i, i + 2), 16) / 255);
      tracks.push({ attribute: 0, flag: 1, id: hex(), is_default_name: false, name: c.name, type: "text", segments: captionLines(p, c).filter((x) => x.from < c.start + c.duration && x.to > c.start).map((x) => {
        const id = hex(), text = joinText(x.words.map((w) => (c.uppercase ? w.t.toUpperCase() : w.t))), size = +(px / (p.height / 100) * 1.1).toFixed(1);
        materials.texts.push({ id, type: "subtitle", add_type: 1, alignment: 1, typesetting: 0, line_spacing: 0.02, line_feed: 1, line_max_width: 0.82, force_apply_line_max_width: false, global_alpha: 1, check_flag: 15, font_size: size, text_color: "#FFFFFF", border_color: "#000000", border_width: 0.08, content: JSON.stringify({ styles: [{ range: [0, [...text].length], size, bold: true, fill: { content: { solid: { color: rgb } } }, strokes: [{ width: 0.08, content: { solid: { color: [0, 0, 0] } } }] }], text }) });
        return segment({ material_id: id, target_timerange: span(x.from, x.to), source_timerange: null, extra_material_refs: [], clip: place(1, (c.x * 2) / p.width, (-c.y * 2) / p.height, 0, 1, { h: false, v: false }), render_index: index });
      }) });
      index++;
    }
  }
  // a clip that comes as a finished picture has its sound on a track of its own
  const lone = p.tracks.filter((t) => t.kind === "visual" && !t.muted).map((t) => ({ name: `${t.name}, sound`, l: p.clips.filter((c) => c.trackId === t.id && c.kind === "video" && !c.disabled && c.volume > 0 && source(c, false)?.baked && p.assets.find((a) => a.id === c.assetId)?.hasAudio) }));
  for (const { name, l } of [...lone, ...p.tracks.filter((t) => t.kind === "audio" && !t.muted).map((t) => ({ name: t.name, l: p.clips.filter((c) => c.trackId === t.id && !c.disabled) }))]) if (l.length) {
    tracks.push({ attribute: 0, flag: 0, id: hex(), is_default_name: false, name, type: "audio", segments: l.sort((a, b) => a.start - b.start).flatMap((c) => {
      const s = source(c, true);
      if (!s) return [];
      const refs = [speed(c.speed)], src = Math.round(c.srcIn * 1e6);
      if (c.fadeIn || c.fadeOut) { const id = hex(); materials.audio_fades.push({ id, fade_in_duration: us(c.fadeIn), fade_out_duration: us(c.fadeOut), fade_type: 0, type: "audio_fade" }); refs.push(id); }
      const keys = c.keyframes?.volume?.length ? [{ id: hex(), keyframe_list: c.keyframes.volume.map((q) => ({ curveType: "Line", graphID: "", id: hex(), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 }, time_offset: src + Math.round(us(q.f) * c.speed), values: [q.v] })), material_id: "", property_type: KEY.volume }] : [];
      return [segment({ material_id: file(s, true, c), target_timerange: span(c.start, c.start + c.duration), source_timerange: { start: src, duration: Math.round(us(c.duration) * c.speed) }, speed: c.speed, volume: c.volume, last_nonzero_volume: c.volume || 1, extra_material_refs: refs, clip: null, hdr_settings: null, common_keyframes: keys, render_index: index })];
    }) });
    index++;
  }
  const id = randomUUID().toUpperCase(), now = Date.now(), platform = { app_id: 359289, app_source: "cc", app_version: "5.9.0", os: "windows" }, duration = us(total);
  return {
    info: { canvas_config: { width: p.width, height: p.height, ratio: "original" }, color_space: 0, config: { adjust_max_index: 1, attachment_info: [], combination_max_index: 1, export_range: null, extract_audio_last_index: 1, lyrics_recognition_id: "", lyrics_sync: true, lyrics_taskinfo: [], maintrack_adsorb: false, material_save_mode: 0, multi_language_current: "none", multi_language_list: [], multi_language_main: "none", multi_language_mode: "none", original_sound_last_index: 1, record_audio_last_index: 1, sticker_max_index: 1, subtitle_keywords_config: null, subtitle_recognition_id: "", subtitle_sync: true, subtitle_taskinfo: [], system_font_list: [], video_mute: false, zoom_info_params: null },
      cover: null, create_time: 0, duration, extra_info: null, fps: p.fps, free_render_index_mode_on: false, group_container: null, id, keyframe_graph_list: [], keyframes: { adjusts: [], audios: [], effects: [], filters: [], handwrites: [], stickers: [], texts: [], videos: [] }, last_modified_platform: platform, platform, materials, mutable_config: null, name: p.name, new_version: "110.0.0", relationships: [], render_index_track_mode_on: false, retouch_cover: null, source: "default", static_cover_image_path: "", time_marks: null, tracks, update_time: 0, version: 360000 },
    meta: { cloud_package_completed_time: "", draft_cloud_capcut_purchase_info: "", draft_cloud_last_action_download: false, draft_cloud_materials: [], draft_cloud_purchase_info: "", draft_cloud_template_id: "", draft_cloud_tutorial_info: "", draft_cloud_videocut_purchase_info: "", draft_cover: "", draft_deeplink_url: "", draft_enterprise_info: { draft_enterprise_extra: "", draft_enterprise_id: "", draft_enterprise_name: "", enterprise_material: [] }, draft_fold_path: folder, draft_id: id, draft_is_ai_packaging_used: false, draft_is_ai_shorts: false, draft_is_ai_translate: false, draft_is_article_video_draft: false, draft_is_from_deeplink: "false", draft_is_invisible: false,
      draft_materials: [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: type === 0 ? library : [] })), draft_materials_copied_info: [], draft_name: path.basename(folder), draft_new_version: "", draft_removable_storage_device: "", draft_root_path: root, draft_segment_extra_info: [], draft_type: "", tm_draft_cloud_completed: "", tm_draft_cloud_modified: 0, tm_draft_create: now * 1000, tm_draft_modified: now * 1000, tm_draft_removed: 0, tm_duration: duration },
  };
}
/** Write the draft beside the media, and a copy where CapCut looks for its projects. */
export async function writeDraft(p: Project, source: (c: Clip, sound: boolean) => Source | null, out: string, final: string) {
  const root = draftsFolder(), base = path.basename(final).replace(/[<>:"/\\|?*]/g, "").slice(0, 80);
  let name = base;
  for (let i = 2; root && existsSync(path.join(root, name)); i++) name = `${base} (${i})`;
  const home = path.join(out, "CapCut draft"), d = draft(p, source, root ? path.join(root, name) : path.join(final, "CapCut draft"), root ?? final), main = process.platform === "win32" ? "draft_content.json" : "draft_info.json";
  await mkdir(home, { recursive: true });
  await writeFile(path.join(home, main), JSON.stringify(d.info));
  await writeFile(path.join(home, "draft_meta_info.json"), JSON.stringify(d.meta));
  if (root) await cp(home, path.join(root, name), { recursive: true, errorOnExist: true, force: false });
}
