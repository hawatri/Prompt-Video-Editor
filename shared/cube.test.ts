import assert from "node:assert/strict";
import test from "node:test";
import { INPUTS, SIDE, bake, curveTable, lookUp, needsTable, parseCube, shiftHues, toneTables } from "./cube.ts";

const near = (a: number[], b: number[], e = 0.02) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} is not ${b}`));
const swap = "LUT_3D_SIZE 2\n" + [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${b} ${g} ${r}`))).join("\n");

test("a LUT file is read with red running fastest", () => {
  near(lookUp(parseCube(swap), [1, 0.25, 0]), [0, 0.25, 1]);
  assert.throws(() => parseCube("hello"), /not a .cube/);
  assert.throws(() => parseCube("LUT_3D_SIZE 3\n0 0 0"), /not complete/);
});
test("strength mixes the LUT with the picture", () => {
  const t = bake({ lut: { file: "x", name: "x", strength: 0.5 } }, parseCube(swap)), red = (SIDE - 1) * 4;
  near([t[red], t[red + 1], t[red + 2]], [0.5, 0, 0.5]);
});
test("camera log puts middle grey in the middle and keeps it grey", () => {
  const code = { slog3: 0.41, clog3: 0.343, vlog: 0.423, logc3: 0.391, dlogm: 0.399 };
  for (const [k, v] of Object.entries(code)) assert.ok(Math.abs(INPUTS[k].linear(v) - 0.18) < 0.02, `${k}: ${INPUTS[k].linear(v)}`);
  for (const k of Object.keys(INPUTS)) {
    const t = bake({ input: k }), at = (n: number) => { const i = (n + n * SIDE + n * SIDE * SIDE) * 4; return [t[i], t[i + 1], t[i + 2]]; };
    let last = -1;
    for (let n = 0; n < SIDE; n++) { const [r, g, b] = at(n); assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 0.02, `${k} tints grey ${n}: ${[r, g, b]}`); assert.ok(g >= last - 1e-6, `${k} is not rising`); last = g; }
    if (k in code) { const g = at(Math.round(code[k as "vlog"] * (SIDE - 1)))[1]; assert.ok(g > 0.33 && g < 0.6, `${k} shows middle grey at ${g}`); }
  }
});
test("one colour changes and the others stay", () => {
  near(shiftHues([0.5, 0.5, 0.5], { blue: [1, 1, 1] }), [0.5, 0.5, 0.5], 1e-6);
  near(shiftHues([0.8, 0.2, 0.2], { blue: [0, -1, 0] }), [0.8, 0.2, 0.2], 1e-6);
  const [r, g, b] = shiftHues([0.2, 0.35, 0.8], { blue: [0, -1, 0] });
  assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 0.1);
  assert.equal(needsTable({ hsl: { red: [0, 0, 0] } }), false);
});
test("curves go through their points and do nothing when straight", () => {
  const t = curveTable([[0, 0], [0.5, 0.7], [1, 1]]);
  assert.equal(t[0], 0); assert.ok(Math.abs(t[16] - 0.7) < 1e-6); assert.equal(t[32], 1);
  assert.ok(t.every((v, i) => !i || v >= t[i - 1]));
  assert.equal(toneTables({ m: [[0, 0], [1, 1]] }), null);
});
