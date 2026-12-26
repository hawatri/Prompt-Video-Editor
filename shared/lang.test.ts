import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LANGS, type Lang, table, tr } from "../src/app/ui/lang.ts";

const text = readFileSync(new URL("../src/app/ui/words.txt", import.meta.url), "utf8"), rows = text.trim().split(/\r?\n/).map((l) => l.split("|"));
test("every line of the word table has every language once", () => {
  for (const r of rows) assert.ok(r.length === Object.keys(LANGS).length && r.every((x) => x.trim() === x && x), r.join("|"));
  assert.equal(new Set(rows.map((r) => r[0])).size, rows.length);
  for (const r of rows) for (const x of r) assert.equal((x.match(/\{\}/g) ?? []).length, (r[0].match(/\{\}/g) ?? []).length, r[0]);
});
test("texts are looked up whole, numbers are put back, and the rest stays", () => {
  const w = table(text, "es" as Lang);
  assert.equal(tr("Undo", w), "Deshacer"); assert.equal(tr(" Undo ", w), " Deshacer ");
  assert.equal(tr("12 clips on 6 tracks", w), "12 clips en 6 pistas");
  assert.equal(tr("Undo everything", w), "Undo everything"); assert.equal(tr("Undo", null), "Undo");
});
