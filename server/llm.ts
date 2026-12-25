// Runs an agent straight on an API key: Claude through the official SDK, everything else through the
// chat-completions format that OpenAI, OpenRouter, Gemini and local servers share.
import Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { EditError } from "../shared/ops.ts";
import type { Job, Live } from "./engines.ts";
import { PROVIDERS, keyFor, settings } from "./settings.ts";

type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const chats = new Map<string, unknown[]>(); // continued conversations, while the editor is open
const remember = (id: string, m: unknown[]) => { chats.delete(id); chats.set(id, m); if (chats.size > 12) chats.delete(chats.keys().next().value!); };
const TURNS = 80;

async function toolbox(url: string) {
  const client = new Client({ name: "editor-agent", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const { tools } = await client.listTools();
  const call = async (name: string, input: unknown): Promise<{ parts: Part[]; error?: string }> => {
    try {
      const r = await client.callTool({ name, arguments: (input ?? {}) as Record<string, unknown> }, undefined, { timeout: 1_800_000 });
      const parts = r.content as Part[];
      return { parts, ...(r.isError ? { error: parts.map((p) => (p.type === "text" ? p.text : "")).join(" ").slice(0, 400) || "Failed" } : {}) };
    } catch (e) { const t = String((e as Error).message).slice(0, 800); return { parts: [{ type: "text", text: t }], error: t }; }
  };
  return { tools, call, close: () => client.close().catch(() => {}) };
}

export async function runApi(j: Job): Promise<Live> {
  const s = await settings(), key = await keyFor(s.provider), base = s.provider === "custom" ? s.customBase : PROVIDERS[s.provider as keyof typeof PROVIDERS].base;
  if (!key && s.provider !== "custom") throw new EditError(`Add your ${PROVIDERS[s.provider as keyof typeof PROVIDERS].label} key in Settings first.`);
  if (!j.model) throw new EditError("Choose a model in Settings first.");
  const stop = new AbortController();
  const work = async () => {
    const box = await toolbox(j.url), id = j.resume && chats.has(j.resume) ? j.resume : "api_" + crypto.randomUUID();
    j.on({ type: "session", id });
    try { await (s.provider === "anthropic" ? claude : compatible)(j, box, id, key ?? "", base, stop.signal); } finally { await box.close(); }
  };
  const done = work().catch((e) => { if (!stop.signal.aborted) throw e; });
  return { done, stop: () => stop.abort() };
}

async function claude(j: Job, box: Awaited<ReturnType<typeof toolbox>>, id: string, apiKey: string, _base: string, signal: AbortSignal) {
  const client = new Anthropic({ apiKey });
  const tools = box.tools.map((t): Anthropic.Beta.BetaTool => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true }));
  const messages = [...((chats.get(id) as Anthropic.Beta.BetaMessageParam[]) ?? []), { role: "user", content: j.prompt }] as Anthropic.Beta.BetaMessageParam[];
  let retries = 0;
  for (let turn = 0; turn < TURNS; turn++) {
    const stream = client.beta.messages.stream({
      model: j.model, max_tokens: 64000, system: j.system, tools, messages, cache_control: { type: "ephemeral" },
      ...(/opus-5|sonnet-5|fable-5/.test(j.model) ? { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const } : {}),
    }, { signal });
    const ids = new Map<number, string>();
    stream.on("streamEvent", (e) => {
      if (e.type === "content_block_start" && e.content_block.type === "text") j.on({ type: "text", delta: "", fresh: true });
      else if (e.type === "content_block_start" && e.content_block.type === "tool_use") { ids.set(e.index, e.content_block.id); j.on({ type: "tool", id: e.content_block.id, name: e.content_block.name }); }
      else if (e.type === "content_block_delta" && e.delta.type === "text_delta") j.on({ type: "text", delta: e.delta.text });
      else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") j.on({ type: "json", id: ids.get(e.index) ?? "", delta: e.delta.partial_json });
    });
    let m: Anthropic.Beta.BetaMessage;
    try { m = await stream.finalMessage(); retries = 0; } catch (e) {
      for (const x of ids.values()) j.on({ type: "result", id: x, error: "Interrupted, trying again" });
      if (e instanceof Anthropic.AuthenticationError) throw new EditError("Anthropic did not accept that key. Check it in Settings.");
      if (e instanceof Anthropic.RateLimitError) throw new EditError("Your Anthropic key has reached its rate limit. Wait a little, or use fewer agents.");
      if (e instanceof Anthropic.APIError || signal.aborted || retries++ >= 2) throw e;
      continue; // a dropped connection or a half-written tool call: ask again
    }
    messages.push({ role: "assistant", content: m.content });
    if (m.stop_reason === "pause_turn") continue;
    if (m.stop_reason === "refusal") throw new EditError("Claude declined this request.");
    if (m.stop_reason === "max_tokens") throw new EditError("The answer became too long and was cut off. Ask for a smaller step.");
    if (m.stop_reason !== "tool_use") { remember(id, messages); return; }
    // The editor's tools check every input themselves and answer with an error the model can fix.
    const uses = m.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    const results = await Promise.all(uses.map(async (b): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
      j.on({ type: "tool", id: b.id, name: b.name, input: b.input });
      const r = await box.call(b.name, b.input);
      j.on({ type: "result", id: b.id, error: r.error });
      return { type: "tool_result", tool_use_id: b.id, is_error: !!r.error, content: r.parts.map((p) => (p.type === "text" ? { type: "text" as const, text: p.text } : { type: "image" as const, source: { type: "base64" as const, media_type: p.mimeType as "image/jpeg", data: p.data } })) };
    }));
    messages.push({ role: "user", content: results });
  }
  throw new EditError("That took too many steps. Try a smaller request.");
}

