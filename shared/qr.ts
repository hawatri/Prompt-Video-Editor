// A QR code for a short address: byte mode, error correction L, versions 1 to 6. Enough for a link on the home network.
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x = (x << 1) ^ (x & 128 ? 0x11d : 0); }
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const SPEC = [[19, 7, 1], [34, 10, 1], [55, 15, 1], [80, 20, 1], [108, 26, 1], [68, 18, 2]]; // data bytes and correction bytes of a block, blocks
export function qr(text: string): boolean[][] {
  const data = new TextEncoder().encode(text), v = SPEC.findIndex(([d, , n]) => d * n >= data.length + 2);
  if (v < 0) throw new Error("That is too long for a code");
  const [size, ec, blocks] = SPEC[v], total = size * blocks, bits: number[] = [], put = (x: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  put(4, 4); put(data.length, 8); data.forEach((b) => put(b, 8)); put(0, Math.min(4, total * 8 - bits.length)); while (bits.length % 8) bits.push(0);
  const bytes = Array.from({ length: bits.length / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((a, b) => a * 2 + b, 0));
  for (let i = 0; bytes.length < total; i++) bytes.push(i % 2 ? 0x11 : 0xec);
  let gen = [1]; for (let i = 0; i < ec; i++) { const n = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { n[j] ^= g; n[j + 1] ^= mul(g, EXP[i]); }); gen = n; }
  const parts = Array.from({ length: blocks }, (_, b) => { const d = bytes.slice(b * size, b * size + size), r = [...d, ...new Array(ec).fill(0)]; for (let i = 0; i < size; i++) { const k = r[i]; if (k) gen.forEach((g, j) => { r[i + j] ^= mul(g, k); }); } return { d, e: r.slice(size) }; });
  const all = [...Array.from({ length: size }, (_, i) => parts.map((x) => x.d[i])).flat(), ...Array.from({ length: ec }, (_, i) => parts.map((x) => x.e[i])).flat()].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1));
  const N = 21 + v * 4, m: (boolean | null)[][] = Array.from({ length: N }, () => new Array(N).fill(null)), eye = (r: number, c: number) => { for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) if (m[r + y]?.[c + x] !== undefined) m[r + y][c + x] = y >= 0 && y < 7 && x >= 0 && x < 7 && (y === 0 || y === 6 || x === 0 || x === 6 || (y > 1 && y < 5 && x > 1 && x < 5)); };
  eye(0, 0); eye(0, N - 7); eye(N - 7, 0);
  if (v) { const c = N - 7; for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) m[c + y][c + x] = Math.max(Math.abs(x), Math.abs(y)) !== 1; }
  for (let i = 8; i < N - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;
  const f = 0b111011111000100; // correction L, pattern 0
  for (let i = 0; i < 15; i++) { const b = ((f >> i) & 1) === 1; if (i < 6) m[i][8] = b; else if (i < 8) m[i + 1][8] = b; else m[N - 15 + i][8] = b; if (i < 8) m[8][N - 1 - i] = b; else if (i < 9) m[8][7] = b; else m[8][14 - i] = b; }
  m[N - 8][8] = true;
  let k = 0;
  for (let c = N - 1, up = true; c > 0; c -= 2, up = !up) { if (c === 6) c--; for (let i = 0; i < N; i++) for (const x of [c, c - 1]) { const y = up ? N - 1 - i : i; if (m[y][x] === null) { m[y][x] = ((all[k++] ?? 0) === 1) !== ((x + y) % 2 === 0); } } }
  return m as boolean[][];
}
