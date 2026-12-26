// Take files from a phone on the same network. A small page of its own runs only while the window is open, on another
// port, and only knows one thing: how to put files into this project. The address holds a key that is new every time.
import { randomBytes } from "node:crypto";
import { type Server, createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { qr } from "../shared/qr.ts";
import { EditError } from "../shared/ops.ts";
import { importStream } from "./media.ts";
import { getProject } from "./store.ts";

let now: { server: Server; url: string; pid: string; timer: NodeJS.Timeout; files: number } | null = null;
const address = () => Object.entries(networkInterfaces()).filter(([n]) => !/vethernet|virtual|vmware|docker|wsl|loopback|tailscale|zerotier|vpn/i.test(n)).flatMap(([, l]) => l ?? []).filter((x) => x.family === "IPv4" && !x.internal).map((x) => x.address).sort((a, b) => +/^(192\.168|10)\./.test(b) - +/^(192\.168|10)\./.test(a))[0];
const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Send to the editor</title><style>body{font:17px system-ui;margin:0;background:#161618;color:#eee;display:grid;place-items:center;min-height:100dvh}main{padding:24px;width:min(420px,100%);box-sizing:border-box}h1{font-size:22px;margin:0 0 8px}p{color:#aaa;margin:0 0 20px}label{display:block;background:#ff6a3d;color:#111;font-weight:700;text-align:center;padding:18px;border-radius:12px}input{display:none}li{margin:10px 0;list-style:none;overflow-wrap:anywhere}ul{padding:0}progress{width:100%}</style><main><h1>Send to the editor</h1><p>Choose videos, photos or sounds. Keep this page open until they are done.</p><label>Choose files<input type="file" multiple accept="video/*,image/*,audio/*"></label><ul></ul></main><script>const u=document.querySelector("ul"),i=document.querySelector("input");i.onchange=async()=>{for(const f of [...i.files]){const l=document.createElement("li"),p=document.createElement("progress");l.textContent=f.name;l.append(p);u.append(l);await new Promise(d=>{const x=new XMLHttpRequest;x.open("POST",location.pathname+"?name="+encodeURIComponent(f.name));x.upload.onprogress=e=>{p.max=e.total;p.value=e.loaded};x.onloadend=()=>{p.remove();l.append(x.status===200?" \\u2713":" could not be sent");d()};x.send(f)})}i.value=""}</script></html>`;
export async function openPhone(pid: string): Promise<{ url: string; code: boolean[][] }> {
  await getProject(pid);
  if (now?.pid === pid) { now.timer.refresh(); return { url: now.url, code: qr(now.url) }; }
  closePhone();
  const ip = address(), key = randomBytes(9).toString("base64url");
  if (!ip) throw new EditError("This computer is not on a network");
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname !== `/${key}`) { res.writeHead(404).end(); req.destroy(); return; }
    if (req.method === "GET") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(PAGE); return; }
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    importStream(pid, u.searchParams.get("name")?.slice(0, 200) || "phone.mp4", req).then(() => { if (now) { now.files++; now.timer.refresh(); } res.writeHead(200).end("ok"); }, (e) => { res.writeHead(400).end(e instanceof EditError ? e.message : "failed"); });
  });
  await new Promise<void>((ok, no) => { server.once("error", no); server.listen(0, ip, ok); });
  const url = `http://${ip}:${(server.address() as { port: number }).port}/${key}`;
  now = { server, url, pid, files: 0, timer: setTimeout(closePhone, 15 * 60_000) }; // forgotten windows close by themselves
  now.timer.unref();
  return { url, code: qr(url) };
}
export function closePhone() { if (!now) return; clearTimeout(now.timer); now.server.closeAllConnections(); now.server.close(); now = null; }