async function compatible(j: Job, box: Awaited<ReturnType<typeof toolbox>>, id: string, key: string, base: string, signal: AbortSignal) {
  const tools = box.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  const messages: any[] = [...((chats.get(id) as any[]) ?? [{ role: "system", content: j.system }]), { role: "user", content: j.prompt }];
  let sees = true, tries = 0;
  const blind = (m: any[]) => m.map((x) => (Array.isArray(x.content) ? { ...x, content: x.content.map((c: any) => (c.type === "image_url" ? { type: "text", text: "(picture left out: this model cannot see)" } : c)) } : x));
  for (let turn = 0; turn < TURNS; turn++) {
    const r = await fetch(`${base}/chat/completions`, { method: "POST", signal, headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ model: j.model, stream: true, tools, messages: sees ? messages : blind(messages) }) })
      .catch((e) => { if (signal.aborted) throw e; throw new EditError(`Could not reach ${new URL(base).host}. Is it running, and is the address right?`); });
    if (!r.ok) {
      const t = (await r.text()).slice(0, 600);
      if (r.status === 401 || r.status === 403) throw new EditError(`${new URL(base).host} did not accept that key. Check it in Settings.`);
      if (sees && r.status < 500 && /image|vision|multimodal|modalit/i.test(t)) { sees = false; continue; }
      if ((r.status === 429 || r.status >= 500) && tries++ < 3) { await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tries)); continue; }
      let said = t; try { said = JSON.parse(t).error?.message ?? t; } catch { /* plain text */ }
      throw new EditError(`${new URL(base).host}: ${said.slice(0, 300)}`);
    }
    tries = 0;
    let text = "", why = "";
    const calls: { id: string; name: string; args: string; extra?: object }[] = [];
    const open = (i: number, c: any) => { const n = (calls[i] = { id: c.id || `call_${turn}_${i}`, name: c.function?.name ?? "", args: "", ...(c.extra_content ? { extra: { extra_content: c.extra_content } } : {}) }); j.on({ type: "tool", id: n.id, name: n.name }); return n; };
    const take = (d: any) => {
      const c0 = d.choices?.[0]; if (!c0) { if (d.error) throw new EditError(String(d.error.message ?? "The model stopped").slice(0, 300)); return; }
      const x = c0.delta ?? c0.message ?? {};
      if (c0.finish_reason) why = c0.finish_reason;
      if (x.content) { j.on({ type: "text", delta: x.content, fresh: !text }); text += x.content; }
      for (const c of x.tool_calls ?? []) {
        const i = c.index ?? calls.length, n = calls[i] ?? open(i, c);
        if (c.function?.arguments) { n.args += c.function.arguments; j.on({ type: "json", id: n.id, delta: c.function.arguments }); }
      }
    };
    let rest = "";
    const decode = new TextDecoder();
    for await (const chunk of r.body as unknown as AsyncIterable<Uint8Array>) {
      rest += decode.decode(chunk, { stream: true });
      const lines = rest.split("\n"); rest = lines.pop()!;
      for (const l of lines) { const v = l.replace(/^data:\s*/, "").trim(); if (!v || v === "[DONE]" || !v.startsWith("{")) continue; take(JSON.parse(v)); }
    }
    if (rest.trim().startsWith("{")) take(JSON.parse(rest));
    const real = calls.filter(Boolean);
    messages.push({ role: "assistant", content: text || null, ...(real.length ? { tool_calls: real.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" }, ...c.extra })) } : {}) });
    if (!real.length) { if (why === "length") throw new EditError("The answer became too long and was cut off. Ask for a smaller step."); remember(id, messages); return; }
    const pictures: any[] = [];
    const answers = await Promise.all(real.map(async (c) => {
      let input: unknown, res: { parts: Part[]; error?: string };
      try { input = JSON.parse(c.args || "{}"); j.on({ type: "tool", id: c.id, name: c.name, input }); res = await box.call(c.name, input); }
      catch { res = { parts: [{ type: "text", text: "The input was not valid JSON. Send the call again." }], error: "Invalid input" }; }
      j.on({ type: "result", id: c.id, error: res.error });
      return { c, res };
    }));
    for (const { c, res } of answers) {
      messages.push({ role: "tool", tool_call_id: c.id, content: res.parts.map((p) => (p.type === "text" ? p.text : "[picture below]")).join("\n") || "Done." });
      // this format has no pictures inside tool answers, so they follow in a message of their own
      let caption = "";
      for (const p of res.parts) if (p.type === "text") caption = p.text.slice(0, 60); else pictures.push({ type: "text", text: `${c.name}: ${caption}` }, { type: "image_url", image_url: { url: `data:${p.mimeType};base64,${p.data}` } });
    }
    if (pictures.length) messages.push({ role: "user", content: pictures });
  }
  throw new EditError("That took too many steps. Try a smaller request.");
}

/** Models the chosen key can use. */
export async function apiModels(): Promise<string[]> {
  const s = await settings(), key = await keyFor(s.provider);
  if (s.provider === "anthropic") {
    if (!key) return [];
    try { const out: string[] = []; for await (const m of new Anthropic({ apiKey: key }).models.list()) out.push(m.id); return out; } catch (e) { if (e instanceof Anthropic.AuthenticationError) throw new EditError("Anthropic did not accept that key"); throw new EditError("Could not load the list of models"); }
  }
  const base = s.provider === "custom" ? s.customBase : PROVIDERS[s.provider as keyof typeof PROVIDERS].base;
  if (!key && s.provider !== "custom") return [];
  const r = await fetch(`${base}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r) throw new EditError(`Could not reach ${new URL(base).host}`);
  if (r.status === 401 || r.status === 403) throw new EditError("That key was not accepted");
  if (!r.ok) throw new EditError(`Could not load the list of models (${r.status})`);
  const j = await r.json() as { data?: { id: string; supported_parameters?: string[] }[] };
  return (j.data ?? []).filter((m) => (m.supported_parameters ? m.supported_parameters.includes("tools") : !/embed|whisper|tts|dall|image|audio|realtime|moderation|transcri|sora/i.test(m.id))).map((m) => m.id.replace(/^models\//, "")).sort();
}
