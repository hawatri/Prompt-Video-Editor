// Pictures drawn through the graphics card: LUTs, camera log, one colour at a time, creative effects and hidden
// areas. Only clips that use one of these take this way. Browsers allow few drawing contexts, so all clips share
// one: each frame is drawn there and copied to the clip's own canvas.
import { Video } from "@remotion/media";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cancelRender, continueRender, delayRender, useCurrentFrame, useRemotionEnvironment, useVideoConfig } from "remotion";
import { MOST_AREAS, areaAt } from "../../shared/areas.ts";
import { type Cube, SIDE, bake, needsTable, parseCube } from "../../shared/cube.ts";
import { FX_NAMES } from "../../shared/fx.ts";
import { type Clip, valueAt } from "../../shared/model.ts";

export const needsGpu = (c: Clip) => (c.kind === "video" || c.kind === "image") && (needsTable(c) || !!c.fx || !!c.areas?.length);

const VERTEX = `#version 300 es
in vec2 p; out vec2 uv; void main() { uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
// uv runs from the bottom left; pictures are uploaded upside down to match. `q` counts from the top left.
const FRAGMENT = `#version 300 es
precision highp float; precision highp sampler3D;
uniform sampler2D pic; uniform sampler3D table; uniform bool graded; uniform vec2 size; uniform vec2 win; uniform int fx; uniform float k, t;
uniform vec3 one, two; uniform vec4 area[${MOST_AREAS}]; uniform vec2 how[${MOST_AREAS}];
in vec2 uv; out vec4 col;
float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
float noise(vec2 v) { vec2 i = floor(v), f = fract(v); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec4 raw(vec2 u) { return texture(pic, clamp(u, .0005, .9995)); }
vec4 look(vec2 u) {
  vec4 c = raw(u);
  if (graded) c.rgb = texture(table, clamp(c.rgb, 0., 1.) * ${((SIDE - 1) / SIDE).toFixed(6)} + ${(0.5 / SIDE).toFixed(6)}).rgb;
  return c;
}
vec4 soft(vec2 u, float r) { vec4 s = vec4(0.); float n = 0.; for (int i = 0; i < 24; i++) { float a = float(i) * 2.39996, d = sqrt(float(i) + .5) / 4.9; s += look(u + vec2(cos(a), sin(a)) * d * r / size * size.y); n++; } return s / n; }
float edge(vec2 u, float w) { vec2 e = w / size; float a = luma(look(u + vec2(-e.x, -e.y)).rgb), b = luma(look(u + vec2(0, -e.y)).rgb), c = luma(look(u + vec2(e.x, -e.y)).rgb), d = luma(look(u + vec2(-e.x, 0)).rgb), f = luma(look(u + vec2(e.x, 0)).rgb), g = luma(look(u + vec2(-e.x, e.y)).rgb), h = luma(look(u + vec2(0, e.y)).rgb), i = luma(look(u + e).rgb); return length(vec2(a + 2. * d + g - c - 2. * f - i, a + 2. * b + c - g - 2. * h - i)); }
float letter(int n, vec2 p) { p = floor(p * vec2(5.)); if (p.x < 0. || p.x > 4. || p.y < 0. || p.y > 4.) return 0.; return float((n >> int(p.x + 5. * p.y)) & 1); }
void main() {
  vec2 u = uv, px = 1. / size; float tall = size.y, tick = floor(t * 12.); vec4 c;
  if (fx == ${FX_NAMES.indexOf("pixelate")}) { float n = mix(tall / 3., tall / 60., 1. - k) ; n = max(2., tall * .003 + k * tall * .05); vec2 g = n / size; c = look((floor(u / g) + .5) * g); }
  else if (fx == ${FX_NAMES.indexOf("glitch")}) { float row = floor(u.y * 24.), on = step(1. - k * .45, hash(vec2(row, tick))); u.x += on * (hash(vec2(tick, row)) - .5) * .22 * k; float s = k * .012 * (1. + on * 3.); c = look(u); c.r = look(u + vec2(s, 0)).r; c.b = look(u - vec2(s, 0)).b; }
  else if (fx == ${FX_NAMES.indexOf("vhs")}) { float y = u.y; u.x += (noise(vec2(y * 90., t * 9.)) - .5) * .008 * k + smoothstep(.97, 1., noise(vec2(y * 3. - t * .7, 4.))) * .05 * k; c = look(u); vec4 s = vec4(0.); for (int i = -3; i <= 3; i++) s += look(u + vec2(float(i) * .004 * k + .004 * k, 0)); s /= 7.; float l = luma(c.rgb); c.rgb = mix(c.rgb, l + (s.rgb - luma(s.rgb)) * 1.15, k); c.rgb += (hash(u * size * .5 + tick) - .5) * .14 * k; c.rgb *= 1. - .08 * k * sin(y * tall * .9); c.rgb = mix(c.rgb, c.rgb * .9 + .05, k); }
  else if (fx == ${FX_NAMES.indexOf("crt")}) { vec2 q = u * 2. - 1.; q *= 1. + dot(q, q) * .05 * k; vec2 v = q * .5 + .5; float in_ = step(0., v.x) * step(v.x, 1.) * step(0., v.y) * step(v.y, 1.); c = look(v); float line = .5 + .5 * sin(v.y * 480. * 3.14159); c.rgb *= mix(1., .55 + .6 * line, k); int m = int(mod(v.x * 960., 3.)); c.rgb *= mix(vec3(1.), vec3(m == 0 ? 1.25 : .85, m == 1 ? 1.25 : .85, m == 2 ? 1.25 : .85), k); c.rgb *= in_ * (1. - .25 * k * dot(q, q)); }
  else if (fx == ${FX_NAMES.indexOf("split")}) { vec2 d = (u - .5) * .05 * k + vec2(.003 * k, 0); c = look(u); c.r = look(u + d).r; c.b = look(u - d).b; }
  else if (fx == ${FX_NAMES.indexOf("film")}) { u += (vec2(hash(vec2(tick, 1.)), hash(vec2(tick, 2.))) - .5) * .006 * k; c = look(u); float l = luma(c.rgb); c.rgb = mix(c.rgb, l * vec3(1.08, .98, .8), .75 * k); c.rgb += (hash(u * size + tick) - .5) * .18 * k; float s = step(.9985, noise(vec2(u.x * 300. + tick * 31., tick))) * step(.5, noise(vec2(tick, u.x * 40.))); c.rgb += s * .5 * k; c.rgb -= step(.993, noise(u * 38. + tick * 7.)) * .5 * k; c.rgb *= 1. - k * .1 * hash(vec2(tick, 5.)); c.rgb *= 1. - k * .7 * dot(u - .5, u - .5); }
  else if (fx == ${FX_NAMES.indexOf("halftone")}) { float n = max(4., tall * (.006 + .016 * k)); mat2 r = mat2(.7071, -.7071, .7071, .7071); vec2 g = r * (u * size) / n, m = (floor(g) + .5) * n; vec2 at = (transpose(r) * m) / size; vec4 s = look(at); float d = length(fract(g) - .5), rad = sqrt(1. - luma(s.rgb)) * .72; c = vec4(mix(s.rgb * .8, vec3(1., .985, .95), smoothstep(rad - .06, rad + .06, d)), s.a); }
  else if (fx == ${FX_NAMES.indexOf("dither")}) { float n = max(1., floor(tall / 360.)); vec2 g = floor(u * size / n); c = look((g + .5) * n / size); int x = int(mod(g.x, 4.)), y = int(mod(g.y, 4.)); int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5); float th = (float(b[x + y * 4]) + .5) / 16. - .5, lv = mix(7., 1., k); c.rgb = floor(c.rgb * lv + th + .5) / lv; }
  else if (fx == ${FX_NAMES.indexOf("posterize")}) { c = look(u); float n = mix(12., 2.5, k); c.rgb = floor(c.rgb * n + .5) / n; c.rgb *= 1. - smoothstep(.35, .9, edge(u, 1.5)) * k; }
  else if (fx == ${FX_NAMES.indexOf("duotone")}) { c = look(u); c.rgb = mix(c.rgb, mix(one, two, smoothstep(.08, .92, luma(c.rgb))), k); }
  else if (fx == ${FX_NAMES.indexOf("sketch")}) { c = look(u); float l = luma(c.rgb), e = smoothstep(.12, .6, edge(u, 1.2)), h = 1.; vec2 q = u * size; if (l < .75) h -= .35 * step(.72, fract((q.x + q.y) / 9.)); if (l < .5) h -= .35 * step(.72, fract((q.x - q.y) / 9.)); if (l < .28) h -= .3 * step(.6, fract((q.x + q.y) / 5.)); vec3 s = vec3(.99, .98, .95) * clamp(h - e, .08, 1.); c.rgb = mix(c.rgb, s, k); }
  else if (fx == ${FX_NAMES.indexOf("ascii")}) { float n = max(7., tall * (.009 + .014 * k)); vec2 g = u * size / n; vec4 s = look((floor(g) + .5) * n / size); float l = luma(s.rgb); int ch = l < .12 ? 0 : l < .25 ? 4096 : l < .4 ? 131200 : l < .55 ? 145536 : l < .7 ? 4685252 : l < .85 ? 15255086 : 11512810; vec2 f = fract(g); c = vec4(s.rgb * 1.35 * letter(ch, (vec2(f.x, 1. - f.y) - .08) / .84), s.a); }
  else if (fx == ${FX_NAMES.indexOf("bloom")}) { c = look(u); vec3 b = vec3(0.); for (int r = 1; r <= 3; r++) b += max(soft(u, .012 * float(r * r)).rgb - .45, 0.) / float(r); c.rgb = 1. - (1. - c.rgb) * (1. - clamp(b * k * 1.4, 0., 1.)); }
  else if (fx == ${FX_NAMES.indexOf("leak")}) { c = look(u); float a = noise(vec2(t * .35, 1.)) * 1.6 - .3, w = smoothstep(.55, 0., abs(u.x + (u.y - .5) * .5 - a)) * noise(vec2(u.y * 2. + t * .4, t * .3)); vec3 l = mix(vec3(1., .32, .08), vec3(1., .75, .3), w) * w * k * 1.3; c.rgb = 1. - (1. - c.rgb) * (1. - clamp(l, 0., 1.)); }
  else if (fx == ${FX_NAMES.indexOf("tilt")}) { float d = smoothstep(.12, .5, abs(u.y - .5)); c = d > .01 ? soft(u, d * .03 * k) : look(u); float l = luma(c.rgb); c.rgb = mix(vec3(l), c.rgb, 1. + .35 * k); }
  else if (fx == ${FX_NAMES.indexOf("edges")}) { c = look(u); float e = smoothstep(.1, .7, edge(u, 1.5)); c.rgb = mix(c.rgb, c.rgb * .12 + e * (.5 + .5 * cos(6.283 * (u.x + t * .15 + vec3(0., .33, .67)))) * 1.5, k); }
  else if (fx == ${FX_NAMES.indexOf("night")}) { c = look(u); float l = pow(luma(c.rgb), .7) * 1.25 + (hash(u * size + tick) - .5) * .22; vec3 g = vec3(.18, 1., .3) * l * (1. - 1.3 * dot(u - .5, u - .5)); c.rgb = mix(c.rgb, g, k); }
  else if (fx == ${FX_NAMES.indexOf("heat")}) { c = look(u); float l = luma(c.rgb); vec3 h = clamp(vec3(smoothstep(.25, .6, l) , smoothstep(.45, .85, l), l < .5 ? smoothstep(0., .25, l) * (1. - smoothstep(.3, .5, l)) : smoothstep(.85, 1., l)), 0., 1.); c.rgb = mix(c.rgb, h, k); }
  else if (fx == ${FX_NAMES.indexOf("fisheye")}) { vec2 q = (u - .5) * vec2(size.x / tall, 1.); float r = length(q), m = 1. - k * .55 * (1. - smoothstep(0., .9, r)); c = look(.5 + q * m / vec2(size.x / tall, 1.)); }
  else if (fx == ${FX_NAMES.indexOf("mirror")}) { c = look(mix(u, vec2(.5 - abs(u.x - .5), u.y), step(.01, k))); }
  else if (fx == ${FX_NAMES.indexOf("kaleido")}) { vec2 q = (u - .5) * vec2(size.x / tall, 1.); float n = floor(4. + k * 8.), a = atan(q.y, q.x) + t * .1, s = 6.28318 / n; a = abs(mod(a, s) - s * .5); c = look(.5 + vec2(cos(a), sin(a)) * length(q) * .9 / vec2(size.x / tall, 1.)); }
  else if (fx == ${FX_NAMES.indexOf("waves")}) { u += vec2(sin(u.y * 14. + t * 3.), cos(u.x * 12. + t * 2.4)) * .018 * k; c = look(u); }
  else if (fx == ${FX_NAMES.indexOf("zoomblur")}) { vec4 s = vec4(0.); float o = hash(u * size); for (int i = 0; i < 20; i++) s += look(.5 + (u - .5) * (1. - (float(i) + o) / 20. * .25 * k)); c = s / 20.; }
  else if (fx == ${FX_NAMES.indexOf("invert")}) { c = look(u); c.rgb = mix(c.rgb, 1. - c.rgb, k); }
  else if (fx == ${FX_NAMES.indexOf("rain")}) { vec2 q = u * vec2(size.x / tall, 1.); c = look(u); float s = 0.; for (int i = 0; i < 3; i++) { float z = float(i) * 9. + 16.; vec2 g = vec2(q.x * z + q.y * z * .12, q.y * 1.7 + t * (2.2 + float(i) * .5) + hash(vec2(floor(q.x * z + q.y * z * .12), float(i))) * 7.); float on = step(.72, hash(floor(vec2(g.x, g.y)) + float(i))); s += on * smoothstep(.12, 0., abs(fract(g.x) - .5)) * smoothstep(0., .5, fract(g.y)) * smoothstep(1., .6, fract(g.y)) * .5; } c.rgb = mix(c.rgb, mix(vec3(luma(c.rgb)), c.rgb, .65) * vec3(.8, .88, .98), k * .8) + s * k * .55; }
  else if (fx == ${FX_NAMES.indexOf("snowfall")}) { vec2 q = u * vec2(size.x / tall, 1.); c = look(u); float s = 0.; for (int i = 0; i < 5; i++) { float z = 5. + float(i) * 4.; vec2 g = q * z + vec2(sin(t * .7 + float(i)) * .5, t * (1.1 + float(i) * .22)); vec2 id = floor(g); vec2 o = vec2(hash(id + float(i)), hash(id.yx + 3.1)) * .6 + .2; s += smoothstep(.16, .04, length(fract(g) - o)) * step(.45, hash(id + 7.7)) * (1. - float(i) * .13); } c.rgb = mix(c.rgb, c.rgb * vec3(.93, .97, 1.05), k) + s * k; }
  else if (fx == ${FX_NAMES.indexOf("fog")}) { c = look(u); float n = noise(u * vec2(2.4, 1.6) + vec2(t * .09, 0.)) * .6 + noise(u * vec2(5., 3.5) - vec2(t * .14, 0.)) * .4; float d = smoothstep(1.05, .1, u.y) * .6 + .4; c.rgb = mix(c.rgb, vec3(.86, .88, .9), clamp(n * d * 1.25 * k, 0., .94)); }
  else if (fx == ${FX_NAMES.indexOf("underwater")}) { u += vec2(sin(u.y * 9. + t * 1.4), cos(u.x * 8. + t * 1.1)) * .007 * k; c = look(u); vec2 q = u * vec2(size.x / tall, 1.) * 7.; float w = pow(1. - abs(sin(q.x + sin(q.y * 1.3 + t) + t * .6) * sin(q.y + sin(q.x * 1.1 - t * .8))), 6.); c.rgb = mix(c.rgb, c.rgb * vec3(.35, .82, .98) + vec3(0., .05, .1), k) + w * .28 * k * vec3(.6, 1., 1.); }
  else if (fx == ${FX_NAMES.indexOf("haze")}) { float n = noise(vec2(u.x * 14., u.y * 26. - t * 3.2)) - .5; u += vec2(n, n * .4) * .02 * k * smoothstep(1., .15, u.y); c = look(u); c.rgb = mix(c.rgb, c.rgb * vec3(1.08, 1., .86), k * .7); }
  else if (fx == ${FX_NAMES.indexOf("rays")}) { c = look(u); vec2 from = vec2(.78, 1.08); vec3 s = vec3(0.); for (int i = 0; i < 24; i++) { vec2 q = mix(u, from, float(i) / 24. * .75); s += max(look(q).rgb - .55, 0.) * (1. - float(i) / 24.); } float a = atan(u.y - from.y, u.x - from.x), b = noise(vec2(a * 11., t * .25)) * noise(vec2(a * 23., t * .4 + 4.)); c.rgb = 1. - (1. - c.rgb) * (1. - clamp((s / 24. * 3.4 + b * .55 * smoothstep(1.5, 0., distance(u, from))) * vec3(1., .86, .6) * k, 0., 1.)); }
  else if (fx == ${FX_NAMES.indexOf("dream")}) { c = look(u); vec3 b = soft(u, .035).rgb; c.rgb = mix(c.rgb, 1. - (1. - c.rgb * .82) * (1. - b * .62), k); c.rgb = mix(c.rgb, c.rgb * vec3(1.05, .98, 1.06), k); }
  else if (fx == ${FX_NAMES.indexOf("spotlight")}) { c = look(u); vec2 at = vec2(.5 + sin(t * .7) * .2, .52 + cos(t * .9) * .08); float d = length((u - at) * vec2(size.x / tall, 1.)); c.rgb *= mix(1., smoothstep(.46, .2, d) * 1.12 + .07, k); }
  else if (fx == ${FX_NAMES.indexOf("candle")}) { c = look(u); float f = .8 + .2 * noise(vec2(t * 7., 1.)) + .1 * noise(vec2(t * 17., 5.)); c.rgb = mix(c.rgb, c.rgb * vec3(1.2, .84, .5) * f * (1.15 - 1.1 * dot(u - .5, u - .5)), k); }
  else if (fx == ${FX_NAMES.indexOf("strobe")}) { c = look(u); float on = step(.5, fract(t * 5.)); c.rgb = mix(c.rgb, on > .5 ? c.rgb * 1.35 : c.rgb * .08, k); }
  else if (fx == ${FX_NAMES.indexOf("handheld")}) { vec2 o = (vec2(noise(vec2(t * 3.1, 1.)), noise(vec2(t * 3.4, 9.))) - .5) * .05 * k; float a = (noise(vec2(t * 2.2, 17.)) - .5) * .05 * k; vec2 q = (u - .5) * vec2(size.x / tall, 1.) * (1. - .07 * k); q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q; c = look(.5 + q / vec2(size.x / tall, 1.) + o); }
  else if (fx == ${FX_NAMES.indexOf("beat")}) { float b = exp(-fract(t * 2.) * 5.) * k; vec2 d = (u - .5) * b * .05; u = .5 + (u - .5) * (1. - b * .09); c = look(u); c.r = look(u + d).r; c.b = look(u - d).b; }
  else if (fx == ${FX_NAMES.indexOf("spinblur")}) { vec2 q = (u - .5) * vec2(size.x / tall, 1.); vec4 s = vec4(0.); float o = hash(u * size); for (int i = 0; i < 24; i++) { float a = (float(i) + o) / 24. * .5 * k - .25 * k; s += look(.5 + mat2(cos(a), -sin(a), sin(a), cos(a)) * q / vec2(size.x / tall, 1.)); } c = s / 24.; }
  else if (fx == ${FX_NAMES.indexOf("slices")}) { float n = 14., row = floor(u.y * n), s = sin(t * 1.6 + row * 1.9) * .06 * k; u.x += s * (mod(row, 2.) * 2. - 1.); c = look(u); }
  else if (fx == ${FX_NAMES.indexOf("ripple")}) { vec2 q = (u - .5) * vec2(size.x / tall, 1.); float r = length(q), w = sin(r * 46. - t * 7.) * exp(-r * 2.6) * .022 * k; c = look(u + normalize(q + 1e-5) / vec2(size.x / tall, 1.) * w); c.rgb += w * 5. * k; }
  else if (fx == ${FX_NAMES.indexOf("twirl")}) { vec2 q = (u - .5) * vec2(size.x / tall, 1.); float a = smoothstep(.62, 0., length(q)) * 3.4 * k; c = look(.5 + mat2(cos(a), -sin(a), sin(a), cos(a)) * q / vec2(size.x / tall, 1.)); }
  else if (fx == ${FX_NAMES.indexOf("tiles")}) { vec2 v = (u - .5) / win + .5, g = step(.01, k) > .5 ? (fract(v * 2.) - .5) * win + .5 : u; float n = floor(v.x * 2.) + floor(v.y * 2.) * 2.; c = look(g); vec3 w = n < .5 ? vec3(1.1, .75, .75) : n < 1.5 ? vec3(.75, 1.05, .8) : n < 2.5 ? vec3(.75, .85, 1.15) : vec3(1.1, 1., .7); c.rgb = mix(c.rgb, luma(c.rgb) * w * 1.15, k * .85); }
  else if (fx == ${FX_NAMES.indexOf("glass")}) { vec2 o = vec2(hash(u * size), hash(u.yx * size + 3.)) - .5; c = vec4(0.); for (int i = 0; i < 6; i++) { vec2 r = vec2(hash(u * size + float(i)), hash(u.yx * size + float(i) * 7.)) - .5; c += look(u + (r + o * .4) * .075 * k); } c /= 6.; c.rgb = mix(c.rgb, c.rgb * .92 + .07, k); }
  else if (fx == ${FX_NAMES.indexOf("reeded")}) { float n = 22., x = fract(u.x * n) - .5; u.x += x * abs(x) * .16 * k; c = look(u); c.rgb *= 1. - .22 * k * smoothstep(.3, .5, abs(x)); }
  else if (fx == ${FX_NAMES.indexOf("stained")}) { float n = mix(60., 16., k); vec2 q = u * vec2(size.x / tall, 1.) * n, id = floor(q), best = id; float d1 = 9., d2 = 9.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = id + vec2(x, y), o = vec2(hash(g), hash(g.yx + 5.)); float d = length(q - g - o); if (d < d1) { d2 = d1; d1 = d; best = g + o; } else if (d < d2) d2 = d; } c = look(best / n / vec2(size.x / tall, 1.)); c.rgb *= smoothstep(.02, .1, d2 - d1); }
  else if (fx == ${FX_NAMES.indexOf("oil")}) { vec2 px2 = max(1., tall / 540.) * (1. + k * 1.6) / size; float best = 9.; vec4 o = look(u); c = o; for (int s = 0; s < 4; s++) { vec2 way = vec2(s % 2 == 0 ? -1. : 1., s < 2 ? -1. : 1.); vec3 m = vec3(0.), v = vec3(0.); for (int y = 0; y <= 3; y++) for (int x = 0; x <= 3; x++) { vec3 a = look(u + vec2(x, y) * way * px2).rgb; m += a; v += a * a; } m /= 16.; v = abs(v / 16. - m * m); float w = v.r + v.g + v.b; if (w < best) { best = w; c = vec4(m, o.a); } } c.rgb = mix(o.rgb, c.rgb * 1.04, min(1., k * 1.5)); }
  else if (fx == ${FX_NAMES.indexOf("comic")}) { c = look(u); float l = luma(c.rgb), n = max(4., tall / 110.); vec2 g = mat2(.866, -.5, .5, .866) * (u * size) / n; float dot_ = smoothstep(.06, -.06, length(fract(g) - .5) - (1. - l) * .62); vec3 p3 = floor(c.rgb * 5. + .5) / 5.; p3 = mix(p3, p3 * .62, dot_ * step(l, .7)); p3 *= 1. - smoothstep(.22, .55, edge(u, 1.6)); c.rgb = mix(c.rgb, p3 * 1.1, k); }
  else if (fx == ${FX_NAMES.indexOf("gameboy")}) { float n = max(2., tall / 150.); vec2 g = floor(u * size / n); c = look((g + .5) * n / size); float l = luma(c.rgb) + (mod(g.x + g.y, 2.) - .5) * .12; vec3 a = vec3(.06, .22, .06), b = vec3(.19, .38, .19), d = vec3(.55, .67, .06), e = vec3(.61, .74, .06); c.rgb = mix(c.rgb, l < .25 ? a : l < .5 ? b : l < .75 ? d : e, k); }
  else if (fx == ${FX_NAMES.indexOf("security")}) { c = look(u); float l = luma(c.rgb); vec3 g = vec3(l) * vec3(.9, 1.02, .94) * (.88 + .12 * sin(u.y * tall * 1.4)) + (hash(u * size * .5 + tick) - .5) * .14; g += smoothstep(.02, 0., abs(fract(u.y + t * .12) - .5)) * .08; g *= 1. - .9 * dot(u - .5, u - .5); c.rgb = mix(c.rgb, g, k); }
  else if (fx == ${FX_NAMES.indexOf("ledwall")}) { float n = max(5., tall / mix(200., 80., k)); vec2 g = u * size / n; c = look((floor(g) + .5) * n / size); float d = length(fract(g) - .5); c.rgb = mix(c.rgb, c.rgb * smoothstep(.48, .3, d) * 1.5, min(1., k * 1.6)); }
  else if (fx == ${FX_NAMES.indexOf("xray")}) { c = look(u); float l = 1. - luma(c.rgb), e = smoothstep(.05, .5, edge(u, 1.4)); c.rgb = mix(c.rgb, vec3(.55, .8, 1.) * (pow(l, 1.5) * .85 + e * .6), k); }
  else c = look(u);
  vec2 q = vec2(uv.x, 1. - uv.y);
  for (int i = 0; i < ${MOST_AREAS}; i++) {
    vec4 a = area[i]; if (a.z <= 0.) continue;
    vec2 d = abs(q - a.xy) / (a.zw * .5); if (how[i].y > .5 ? dot(d, d) > 1. : max(d.x, d.y) > 1.) continue;
    float side = min(a.z * size.x, a.w * size.y);
    if (how[i].x < .5) { vec2 g = max(6., side / 7.) / size; c = look((floor(uv / g) + .5) * g); }
    else if (how[i].x < 1.5) { c = soft(uv, side / tall * .55); c = mix(c, soft(uv + vec2(side * .12) / size, side / tall * .55), .5); }
    else c = vec4(0., 0., 0., 1.);
  }
  col = vec4(c.rgb * c.a, c.a);
}`;

type Card = { gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; at: (n: string) => WebGLUniformLocation | null; pic: WebGLTexture; tables: Map<string, WebGLTexture> };
let card: Card | null | undefined;
function start(): Card | null {
  if (card !== undefined && !card?.gl.isContextLost()) return card;
  const canvas = document.createElement("canvas"), gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) return (card = null);
  const make = (kind: number, src: string) => { const s = gl.createShader(kind)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Effect: " + gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(prog, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("Effect: " + gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const pic = gl.createTexture()!, seen = new Map<string, WebGLUniformLocation | null>();
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, pic);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.disable(gl.BLEND);
  const at = (n: string) => { if (!seen.has(n)) seen.set(n, gl.getUniformLocation(prog, n)); return seen.get(n)!; };
  gl.uniform1i(at("pic"), 0); gl.uniform1i(at("table"), 1);
  return (card = { gl, canvas, at, pic, tables: new Map() });
}
/** The table on the card. A few are kept, because clips of one scene share theirs. */
function table(c: Card, key: string, data: () => Float32Array) {
  const { gl } = c;
  let t = c.tables.get(key);
  gl.activeTexture(gl.TEXTURE1);
  if (t) { c.tables.delete(key); gl.bindTexture(gl.TEXTURE_3D, t); } else {
    t = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_3D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, SIDE, SIDE, SIDE, 0, gl.RGBA, gl.FLOAT, data());
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
    if (c.tables.size > 12) { const [old, x] = c.tables.entries().next().value!; gl.deleteTexture(x); c.tables.delete(old); }
  }
  c.tables.set(key, t);
}

export type Picture = CanvasImageSource & { width?: number; displayWidth?: number; naturalWidth?: number };
export const sizeOf = (x: any): [number, number] => [x.displayWidth ?? x.naturalWidth ?? x.videoWidth ?? x.width, x.displayHeight ?? x.naturalHeight ?? x.videoHeight ?? x.height];
const rgb = (hex: string | undefined, d: string) => { const v = parseInt((/^#[0-9a-f]{6}/i.exec(hex ?? "")?.[0] ?? d).slice(1), 16); return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255] as const; };

/** Draw a picture with the clip's grade and effect. Returns the shared canvas: copy it at once. Null without a graphics card. */
export function gpuDraw(picture: Picture, w: number, h: number, clip: Clip, frame: number, fps: number, cube: Cube | null, win: readonly [number, number] = [1, 1]): HTMLCanvasElement | null {
  const c = start();
  if (!c) return null;
  const { gl, canvas, at } = c, graded = needsTable(clip) && (!clip.lut || !!cube || !!clip.input || !!clip.hsl);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  gl.viewport(0, 0, w, h);
  if (graded) table(c, JSON.stringify([clip.input, clip.hsl, cube && clip.lut]), () => bake(clip, cube));
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.pic);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture as TexImageSource);
  gl.uniform1i(at("graded"), +graded); gl.uniform2f(at("size"), w, h); gl.uniform2f(at("win"), win[0], win[1]); gl.uniform1f(at("t"), frame / fps);
  gl.uniform1i(at("fx"), clip.fx ? FX_NAMES.indexOf(clip.fx as (typeof FX_NAMES)[number]) : -1); gl.uniform1f(at("k"), Math.min(1, Math.max(0, valueAt(clip, "fxAmount", frame))));
  gl.uniform3f(at("one"), ...rgb(clip.color, "#1b1464")); gl.uniform3f(at("two"), ...rgb(clip.accent, "#ffd23f"));
  const boxes = new Float32Array(MOST_AREAS * 4), how = new Float32Array(MOST_AREAS * 2);
  (clip.areas ?? []).forEach((a, i) => { const b = areaAt(a, clip.srcIn + (frame / fps) * clip.speed); if (b) boxes.set([b.x, b.y, b.w, b.h], i * 4); how.set([{ pixelate: 0, blur: 1, black: 2 }[a.how], +!!a.round], i * 2); });
  gl.uniform4fv(at("area[0]"), boxes); gl.uniform2fv(at("how[0]"), how);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  return canvas;
}

const cubes = new Map<string, Promise<Cube>>();
const load = (url: string) => { let j = cubes.get(url); if (!j) { j = fetch(url).then((r) => { if (!r.ok) throw new Error("A LUT file of this project is missing"); return r.text(); }).then(parseCube); cubes.set(url, j); j.catch(() => cubes.delete(url)); } return j; };
/** The clip's LUT, there before a frame is taken. */
export function useCube(clip: Clip, base: string): Cube | null {
  const file = clip.lut && clip.lut.strength > 0 ? clip.lut.file : null, [got, setGot] = useState<{ file: string; cube: Cube } | null>(null), rendering = useRemotionEnvironment().isRendering;
  useLayoutEffect(() => {
    if (!file) return;
    const hold = delayRender("Loading a LUT");
    let gone = false;
    load(base + file).then((cube) => { if (!gone) setGot({ file, cube }); requestAnimationFrame(() => continueRender(hold)); }, (e) => { if (rendering) cancelRender(e); else { console.warn(String(e)); continueRender(hold); } });
    return () => { gone = true; continueRender(hold); };
  }, [file, base, rendering]);
  return got && got.file === file ? got.cube : null;
}

const HIDE: CSSProperties = { position: "absolute", width: 8, height: 8, visibility: "hidden" };
export function GpuPicture({ clip: c, src, base, style }: { clip: Clip; src: string; base: string; style: CSSProperties }) {
  const f = useCurrentFrame(), { fps, width: W, height: H } = useVideoConfig(), cube = useCube(c, base), show = useRef<HTMLCanvasElement>(null), last = useRef<HTMLCanvasElement | null>(null);
  const now = useRef({ c, f, cube });
  now.current = { c, f, cube };
  const draw = useCallback((picture: Picture) => {
    const to = show.current, [w, h] = sizeOf(picture), { c, f, cube } = now.current;
    if (!to || !w || !h) return;
    if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
    const x = to.getContext("2d")!, done = gpuDraw(picture, w, h, c, f, fps, cube, c.fit === "contain" ? [1, 1] : [Math.min(1, (W / H) / (w / h)), Math.min(1, (w / h) / (W / H))]); // how much of the picture is in the frame
    x.globalCompositeOperation = "copy";
    x.drawImage(done ?? picture, 0, 0, w, h);
  }, [fps, W, H]);
  // The frame is kept, so a setting can be changed while nothing plays.
  const take = useCallback((frame: Picture) => {
    const [w, h] = sizeOf(frame), k = (last.current ??= document.createElement("canvas"));
    if (k.width !== w || k.height !== h) { k.width = w; k.height = h; }
    const x = k.getContext("2d")!; x.globalCompositeOperation = "copy"; x.drawImage(frame, 0, 0, w, h);
    draw(k);
  }, [draw]);
  const moving = !!c.fx || !!c.keyframes?.fxAmount?.length || c.kind === "image";
  useLayoutEffect(() => { if (last.current) draw(last.current); }, [c, cube, draw, moving ? f : 0]);
  useEffect(() => {
    if (c.kind !== "image") return;
    const hold = delayRender("Drawing a picture with an effect"), i = new Image();
    i.crossOrigin = "anonymous"; i.src = src;
    let gone = false;
    i.decode().then(() => { if (!gone) take(i); continueRender(hold); }, (e) => { if (!gone) cancelRender(e); });
    return () => { gone = true; continueRender(hold); };
  }, [c.kind, src, take]);
  return <>
    {c.kind === "video" ? <Video src={src} trimBefore={c.srcIn * fps} playbackRate={c.speed} muted onVideoFrame={take as never} style={HIDE} /> : null}
    <canvas ref={show} style={{ ...style, objectFit: c.fit, display: "block" }} />
  </>;
}
