import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const file = path.join(mkdtempSync(path.join(tmpdir(), "editor-set-")), "settings.json");
process.env.EDITOR_SETTINGS = file;
const { keyFor, publicSettings, saveSettings } = await import("./settings.ts");

test("keys are kept on disk and never handed back", async () => {
  const seen = await saveSettings({ engine: "api", provider: "openai", keys: { openai: "sk-test-123456789" } });
  assert.ok(!JSON.stringify([seen, await publicSettings()]).includes("sk-test"));
  assert.equal(seen.have.openai, true);
  assert.equal(await keyFor("openai"), "sk-test-123456789");
  assert.match(readFileSync(file, "utf8"), /sk-test/);
  await assert.rejects(saveSettings({ engine: "other" }), /Unknown AI/);
  await assert.rejects(saveSettings({ customBase: "http://example.com/v1" }), /https/); // a key would travel unencrypted
});
