// Creative effects. Each is a few lines for the graphics card in src/remotion/Gpu.tsx, under the same number.
export const FX = {
  pixelate: ["Pixelate", "Retro"], glitch: ["Glitch", "Retro"], vhs: ["Old tape", "Retro"], crt: ["Tube screen", "Retro"], split: ["Colour split", "Retro"], film: ["Old film", "Retro"],
  halftone: ["Halftone", "Print"], dither: ["Dither", "Print"], posterize: ["Poster", "Print"], duotone: ["Two colours", "Print"], sketch: ["Pencil", "Print"], ascii: ["Letters", "Print"],
  bloom: ["Glow", "Light"], leak: ["Light leak", "Light"], tilt: ["Miniature", "Light"], edges: ["Neon edges", "Light"], night: ["Night vision", "Light"], heat: ["Heat camera", "Light"],
  fisheye: ["Fisheye", "Shape"], mirror: ["Mirror", "Shape"], kaleido: ["Kaleidoscope", "Shape"], waves: ["Waves", "Shape"], zoomblur: ["Zoom blur", "Shape"], invert: ["Negative", "Print"],
  rain: ["Rain", "Weather"], snowfall: ["Snowfall", "Weather"], fog: ["Fog", "Weather"], underwater: ["Under water", "Weather"], haze: ["Heat haze", "Weather"], rays: ["Sun rays", "Light"], dream: ["Dream", "Light"], spotlight: ["Spotlight", "Light"], candle: ["Candle light", "Light"], strobe: ["Strobe", "Light"],
  handheld: ["Handheld shake", "Motion"], beat: ["Pulse", "Motion"], spinblur: ["Spin blur", "Motion"], slices: ["Slices", "Motion"], ripple: ["Ripple", "Shape"],
  twirl: ["Twirl", "Shape"], tiles: ["Four at once", "Shape"], glass: ["Frosted glass", "Shape"], reeded: ["Ribbed glass", "Shape"], stained: ["Stained glass", "Print"], oil: ["Oil paint", "Print"],
  comic: ["Comic", "Print"], gameboy: ["Handheld game", "Retro"], security: ["Security camera", "Retro"], ledwall: ["LED wall", "Retro"], xray: ["X-ray", "Light"],
} as const satisfies Record<string, readonly [string, string]>;
export type Fx = keyof typeof FX;
export const FX_NAMES = Object.keys(FX) as [Fx, ...Fx[]];
